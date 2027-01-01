import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authMiddleware.js';
import {
  getLatestAppleHealthNight,
  getNativeRecoveryV4,
} from '../services/recoveryV4Service.js';
import reportService from '../services/reportService.js';
import dailyScoresService from '../services/dailyScoresService.js';
import trainingCalendarService from '../services/trainingCalendarService.js';
import { CalendarEntryLimitError } from '../utils/errors.js';
import {
  DAILY_SCORES_RANGE_MAX_DAYS,
  daysBetween,
  isDayString,
  latestAppleHealthNightSchema,
  recoveryV4ResponseSchema,
  MAX_TRAINING_CALENDAR_DAYS,
  trainingCalendarQuerySchema,
  trainingConsistencyQuerySchema,
} from '@workspace/shared';
import { canAccessUserData } from '../utils/permissionUtils.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
const router = express.Router();

/**
 * Verifies that the real signed-in actor (`req.authenticatedUserId`) has
 * `reports` permission whenever `targetUserId` differs from the actor.
 */
async function ensureReportsPermission(
  req: Request,
  res: Response,
  targetUserId: string
): Promise<boolean> {
  const actorId = req.authenticatedUserId || req.userId;
  if (actorId && targetUserId !== actorId) {
    const hasPermission = await canAccessUserData(
      targetUserId,
      'reports',
      actorId
    );
    if (!hasPermission) {
      res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
      return false;
    }
  }
  return true;
}
const dailyScoresRateLimiter = createUserRateLimiter(60, 60_000);
// A range scores up to a month of days, so it gets a smaller budget.
const dailyScoresRangeRateLimiter = createUserRateLimiter(20, 60_000);
const recoveryV4RateLimiter = createUserRateLimiter(60, 60_000);
const appleHealthNightRateLimiter = createUserRateLimiter(20, 60_000);

function isReportOwner(req: Request, targetUserId: string) {
  return (
    req.authenticatedUserId === req.userId &&
    (!req.originalUserId || req.originalUserId === req.authenticatedUserId) &&
    targetUserId === req.authenticatedUserId &&
    !req.isImpersonatedSession
  );
}

/**
 * @swagger
 * /reports:
 *   get:
 *     summary: Get comprehensive reports data
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *     responses:
 *       200:
 *         description: Reports data.
 */
