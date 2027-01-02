import express, { RequestHandler } from 'express';
import { z } from 'zod';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import alcoholWeekService from '../../services/alcoholWeekService.js';
import hydrationNutritionRangeService from '../../services/hydrationNutritionRangeService.js';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import compareService from '../../services/compareService.js';
import insightsService from '../../services/insightsService.js';
import exerciseEntryRepository from '../../models/exerciseEntry.js';
import yearInReviewService from '../../services/yearInReviewService.js';
import loggingStreakService from '../../services/loggingStreakService.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import {
  CompareModeError,
  compareQuerySchema,
  compareSinceMedicationQuerySchema,
  compareSinceQuerySchema,
  insightsQuerySchema,
  isDayString,
  yearInReviewQuerySchema,
  type CompareResponse,
  type CompareSinceMedicationResponse,
  type CompareSinceResponse,
  type InsightsResponse,
  type WorkoutDaysResponse,
} from '@workspace/shared';

const router = express.Router();

router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('reports'));

const AlcoholWeekQuerySchema = z.object({
  date: z.string().refine(isDayString, {
    message: 'Date must be in YYYY-MM-DD format',
  }),
});

// Same bound as dailySummaryRoutes.ts's /range: a year of chart is already
// more than any Trends view renders legibly, and it caps the zero-fill loop.
const HYDRATION_NUTRITION_MAX_RANGE_DAYS = 366;
const MS_PER_DAY = 86_400_000;

const HydrationNutritionRangeQuerySchema = z
  .object({
    start: z.string().refine(isDayString, {
      message: 'start must be in YYYY-MM-DD format',
    }),
    end: z.string().refine(isDayString, {
      message: 'end must be in YYYY-MM-DD format',
    }),
  })
  .refine((q) => q.start <= q.end, {
    message: 'start must not be after end',
    path: ['start'],
  })
  .refine(
    (q) =>
      Math.round(
        (Date.parse(`${q.end}T00:00:00Z`) -
          Date.parse(`${q.start}T00:00:00Z`)) /
          MS_PER_DAY
      ) +
        1 <=
      HYDRATION_NUTRITION_MAX_RANGE_DAYS,
    {
      message: `Date range must not exceed ${HYDRATION_NUTRITION_MAX_RANGE_DAYS} days`,
      path: ['end'],
    }
  );

/**
 * @swagger
 * /v2/reports/alcohol-week:
 *   get:
 *     summary: Get weekly alcohol consumption rollup and limit progress
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Any date within the target week (YYYY-MM-DD)
 *     responses:
 *       200:
 *         description: Weekly alcohol summary.
 *       400:
 *         description: Validation error.
 */
const getAlcoholWeekHandler: RequestHandler = async (req, res, next) => {
  try {
    const queryResult = AlcoholWeekQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      res.status(400).json({
        error: 'Validation error',
        details: queryResult.error.flatten().fieldErrors,
      });
      return;
    }

    const { date } = queryResult.data;
    const result = await alcoholWeekService.getAlcoholWeek(req.userId, date);
    res.status(200).json(result);
  } catch (error: unknown) {
    next(error);
  }
};

router.get('/alcohol-week', getAlcoholWeekHandler);

/**
 * @swagger
 * /v2/reports/hydration-nutrition-range:
 *   get:
 *     summary: Get zero-padded daily hydration, caffeine and alcohol totals for a date range
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: start
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: end
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: One row per day in the range with water_ml, caffeine_mg and alcohol_g.
 *       400:
 *         description: Validation error.
 */
const getHydrationNutritionRangeHandler: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const queryResult = HydrationNutritionRangeQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      res.status(400).json({
        error: 'Validation error',
        details: queryResult.error.flatten().fieldErrors,
      });
      return;
    }

    const { start, end } = queryResult.data;
    const result =
      await hydrationNutritionRangeService.getHydrationNutritionRange(
        req.userId,
        start,
        end
      );
    res.status(200).json(result);
  } catch (error: unknown) {
    next(error);
  }
};

router.get('/hydration-nutrition-range', getHydrationNutritionRangeHandler);

/**
 * @swagger
 * /v2/reports/workout-days:
 *   get:
 *     summary: Get per-day workout counts for the workout heatmap
 *     description: Only days with at least one logged workout are returned. Device "Active Calories" summary rows are not counted.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: start
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: end
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: Days with workouts and their entry counts.
 *       400:
 *         description: Validation error (bad dates, or a range over 366 days).
 */
