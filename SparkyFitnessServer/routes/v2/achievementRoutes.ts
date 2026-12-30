import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../../utils/clientIp.js';
import type { NextFunction, Request, Response } from 'express';
import {
  achievementHistoryQuerySchema,
  achievementLeaderboardJoinBodySchema,
  achievementLeaderboardQuerySchema,
  achievementsSeenBodySchema,
} from '@workspace/shared';
import type { z } from 'zod';
import { authenticate } from '../../middleware/authMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import * as achievementService from '../../services/achievementService.js';

const router = express.Router();

// XP and badges are the person's own; nobody reads them or joins for them.
const requireSelf = createRequireSelfActor({
  action: 'an achievements action',
  message: 'Forbidden: achievements are only available for your own account.',
});

/** The admin switch. Off answers 403 for every route but /status. */
async function requireAchievementsEnabled(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (await achievementService.achievementsEnabled()) {
      next();
      return;
    }
    res.status(403).json({
      error: 'Achievements are turned off on this server',
      code: 'ACHIEVEMENTS_DISABLED',
    });
  } catch (error) {
    next(error);
  }
}

function invalid(res: Response, error: z.ZodError): void {
  res.status(400).json({
    error: 'Invalid request',
    details: error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  });
}

router.use(
  rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
  })
);
router.use(authenticate);

/**
 * @swagger
 * /v2/achievements/status:
 *   get:
 *     summary: Whether Achievements is turned on for this server
 *     tags: [Achievements]
 *     responses:
 *       200: { description: "{ enabled: boolean }" }
 */
router.get('/status', async (_req, res, next) => {
  try {
    res.json({ enabled: await achievementService.achievementsEnabled() });
  } catch (error) {
    next(error);
  }
});

router.use(requireSelf);

/**
 * @swagger
 * /v2/achievements/leaderboard/membership:
 *   delete:
 *     summary: Leave the leaderboard; your handle is removed at once
 *     tags: [Achievements]
 *     responses:
 *       204: { description: Left }
 */
// Above the server switch: leaving works while Achievements is off.
router.delete('/leaderboard/membership', async (req, res, next) => {
  try {
    await achievementService.leaveLeaderboard(req.userId);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.use(requireAchievementsEnabled);

/**
 * @swagger
 * /v2/achievements:
 *   get:
 *     summary: Your level, today's XP and its reasons, weekly quests, streak and badges
 *     tags: [Achievements]
 *     responses:
 *       200: { description: The overview; start_day is null until you are first scored }
 *       403: { description: Achievements are turned off, or a delegated context }
 */
router.get('/', async (req, res, next) => {
  try {
    res.json(await achievementService.getOverview(req.userId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/achievements/history:
 *   get:
 *     summary: Your XP per day with the reason for each part (days with no XP and no steps are left out)
 *     tags: [Achievements]
 *     parameters:
 *       - { in: query, name: from, required: true, schema: { type: string, format: date } }
 *       - { in: query, name: to, required: true, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: The days, oldest first }
 *       400: { description: Invalid dates, or more than 366 days }
 */
router.get('/history', async (req, res, next) => {
  try {
    const parsed = achievementHistoryQuerySchema.safeParse(req.query);
    if (!parsed.success) return invalid(res, parsed.error);
    res.json(
      await achievementService.getHistory(
        req.userId,
        parsed.data.from,
        parsed.data.to
      )
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/achievements/events:
 *   get:
 *     summary: Limited-time awards, running, upcoming and from the last year, with your progress
 *     tags: [Achievements]
 *     responses:
 *       200: { description: The events; their text comes from the project and is plain text }
 */
router.get('/events', async (req, res, next) => {
  try {
    res.json(await achievementService.getEvents(req.userId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/achievements/seen:
 *   post:
 *     summary: Mark a level and badges as seen, so they are not announced again
 *     tags: [Achievements]
 *     responses:
 *       204: { description: Saved }
 *       400: { description: Invalid request }
 */
router.post('/seen', async (req, res, next) => {
  try {
    const parsed = achievementsSeenBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    await achievementService.markSeen(req.userId, parsed.data);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/achievements/leaderboard:
 *   get:
 *     summary: The people who joined, ranked by XP this week or this month
 *     tags: [Achievements]
 *     parameters:
 *       - { in: query, name: period, schema: { type: string, enum: [week, month], default: week } }
 *     responses:
 *       200: { description: Display names, levels and XP; never a user id }
 *       403: { description: You have not joined }
 */
router.get('/leaderboard', async (req, res, next) => {
  try {
    const parsed = achievementLeaderboardQuerySchema.safeParse(req.query);
    if (!parsed.success) return invalid(res, parsed.error);
    res.json(
      await achievementService.getLeaderboard(req.userId, parsed.data.period)
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/achievements/leaderboard/membership:
 *   post:
 *     summary: Join the leaderboard under your handle, or change it
 *     tags: [Achievements]
 *     responses:
 *       204: { description: Joined }
 *       400: { description: Invalid or missing handle }
 *       403: { description: A child account cannot join }
 *       409: { description: That handle is taken }
 */
router.post('/leaderboard/membership', async (req, res, next) => {
  try {
    const parsed = achievementLeaderboardJoinBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    await achievementService.joinLeaderboard(req.userId, parsed.data.handle);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
