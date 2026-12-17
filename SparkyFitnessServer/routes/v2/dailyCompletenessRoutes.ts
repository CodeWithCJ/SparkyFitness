import express from 'express';
import {
  compareDays,
  dailyCompletenessClearQuerySchema,
  dailyCompletenessQuerySchema,
  dailyCompletenessUpsertSchema,
  todayInZone,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import dailyCompletenessService from '../../services/dailyCompletenessService.js';

const router = express.Router();
const dailyCompletenessRateLimiter = createUserRateLimiter(120, 60_000);

const enforceDailyCompletenessRateLimit: express.RequestHandler = (
  req,
  res,
  next
) => {
  const retryAfter = dailyCompletenessRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many diary completeness requests. Please try again shortly.',
    });
    return;
  }
  next();
};

// codeql[js/missing-rate-limiting] enforceDailyCompletenessRateLimit (createUserRateLimiter) bounds per-user requests; CodeQL only recognizes express-rate-limit.
router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('diary'));
router.use(enforceDailyCompletenessRateLimit);

function errorStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}

/**
 * @swagger
 * /v2/daily-completeness:
 *   get:
 *     summary: Get daily completeness states for a date range
 *     description: Returns each day in the inclusive range with explicit statuses (null when unconfirmed) and whether entries exist for Food, Drinks, Medication and Supplements. Defaults to today in the user's timezone.
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: Completeness states per day
 *       400:
 *         description: Invalid or reversed date range
 *       403:
 *         description: Missing diary permission
 */
router.get('/', async (req, res, next) => {
  try {
    const parsed = dailyCompletenessQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query parameters',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    let startDate = parsed.data.startDate;
    let endDate = parsed.data.endDate;
    if (!startDate && !endDate) {
      const today = todayInZone(await loadUserTimezone(req.userId));
      startDate = today;
      endDate = today;
    } else if (startDate && !endDate) {
      endDate = startDate;
    } else if (!startDate && endDate) {
      startDate = endDate;
    }
    if (startDate && endDate && compareDays(startDate, endDate) > 0) {
      return res
        .status(400)
        .json({ error: 'startDate must be on or before endDate.' });
    }
    const result = await dailyCompletenessService.getCompletenessForRange(
      req.userId,
      authenticatedUserId,
      startDate as string,
      endDate as string
    );
    res.json(result);
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/daily-completeness:
 *   put:
 *     summary: Set an explicit daily completeness status
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [entryDate, category, status]
 *             properties:
 *               entryDate:
 *                 type: string
 *                 format: date
 *               category:
 *                 type: string
 *                 enum: [food, drinks, medication, supplements]
 *               status:
 *                 type: string
 *                 enum: [complete, complete_none, partial]
 *     responses:
 *       200:
 *         description: Updated category state
 *       400:
 *         description: Invalid request body
 *       403:
 *         description: Missing diary permission
 */
router.put('/', async (req, res, next) => {
  try {
    const parsed = dailyCompletenessUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const state = await dailyCompletenessService.upsertCompletenessStatus(
      req.userId,
      authenticatedUserId,
      parsed.data
    );
    res.json(state);
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/daily-completeness:
 *   delete:
 *     summary: Clear an explicit daily completeness status
 *     description: Removes the stored override so the day returns to the derived unconfirmed state.
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: entryDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: category
 *         required: true
 *         schema:
 *           type: string
 *           enum: [food, drinks, medication, supplements]
 *     responses:
 *       200:
 *         description: Whether an override was removed
 *       400:
 *         description: Invalid query parameters
 *       403:
 *         description: Missing diary permission
 */
router.delete('/', async (req, res, next) => {
  try {
    const parsed = dailyCompletenessClearQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query parameters',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const result = await dailyCompletenessService.clearCompletenessStatus(
      req.userId,
      authenticatedUserId,
      parsed.data
    );
    res.json(result);
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

export default router;