const getWorkoutDaysHandler: RequestHandler = async (req, res, next) => {
  try {
    // Same 366-day bounded day range as hydration-nutrition-range.
    const queryResult = HydrationNutritionRangeQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      res.status(400).json({
        error: 'Validation error',
        details: queryResult.error.flatten().fieldErrors,
      });
      return;
    }
    const { start, end } = queryResult.data;
    const days = await exerciseEntryRepository.getWorkoutDayCounts(
      req.userId,
      start,
      end
    );
    const body: WorkoutDaysResponse = { days };
    res.status(200).json(body);
  } catch (error: unknown) {
    next(error);
  }
};

router.get('/workout-days', getWorkoutDaysHandler);

/**
 * @swagger
 * /v2/reports/compare:
 *   get:
 *     summary: Compare any two tracked things
 *     description: Does A go with B? Pairs the two over the range by day (or by week) and reports how strongly they move together. Only available for your own account.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: a
 *         schema:
 *           type: string
 *         description: First metric key. Required except in sinceMedication mode.
 *       - in: query
 *         name: b
 *         required: true
 *         schema:
 *           type: string
 *         description: Second metric key (must differ from a).
 *       - in: query
 *         name: mode
 *         schema:
 *           type: string
 *           enum: [day, week, since, sinceMedication]
 *           default: day
 *         description: "`since` compares the outcome before and since a habit started (A is the habit, B the outcome). `sinceMedication` compares it around a day the medication in `medicationId` started, changed dose or stopped."
 *       - in: query
 *         name: medicationId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: sinceMedication mode only, required. One of your own medications.
 *       - in: query
 *         name: timing
 *         schema:
 *           type: integer
 *           enum: [-1, 0, 1]
 *           default: 0
 *         description: Shift B against A by this many days (day mode only).
 *       - in: query
 *         name: start
 *         schema:
 *           type: string
 *           format: date
 *         description: First day of the range. Required for day and week mode; not used in since mode.
 *       - in: query
 *         name: end
 *         schema:
 *           type: string
 *           format: date
 *         description: Last day of the range. Required for day and week mode; not used in since mode.
 *       - in: query
 *         name: habitStart
 *         schema:
 *           type: string
 *           format: date
 *         description: Since mode only, optional. The day the habit started (YYYY-MM-DD); must be before today and at most 730 days ago. When absent the server suggests one. In sinceMedication mode, the day to compare around.
 *       - in: query
 *         name: line
 *         schema:
 *           type: number
 *         description: Since mode only, optional. The line for "share of days at or above", in the outcome's own scale. Defaults to a sensible line for the outcome.
 *     responses:
 *       200:
 *         description: The comparison result, or a not-enough-data answer. `through` (YYYY-MM-DD) is the last day included; today, or the current week in week mode, is left out until it is over. In since mode the answer has `mode` 'since', the habit and outcome raw values over the before and since stretches, and the result - suggested start, before and since stretches, the difference with its 95% range and p, typical range, share at or above the line, regularity, and an already-changing warning. In sinceMedication mode it has `mode` 'sinceMedication', the medication with the days it started, changed or stopped, the outcome and the same result.
 *       400:
 *         description: Validation error (unknown metric, same metric twice, span over 180 days or 366 in week mode, metric not offered weekly; in since mode, a metric not offered in since mode (weight trend), habitStart not before today or more than 730 days ago).
 *       403:
 *         description: Called on behalf of another account.
 */
const getCompareHandler: RequestHandler = async (req, res, next) => {
  try {
    if (req.query.mode === 'since') {
      const sinceResult = compareSinceQuerySchema.safeParse(req.query);
      if (!sinceResult.success) {
        res.status(400).json({
          error: 'Validation error',
          details: sinceResult.error.flatten().fieldErrors,
        });
        return;
      }
      const sinceBody: CompareSinceResponse =
        await compareService.getCompareSince(req.userId, sinceResult.data);
      res.status(200).json(sinceBody);
      return;
    }
    if (req.query.mode === 'sinceMedication') {
      const medicationResult = compareSinceMedicationQuerySchema.safeParse(
        req.query
      );
      if (!medicationResult.success) {
        res.status(400).json({
          error: 'Validation error',
          details: medicationResult.error.flatten().fieldErrors,
        });
        return;
      }
      const medicationBody: CompareSinceMedicationResponse =
        await compareService.getCompareSinceMedication(
          req.userId,
          medicationResult.data
        );
      res.status(200).json(medicationBody);
      return;
    }
    const queryResult = compareQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      res.status(400).json({
        error: 'Validation error',
        details: queryResult.error.flatten().fieldErrors,
      });
      return;
    }
    const body: CompareResponse = await compareService.getCompare(
      req.userId,
      queryResult.data
    );
    res.status(200).json(body);
  } catch (error: unknown) {
    // Only a question asked out of range is the caller's mistake: a metric in a mode it has no
    // form in, or a since start that is not before today or is older than the start limit.
    if (error instanceof CompareModeError) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
};

