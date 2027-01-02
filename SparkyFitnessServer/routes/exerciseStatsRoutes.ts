import express, { type Request, type Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { authenticate } from '../middleware/authMiddleware.js';
import { getClientIp } from '../utils/clientIp.js';
import { ValidationError } from '../utils/errors.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import exerciseStatsService from '../services/exerciseStatsService.js';
import zone2TrendService from '../services/zone2TrendService.js';
import {
  exerciseStatsSummaryQuerySchema,
  exerciseActivityQueryRequestSchema,
  powerCurveQuerySchema,
  toWeekStart,
  zone2TrendQuerySchema,
} from '@workspace/shared';

const router = express.Router();
const statsRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
router.use(statsRateLimiter);

/**
 * Resolves the target user for an exercise-stats request and verifies `reports`
 * access whenever the actor differs from the target (including switched-context
 * delegates where `req.userId` is already the target owner).
 */
async function resolveAuthorizedTargetUserId(
  req: Request,
  res: Response,
  requestedUserId: string | undefined,
  forbiddenMessage: string
): Promise<string | null> {
  const targetUserId = requestedUserId || req.userId;
  if (!targetUserId) {
    res.status(400).json({ error: 'Target User ID is required.' });
    return null;
  }

  const actorUserId = req.authenticatedUserId || req.userId;
  if (actorUserId && targetUserId !== actorUserId) {
    const hasPermission = await canAccessUserData(
      targetUserId,
      'reports',
      actorUserId
    );
    if (!hasPermission) {
      res.status(403).json({ error: forbiddenMessage });
      return null;
    }
  }

  return targetUserId;
}

/** Parses request input, refusing invalid values with a readable 400. */
function parseRequest<T extends z.ZodType>(
  schema: T,
  input: unknown
): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ValidationError(
    result.error.issues
      .map((issue) => [issue.path.join('.'), issue.message])
      .map((parts) => parts.filter(Boolean).join(': '))
      .join(', ')
  );
}

const UNIT_SYSTEMS = ['metric', 'imperial'] as const;
type UnitSystem = (typeof UNIT_SYSTEMS)[number];

/**
 * Resolves the documented `unitSystem` enum, defaulting to metric when absent.
 * Returns null for anything else so the route can answer 400 rather than
 * silently formatting an unrecognised value as metric — a caller that
 * misspells "imperial" should be told, not handed the wrong units.
 */
function parseUnitSystem(raw: unknown): UnitSystem | null {
  if (raw === undefined) return 'metric';
  return typeof raw === 'string' && UNIT_SYSTEMS.includes(raw as UnitSystem)
    ? (raw as UnitSystem)
    : null;
}

const bestEffortsQuerySchema = z.object({
  userId: z.string().uuid().optional(),
});

const INVALID_UNIT_SYSTEM_ERROR =
  "Invalid unitSystem. Expected 'metric' or 'imperial'.";

/**
 * @swagger
 * /exercise-stats/summary:
 *   get:
 *     summary: Get multi-interval exercise totals, trends, and period-over-period comparison
 *     tags: [Exercise Stats]
 *     security:
 *       - cookieAuth: []
 */
