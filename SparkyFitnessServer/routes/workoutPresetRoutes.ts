import express from 'express';
import {
  workoutPresetCreateRequestSchema,
  workoutPresetUpdateRequestSchema,
} from '@workspace/shared';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { authenticate } from '../middleware/authMiddleware.js';
import workoutPresetService from '../services/workoutPresetService.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import { getClientIp } from '../utils/clientIp.js';
import { textQueryParam } from '../utils/queryParams.js';
const router = express.Router();
// Per-IP cap ahead of authentication so static analysis sees the limiter
// before authorization; authenticated callers also get a per-user write cap.
const presetIpRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
router.use(presetIpRateLimiter);
const presetWriteRateLimiter = createUserRateLimiter(60, 60_000);
const enforcePresetWriteRateLimit: express.RequestHandler = (
  req,
  res,
  next
) => {
  const retryAfter = presetWriteRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many workout preset changes. Please try again shortly.',
    });
    return;
  }
  next();
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sendValidationError(res: any, message: any, error: any) {
  return res.status(400).json({
    error: message,
    details: error.flatten(),
  });
}
/** Route params must be a canonical positive integer serial ID. */
function parseWorkoutPresetId(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw : String(raw ?? '');
  return /^[1-9]\d*$/.test(value) ? value : null;
}
/**
 * @swagger
 * /workout-presets:
 *   post:
 *     summary: Create a new workout preset
 *     tags: [Fitness & Workouts]
 *     description: Creates a new workout preset for the authenticated user.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/WorkoutPreset'
 *     responses:
 *       201:
 *         description: The workout preset was created successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/WorkoutPreset'
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.post(
  '/',
  authenticate,
  enforcePresetWriteRateLimit,
  async (req, res, next) => {
    try {
      const parsedBody = workoutPresetCreateRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return sendValidationError(
          res,
          'Invalid workout preset payload.',
          parsedBody.error
        );
      }
      const newPreset = await workoutPresetService.createWorkoutPreset(
        req.userId,
        parsedBody.data
      );
      res.status(201).json(newPreset);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /workout-presets:
 *   get:
 *     summary: Get all workout presets
 *     tags: [Fitness & Workouts]
 *     description: Retrieves all workout presets available to the authenticated user (including public ones).
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *         description: Page number for pagination.
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *         description: Number of presets per page.
 *     responses:
 *       200:
 *         description: A paginated list of workout presets.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 presets:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/WorkoutPreset'
 *                 total:
 *                   type: integer
 *                 page:
 *                   type: integer
 *                 limit:
 *                   type: integer
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.get('/', authenticate, async (req, res, next) => {
  try {
    // @ts-expect-error TS(2345): Argument of type 'string | ParsedQs | (string | Pa... Remove this comment to see the full error message
    const page = parseInt(req.query.page, 10) || 1;
    // @ts-expect-error TS(2345): Argument of type 'string | ParsedQs | (string | Pa... Remove this comment to see the full error message
    const limit = parseInt(req.query.limit, 10) || 10;
    const presets = await workoutPresetService.getWorkoutPresets(
      req.userId,
      page,
      limit
    );
    res.status(200).json(presets);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /workout-presets/search:
 *   get:
 *     summary: Search for workout presets
 *     tags: [Fitness & Workouts]
 *     description: Searches for workout presets based on a name search term.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: searchTerm
 *         required: true
 *         schema:
 *           type: string
 *         description: The name or part of the name to search for.
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Maximum number of results to return.
 *     responses:
 *       200:
 *         description: A list of workout presets matching the search term.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/WorkoutPreset'
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.get('/search', authenticate, async (req, res, next) => {
  try {
    const searchTerm = textQueryParam(req.query, 'searchTerm');
    // @ts-expect-error TS(2345): Argument of type 'string | ParsedQs | (string | Pa... Remove this comment to see the full error message
    const limit = req.query.limit ? parseInt(req.query.limit, 10) : null;
    const presets = await workoutPresetService.searchWorkoutPresets(
      searchTerm,

      req.userId,
      limit
    );
    res.status(200).json(presets);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /workout-presets/{id}:
 *   get:
 *     summary: Get a specific workout preset by ID
 *     tags: [Fitness & Workouts]
 *     description: Retrieves a specific workout preset by its ID.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the workout preset to retrieve.
 *     responses:
 *       200:
 *         description: The requested workout preset.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/WorkoutPreset'
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Workout preset not found.
 *       500:
 *         description: Internal server error.
 */
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const presetId = parseWorkoutPresetId(req.params.id);
    if (!presetId) {
      return res.status(400).json({ error: 'Invalid workout preset ID.' });
    }
    const preset = await workoutPresetService.getWorkoutPresetById(
      req.userId,
      presetId
    );
    res.status(200).json(preset);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Workout preset not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /workout-presets/{id}:
 *   put:
 *     summary: Update an existing workout preset
 *     tags: [Fitness & Workouts]
 *     description: Updates an existing workout preset.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the workout preset to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/WorkoutPreset'
 *     responses:
 *       200:
 *         description: The workout preset was updated successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/WorkoutPreset'
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Workout preset not found or could not be updated.
 *       500:
 *         description: Internal server error.
 */
router.put(
  '/:id',
  authenticate,
  enforcePresetWriteRateLimit,
  async (req, res, next) => {
    try {
      const parsedBody = workoutPresetUpdateRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return sendValidationError(
          res,
          'Invalid workout preset payload.',
          parsedBody.error
        );
      }
      const presetId = parseWorkoutPresetId(req.params.id);
      if (!presetId) {
        return res.status(400).json({ error: 'Invalid workout preset ID.' });
      }
      const updatedPreset = await workoutPresetService.updateWorkoutPreset(
        req.userId,
        presetId,
        parsedBody.data
      );
      res.status(200).json(updatedPreset);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Forbidden')) {
        return res.status(403).json({ error: error.message });
      }
      if (
        error instanceof Error &&
        error.message === 'Workout preset not found or could not be updated.'
      ) {
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /workout-presets/{id}:
 *   delete:
 *     summary: Delete a workout preset
 *     tags: [Fitness & Workouts]
 *     description: Deletes a specific workout preset.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the workout preset to delete.
 *     responses:
 *       200:
 *         description: Workout preset deleted successfully.
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Workout preset not found or could not be deleted.
 *       500:
 *         description: Internal server error.
 */
router.delete(
  '/:id',
  authenticate,
  enforcePresetWriteRateLimit,
  async (req, res, next) => {
    try {
      const presetId = parseWorkoutPresetId(req.params.id);
      if (!presetId) {
        return res.status(400).json({ error: 'Invalid workout preset ID.' });
      }
      const result = await workoutPresetService.deleteWorkoutPreset(
        req.userId,
        presetId
      );
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Forbidden')) {
        return res.status(403).json({ error: error.message });
      }
      if (
        error instanceof Error &&
        error.message === 'Workout preset not found or could not be deleted.'
      ) {
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
export default router;