router.get('/compare', requireSelfActor, getCompareHandler);

/**
 * @swagger
 * /v2/reports/insights:
 *   get:
 *     summary: Get what seems to go with better or worse sleep, HRV, mood and energy
 *     description: Tests the last 90 days of the person's own logs, one fixed timing per pair, and returns at most 5 findings that pass Compare's test, a Benjamini-Hochberg correction across every tested pair, the weekend and direction checks and a minimum difference. Ids and numbers only. These are associations, not causes. Nothing is stored. Only available for your own account.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: platform
 *         schema:
 *           type: string
 *           enum: [web, mobile]
 *         description: Whose feature switches apply. Without it, a feature on in either app is included.
 *     responses:
 *       200:
 *         description: The findings, how many pairs were tested, and what the closest untested things still need.
 *       400:
 *         description: Unknown platform.
 *       403:
 *         description: Called on behalf of another account.
 */
const getInsightsHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = insightsQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({
        error: 'Validation error',
        details: query.error.flatten().fieldErrors,
      });
      return;
    }
    const body: InsightsResponse = await insightsService.getInsights(
      req.userId,
      query.data.platform
    );
    res.status(200).json(body);
  } catch (error: unknown) {
    next(error);
  }
};

router.get('/insights', requireSelfActor, getInsightsHandler);

const yearInReviewRateLimiter = createUserRateLimiter(30, 60_000);

/**
 * @swagger
 * /v2/reports/year-in-review:
 *   get:
 *     summary: Get one year's Year in Review totals
 *     description: Workouts, longest training streak, top exercises, days with food logged, total steps and average sleep for a calendar year. A section with nothing logged is null. Only available for your own account.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: year
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 2000
 *           maximum: 2100
 *     responses:
 *       200:
 *         description: The year's totals.
 *       400:
 *         description: Missing or invalid year.
 *       403:
 *         description: Called on behalf of another account.
 *       429:
 *         description: Too many requests.
 */
const getYearInReviewHandler: RequestHandler = async (req, res, next) => {
  try {
    const retryAfter = yearInReviewRateLimiter.hit(req.userId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      res
        .status(429)
        .json({ error: 'Too many requests. Please try again later.' });
      return;
    }
    const query = yearInReviewQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({
        error: 'Validation error',
        details: query.error.flatten().fieldErrors,
      });
      return;
    }
    res
      .status(200)
      .json(
        await yearInReviewService.getYearInReview(req.userId, query.data.year)
      );
  } catch (error: unknown) {
    next(error);
  }
};

// codeql[js/missing-rate-limiting] yearInReviewRateLimiter above is this repo's
// in-house limiter, which CodeQL does not recognize.
router.get('/year-in-review', requireSelfActor, getYearInReviewHandler);

const loggingStreakRateLimiter = createUserRateLimiter(60, 60_000);

/**
 * @swagger
 * /v2/reports/logging-streak:
 *   get:
 *     summary: Get the current and longest logging streak
 *     description: Consecutive days with any food, exercise or check-in entry. Only available for your own account.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The current and longest streak in days.
 *       403:
 *         description: Called on behalf of another account.
 *       429:
 *         description: Too many requests.
 */
const getLoggingStreakHandler: RequestHandler = async (req, res, next) => {
  try {
    const retryAfter = loggingStreakRateLimiter.hit(req.userId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      res
        .status(429)
        .json({ error: 'Too many requests. Please try again later.' });
      return;
    }
    res
      .status(200)
      .json(await loggingStreakService.getLoggingStreak(req.userId));
  } catch (error: unknown) {
    next(error);
  }
};

// codeql[js/missing-rate-limiting] loggingStreakRateLimiter above is this
// repo's in-house limiter, which CodeQL does not recognize.
router.get('/logging-streak', requireSelfActor, getLoggingStreakHandler);

export default router;