router.get('/', authenticate, async (req, res, next) => {
  const { userId, startDate, endDate } = req.query;

  const targetUserId = userId || req.userId;
  if (!targetUserId || !startDate || !endDate) {
    return res.status(400).json({
      error:
        'Target User ID (explicit or context), start date, and end date are required.',
    });
  }
  if (!(await ensureReportsPermission(req, res, String(targetUserId)))) {
    return;
  }
  try {
    const reportData = await reportService.getReportsData(
      req.authenticatedUserId || req.userId,
      targetUserId,
      startDate,
      endDate
    );
    res.status(200).json(reportData);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /reports/mini-nutrition-trends:
 *   get:
 *     summary: Get mini nutrition trends
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *     responses:
 *       200:
 *         description: Mini nutrition trends.
 */
router.get('/mini-nutrition-trends', authenticate, async (req, res, next) => {
  const { userId, startDate, endDate } = req.query;

  const targetUserId = userId || req.userId;
  if (!targetUserId || !startDate || !endDate) {
    return res.status(400).json({
      error: 'Target User ID, start date, and end date are required.',
    });
  }
  if (!(await ensureReportsPermission(req, res, String(targetUserId)))) {
    return;
  }
  try {
    const formattedResults = await reportService.getMiniNutritionTrends(
      req.userId,
      targetUserId,
      startDate,
      endDate
    );
    res.status(200).json(formattedResults);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /reports/nutrition-trends-with-goals:
 *   get:
 *     summary: Get nutrition trends with goals
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *     responses:
 *       200:
 *         description: Nutrition trends with goals.
 */
router.get(
  '/nutrition-trends-with-goals',
  authenticate,
  async (req, res, next) => {
    const { userId, startDate, endDate } = req.query;

    const targetUserId = userId || req.userId;
    if (!targetUserId || !startDate || !endDate) {
      return res.status(400).json({
        error: 'Target User ID, start date, and end date are required.',
      });
    }
    if (!(await ensureReportsPermission(req, res, String(targetUserId)))) {
      return;
    }
    try {
      const formattedResults = await reportService.getNutritionTrendsWithGoals(
        req.userId,
        targetUserId,
        startDate,
        endDate
      );
      res.status(200).json(formattedResults);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /reports/exercise-dashboard:
 *   get:
 *     summary: Get exercise dashboard data
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: equipment
 *         schema: { type: 'string' }
 *       - in: query
 *         name: muscle
 *         schema: { type: 'string' }
 *       - in: query
 *         name: exercise
 *         schema: { type: 'string' }
 *     responses:
 *       200:
 *         description: Exercise dashboard data.
 */
router.get('/exercise-dashboard', authenticate, async (req, res, next) => {
  const { userId, startDate, endDate, equipment, muscle, exercise } = req.query;

  const targetUserId = userId || req.userId;
  if (!targetUserId || !startDate || !endDate) {
    return res.status(400).json({
      error: 'Target User ID, start date, and end date are required.',
    });
  }
  if (!(await ensureReportsPermission(req, res, String(targetUserId)))) {
    return;
  }
  try {
    const dashboardData = await reportService.getExerciseDashboardData(
      req.userId,
      targetUserId,
      startDate,
      endDate,
      equipment,
      muscle,
      exercise
    );
    res.status(200).json(dashboardData);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /reports/training-consistency:
 *   get:
 *     summary: Get training consistency (training days, weekly streak, weekly sets per muscle)
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: modality
 *         description: Which workouts count for the days, streak and weekly sets. Defaults to all.
 *         schema: { type: 'string', enum: [all, strength, cardio], default: all }
 *     responses:
 *       200:
 *         description: Training consistency over the last 26 weeks.
 *       400:
 *         description: An unknown modality.
 */
router.get('/training-consistency', authenticate, async (req, res, next) => {
  const { userId } = req.query;
  // `modality` narrows the days and streak to strength or cardio workouts
  // (#3516); left out it counts every workout, as before.
  const parsedQuery = trainingConsistencyQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    return res
      .status(400)
      .json({ error: 'modality must be all, strength or cardio.' });
  }
  const targetUserId = userId || req.userId;
  if (!targetUserId) {
    return res.status(400).json({ error: 'Target User ID is required.' });
  }
  if (!(await ensureReportsPermission(req, res, String(targetUserId)))) {
    return;
  }
  try {
    const data = await reportService.getTrainingConsistency(
      req.authenticatedUserId || req.userId,
      String(targetUserId),
      parsedQuery.data.modality
    );
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /reports/strength-volume:
 *   get:
 *     summary: Get weekly hard sets per muscle (this and last week) against a target range, and a deload suggestion
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Read-only; nothing is changed by the suggestion.
 */
router.get('/strength-volume', authenticate, async (req, res, next) => {
  const parsedQuery = z
    .object({ userId: z.string().uuid().optional() })
    .safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ error: 'userId must be a valid UUID.' });
  }
  const { userId } = parsedQuery.data;
  const targetUserId = userId || req.userId;
  if (!targetUserId) {
    return res.status(400).json({ error: 'Target User ID is required.' });
  }
  const actorId = req.authenticatedUserId || req.userId;
  // Checked against the effective target, not only an explicit userId: a
  // delegate acting as another user (req.userId) has the reports permission
  // verified too, while reading one's own data stays allowed.
  if (targetUserId !== actorId) {
    const hasPermission = await canAccessUserData(
      targetUserId,
      'reports',
      actorId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const data = await reportService.getStrengthVolume(
      actorId,
      String(targetUserId)
    );
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
});
/**
 * A GET report keyed on `?userId=`: checks the `reports` permission for another
 * user's data, then answers with `load(authenticatedUser, targetUser)`.
 */
const ownReportHandler =
  (load: (userId: string, targetUserId: string) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const { userId } = req.query;
    const targetUserId = userId || req.userId;
    if (!targetUserId) {
      return res.status(400).json({ error: 'Target User ID is required.' });
    }
    if (!(await ensureReportsPermission(req, res, String(targetUserId)))) {
      return;
    }
    try {
      res.status(200).json(await load(req.userId, String(targetUserId)));
    } catch (error) {
      next(error);
    }
  };
/**
 * @swagger
 * /reports/training-load:
 *   get:
 *     summary: Get training load (last 7 days against the 4-week average)
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Weekly load, acute/chronic ratio, status and a rest hint.
 */
router.get(
  '/training-load',
  authenticate,
  ownReportHandler(reportService.getTrainingLoad)
);
/**
 * @swagger
 * /reports/fitness-fatigue:
 *   get:
 *     summary: Get the fitness / fatigue / form curve and today's readiness score
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: The 90-day curve, its status and a 0-100 readiness score with its factors.
 */
router.get(
  '/fitness-fatigue',
  authenticate,
  ownReportHandler(reportService.getFitnessFatigue)
);
/**
 * @swagger
 * /reports/recovery-v4:
 *   get:
 *     summary: Calculate Recovery V4 from stored sleep and morning measurements
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: end
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: days
 *         schema: { type: 'string', enum: ['7', '30', '90'], default: '7' }
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Recovery V4 points ordered by wake day.
 *       400:
 *         description: Invalid date or range.
 *       403:
 *         description: Reports permission is required for another profile.
 */
// codeql[js/missing-rate-limiting] recoveryV4RateLimiter is this repo's user-scoped limiter.
router.get('/recovery-v4', authenticate, async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const actorId = req.authenticatedUserId ?? req.userId;
  if (!actorId)
    return res.status(401).json({ error: 'Authentication required.' });

  const retryAfter = recoveryV4RateLimiter.hit(actorId);
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    return res
      .status(429)
      .json({ error: 'Too many requests. Please try again later.' });
  }

  const query = z
    .object({
      end: z.string().refine(isDayString).optional(),
      days: z
        .enum(['7', '30', '90'])
        .default('7')
        .transform((days): 7 | 30 | 90 =>
          days === '7' ? 7 : days === '30' ? 30 : 90
        ),
      userId: z.uuid().optional(),
    })
    .safeParse(req.query);
  if (!query.success) {
    return res.status(400).json({ error: 'Invalid V4 report date or range.' });
  }
  const { end, days, userId } = query.data;
  const targetUserId = userId ?? req.userId;
  if (!targetUserId) {
    return res.status(400).json({ error: 'Target User ID is required.' });
  }
  try {
    if (!(await ensureReportsPermission(req, res, targetUserId))) return;
    const result = await getNativeRecoveryV4(targetUserId, days, end, {
      ownerView: isReportOwner(req, targetUserId),
    });
    if (!result) {
      return res
        .status(400)
        .json({ error: 'End date cannot be in the future.' });
    }
    return res.json(recoveryV4ResponseSchema.parse(result));
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /reports/apple-health-night:
 *   get:
 *     summary: Get the owner's latest Apple Health night in an inclusive date range
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: start
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: end
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Latest Apple Health wake date and measurements, or null.
 *       400:
 *         description: Invalid or reversed date range.
 *       403:
 *         description: Apple Health measurements are only available to the owner.
 */
// codeql[js/missing-rate-limiting] appleHealthNightRateLimiter is the user-scoped limiter.
router.get('/apple-health-night', authenticate, async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const actorId = req.authenticatedUserId;
  if (!actorId)
    return res.status(401).json({ error: 'Authentication required.' });
  const query = z
    .object({
      start: z.string().refine(isDayString),
      end: z.string().refine(isDayString),
      userId: z.uuid().optional(),
    })
    .safeParse(req.query);
  if (!query.success || query.data.start > query.data.end)
    return res.status(400).json({ error: 'Invalid report date range.' });
  const { start, end, userId } = query.data;
  if (!isReportOwner(req, userId ?? actorId))
    return res
      .status(403)
      .json({ error: 'Only the owner can view Apple Health measurements.' });
  const retryAfter = appleHealthNightRateLimiter.hit(actorId);
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    return res
      .status(429)
      .json({ error: 'Too many requests. Please try again later.' });
  }
  try {
    const night = await getLatestAppleHealthNight(actorId, start, end);
    return res.json(latestAppleHealthNightSchema.parse(night));
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /reports/daily-scores/range:
 *   get:
 *     summary: Get the headline Recovery, Strain and Sleep scores for each day of a range (at most 31 days)
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: start
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: end
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: One point per day from start to end, oldest first, each with the three headline scores and their status (no breakdowns).
 *       400:
 *         description: start or end is not a valid day, start is after end, or the range is longer than 31 days.
 */
// codeql[js/missing-rate-limiting] dailyScoresRangeRateLimiter (createUserRateLimiter)
// is this repo's in-house rate limiter; CodeQL's query only recognizes a fixed
// set of third-party libraries such as express-rate-limit.
router.get('/daily-scores/range', authenticate, (req, res, next) => {
  const actorId = req.authenticatedUserId ?? req.userId;
  if (actorId) {
    const retryAfter = dailyScoresRangeRateLimiter.hit(actorId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res
        .status(429)
        .json({ error: 'Too many requests. Please try again later.' });
    }
  }
  const { start, end } = req.query;
  if (
    typeof start !== 'string' ||
    typeof end !== 'string' ||
    !isDayString(start) ||
    !isDayString(end)
  ) {
    return res
      .status(400)
      .json({ error: 'start and end must be valid days (YYYY-MM-DD).' });
  }
  if (start > end || daysBetween(start, end) >= DAILY_SCORES_RANGE_MAX_DAYS) {
    return res.status(400).json({
      error: `start must be on or before end, at most ${DAILY_SCORES_RANGE_MAX_DAYS} days apart.`,
    });
  }
  return ownReportHandler((_authenticatedUserId, targetUserId) =>
    dailyScoresService.getDailyScoresRange(targetUserId, start, end)
  )(req, res, next);
});
/**
 * @swagger
 * /reports/daily-scores:
 *   get:
 *     summary: Get a day's Recovery, Strain and Sleep scores (0-100, against the person's own history)
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         description: The day (YYYY-MM-DD); today in the person's timezone when left out.
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Recovery (readiness with its factors), Strain (zone minutes, lifting and all-day heart rate) and Sleep (Sparky's sleep score with its parts), each with a status that says whether it is still learning.
 *       400:
 *         description: The date is not a valid YYYY-MM-DD day.
 */
// codeql[js/missing-rate-limiting] dailyScoresRateLimiter (createUserRateLimiter)
// is this repo's in-house rate limiter; CodeQL's query only recognizes a fixed
// set of third-party libraries such as express-rate-limit.
router.get('/daily-scores', authenticate, (req, res, next) => {
  const actorId = req.authenticatedUserId ?? req.userId;
  if (actorId) {
    const retryAfter = dailyScoresRateLimiter.hit(actorId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res
        .status(429)
        .json({ error: 'Too many requests. Please try again later.' });
    }
  }
  const date = req.query.date;
  if (date !== undefined && (typeof date !== 'string' || !isDayString(date))) {
    return res
      .status(400)
      .json({ error: 'date must be a valid day (YYYY-MM-DD).' });
  }
  return ownReportHandler((_authenticatedUserId, targetUserId) =>
    dailyScoresService.getDailyScores(targetUserId, date)
  )(req, res, next);
});
/**
 * @swagger
 * /reports/training-calendar:
 *   get:
 *     summary: Get planned against completed training for a range of days, with load per sport
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: start
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: end
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Planned items (run program, workout plans) with a status, completed diary workouts, planned days that clash (conflicts), weekly totals and training load per sport group.
 *       400:
 *         description: Missing or invalid range (at most 120 days), or a range with more workouts than one request reads.
 */
router.get('/training-calendar', authenticate, async (req, res, next) => {
  const parsed = trainingCalendarQuerySchema.safeParse(req.query);
  if (
    !parsed.success ||
    !isDayString(parsed.data.start) ||
    !isDayString(parsed.data.end) ||
    daysBetween(parsed.data.start, parsed.data.end) >=
      MAX_TRAINING_CALENDAR_DAYS
  ) {
    return res.status(400).json({
      error: `A start and end day (YYYY-MM-DD) at most ${MAX_TRAINING_CALENDAR_DAYS} days apart are required.`,
    });
  }
  const { start, end, userId } = parsed.data;
  const authenticatedUserId = req.authenticatedUserId || req.userId;
  const targetUserId = userId || req.userId;
  if (!targetUserId || !authenticatedUserId) {
    return res.status(400).json({ error: 'Target User ID is required.' });
  }
  // Check against the signed-in person, not the switched-to account, so a
  // delegate acting as the owner is still held to their own grant.
  if (String(targetUserId) !== authenticatedUserId) {
    const hasPermission = await canAccessUserData(
      String(targetUserId),
      'reports',
      authenticatedUserId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const data = await trainingCalendarService.getTrainingCalendar(
      authenticatedUserId,
      String(targetUserId),
      start,
      end
    );
    res.status(200).json(data);
  } catch (error) {
    if (error instanceof CalendarEntryLimitError) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /reports/run-estimates:
 *   get:
 *     summary: Get estimated VO2 max and running power from recent runs
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: An estimated VO2 max (median of runs in the last 6 weeks) and the average running power of the last 4 weeks; each is null without enough data.
 */
router.get(
  '/run-estimates',
  authenticate,
  ownReportHandler(reportService.getRunningEstimates)
);
export default router;