router.get('/summary', authenticate, async (req, res, next) => {
  try {
    const { userId, ...queryParams } = req.query;
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      userId as string | undefined,
      'Forbidden: You do not have permission to view stats for this user.'
    );
    if (!targetUserId) return;

    const parsedQuery = parseRequest(
      exerciseStatsSummaryQuerySchema,
      queryParams
    );
    const summary = await exerciseStatsService.getExerciseStatsSummary(
      targetUserId,
      parsedQuery
    );

    res.status(200).json(summary);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /exercise-stats/query:
 *   post:
 *     summary: Interrogate and filter activities (e.g. query all Half Marathons by distance/pace/date)
 *     tags: [Exercise Stats]
 *     security:
 *       - cookieAuth: []
 */
router.post('/query', authenticate, async (req, res, next) => {
  try {
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      req.body.userId,
      'Forbidden: You do not have permission to query activities for this user.'
    );
    if (!targetUserId) return;

    const parsedBody = parseRequest(
      exerciseActivityQueryRequestSchema,
      req.body
    );
    const queryResults = await exerciseStatsService.queryExerciseActivities(
      targetUserId,
      parsedBody
    );

    res.status(200).json(queryResults);
  } catch (error) {
    next(error);
  }
});

/**
 * Convenience GET endpoint for query activity interrogation
 */
router.get('/query', authenticate, async (req, res, next) => {
  try {
    const {
      userId,
      page,
      pageSize,
      distanceMinMeters,
      distanceMaxMeters,
      ...otherQuery
    } = req.query;
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      userId as string | undefined,
      'Forbidden: You do not have permission to query activities for this user.'
    );
    if (!targetUserId) return;

    const parsedQuery = parseRequest(exerciseActivityQueryRequestSchema, {
      ...otherQuery,
      page: page ? parseInt(page as string, 10) : 1,
      pageSize: pageSize ? parseInt(pageSize as string, 10) : 20,
      distanceMinMeters: distanceMinMeters
        ? parseFloat(distanceMinMeters as string)
        : undefined,
      distanceMaxMeters: distanceMaxMeters
        ? parseFloat(distanceMaxMeters as string)
        : undefined,
    });

    const queryResults = await exerciseStatsService.queryExerciseActivities(
      targetUserId,
      parsedQuery
    );

    res.status(200).json(queryResults);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /exercise-stats/prs:
 *   get:
 *     summary: Get personal records (PRs) matrix across distance milestones and 1RMs
 *     description: >
 *       Returns one cardio record per (sportGroup, distance standard) pair.
 *       sportGroup is the record boundary, so a hike and a walk compete for the
 *       same walk record, while sport describes the winning activity itself.
 *       Records are only comparable within a sportGroup — a 1 km walk is slower
 *       than a 1 mile run — so group by sportGroup rather than render a flat list.
 *     tags: [Exercise Stats]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: string, format: uuid }
 *         description: Target user; defaults to the authenticated user. Requires reports permission for anyone else.
 *       - in: query
 *         name: unitSystem
 *         schema: { type: string, enum: [metric, imperial], default: metric }
 *         description: Controls distance and pace formatting in the response.
 *     responses:
 *       200:
 *         description: Personal records matrix.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ExercisePRMatrixResponse'
 *       400:
 *         description: Target User ID is required, or unitSystem is not metric/imperial.
 *       403:
 *         description: Forbidden — no reports permission for the requested user.
 */
router.get('/prs', authenticate, async (req, res, next) => {
  try {
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      req.query.userId as string | undefined,
      'Forbidden: You do not have permission to view PRs for this user.'
    );
    if (!targetUserId) return;

    const unitSystem = parseUnitSystem(req.query.unitSystem);
    if (!unitSystem) {
      return res.status(400).json({ error: INVALID_UNIT_SYSTEM_ERROR });
    }
    const prMatrix = await exerciseStatsService.getPersonalRecordMatrix(
      targetUserId,
      unitSystem
    );
    res.status(200).json(prMatrix);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /exercise-stats/best-efforts:
 *   get:
 *     summary: Fastest 1 km, 1 mile, 5 km, 10 km and half marathon found inside any run
 *     tags: [Exercise Stats]
 *     description: >
 *       Searches the stored GPS tracks of runs for the fastest contiguous
 *       stretch of each distance, so a quick kilometre inside a long run counts.
 *       A run with no GPS track is not searched. A stretch never spans a pause or a
 *       gap in the recording. Distances are returned in metres; the client
 *       formats them in the person's unit. At most the 1000 most recent
 *       qualifying runs are searched; `truncated` says when there were more.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: string, format: uuid }
 *         description: Target user; defaults to the authenticated user. Requires reports permission for anyone else.
 *     responses:
 *       200:
 *         description: One item per distance the runs reach, shortest first.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/BestEffortsResponse'
 *       400:
 *         description: Target User ID is required, or userId is not a valid UUID.
 *       403:
 *         description: Forbidden — no reports permission for the requested user.
 */
router.get('/best-efforts', authenticate, async (req, res, next) => {
  try {
    const query = bestEffortsQuerySchema.safeParse(req.query);
    if (!query.success) {
      return res.status(400).json({ error: 'userId must be a valid UUID.' });
    }
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      query.data.userId,
      'Forbidden: You do not have permission to view best efforts for this user.'
    );
    if (!targetUserId) return;

    const bestEfforts = await exerciseStatsService.getBestEfforts(targetUserId);
    res.status(200).json(bestEfforts);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /exercise-stats/power-curve:
 *   get:
 *     summary: Get the best average power for each duration (5 s to 60 min) over rides with power
 *     tags: [Exercise Stats]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: string, format: uuid }
 *         description: Target user; defaults to the account the session is currently acting in (the signed-in person, or the family member after a profile switch). Requires reports permission for anyone else.
 *       - in: query
 *         name: days
 *         schema: { type: integer, minimum: 7, maximum: 365, default: 90 }
 *         description: Length of the recent window, ending today.
 *     responses:
 *       200:
 *         description: Best power per duration in the recent window and over every ride read, each with the ride it came from.
 *       400:
 *         description: Target User ID is required, or days is out of range.
 *       403:
 *         description: Forbidden — no reports permission for the requested user.
 */
router.get('/power-curve', authenticate, async (req, res, next) => {
  try {
    const parsed = powerCurveQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query. days must be a whole number from 7 to 365.',
      });
    }
    const { userId, days } = parsed.data;
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      userId,
      'Forbidden: You do not have permission to view the power curve for this user.'
    );
    if (!targetUserId) return;
    const curve = await exerciseStatsService.getPowerCurve(targetUserId, days);
    res.status(200).json(curve);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /exercise-stats/zone2-trend:
 *   get:
 *     summary: Get how much of each week's running was in, above and below heart rate zone 2
 *     tags: [Exercise Stats]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: string, format: uuid }
 *         description: Target user; defaults to the account the session is currently acting in. Requires reports permission for anyone else.
 *       - in: query
 *         name: weeks
 *         schema: { type: integer, minimum: 4, maximum: 26, default: 12 }
 *         description: Weeks covered, the current one included.
 *       - in: query
 *         name: weekStartsOn
 *         schema: { type: integer, minimum: 0, maximum: 6, default: 1 }
 *         description: First day of the week, 0 for Sunday.
 *     responses:
 *       200:
 *         description: The zone 2 range and one item per week, oldest first.
 *       400:
 *         description: Target User ID is required, or weeks or weekStartsOn is out of range.
 *       403:
 *         description: Forbidden — no reports permission for the requested user.
 */
router.get('/zone2-trend', authenticate, async (req, res, next) => {
  try {
    const parsed = zone2TrendQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error:
          'Invalid query. weeks must be a whole number from 4 to 26 and weekStartsOn from 0 to 6.',
      });
    }
    const { userId, weeks, weekStartsOn } = parsed.data;
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      userId,
      'Forbidden: You do not have permission to view the Zone 2 trend for this user.'
    );
    if (!targetUserId) return;
    const trend = await zone2TrendService.getZone2Trend(
      targetUserId,
      weeks,
      toWeekStart(weekStartsOn)
    );
    res.status(200).json(trend);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /exercise-stats/matched-courses:
 *   get:
 *     summary: Get grouped matched courses and repeated loop activities
 *     tags: [Exercise Stats]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: string, format: uuid }
 *         description: Target user; defaults to the authenticated user. Requires reports permission for anyone else.
 *       - in: query
 *         name: unitSystem
 *         schema: { type: string, enum: [metric, imperial], default: metric }
 *         description: Controls distance and pace formatting in the response.
 *     responses:
 *       200:
 *         description: Repeated courses with their recent activities.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/MatchedCoursesResponse'
 *       400:
 *         description: Target User ID is required, or unitSystem is not metric/imperial.
 *       403:
 *         description: Forbidden — no reports permission for the requested user.
 */
router.get('/matched-courses', authenticate, async (req, res, next) => {
  try {
    const targetUserId = await resolveAuthorizedTargetUserId(
      req,
      res,
      req.query.userId as string | undefined,
      'Forbidden: You do not have permission to view matched courses for this user.'
    );
    if (!targetUserId) return;

    const unitSystem = parseUnitSystem(req.query.unitSystem);
    if (!unitSystem) {
      return res.status(400).json({ error: INVALID_UNIT_SYSTEM_ERROR });
    }
    const matchedCourses = await exerciseStatsService.getMatchedCourses(
      targetUserId,
      unitSystem
    );
    res.status(200).json(matchedCourses);
  } catch (error) {
    next(error);
  }
});

export default router;
