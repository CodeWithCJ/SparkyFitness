import express from 'express';
import { z } from 'zod';
import {
  createPresetSessionRequestSchema,
  updatePresetSessionRequestSchema,
  presetSessionResponseSchema,
} from '@workspace/shared';
import exercisePresetEntryRepository from '../models/exercisePresetEntryRepository.js';
import exerciseService from '../services/exerciseService.js';
import { log } from '../config/logging.js';
const router = express.Router();
const presetEntryIdParamSchema = z.object({
  id: z.string().uuid(),
});
const deletePresetEntryQuerySchema = z.object({
  expected_revision: z.coerce.number().int().positive().optional(),
  only_if_unfinished: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const isAuthenticated = (req: any, res: any, next: any) => {
  if (!req.userId) {
    return res.status(401).json({ message: 'Unauthorized' });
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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function handleRouteError(error: any, res: any, next: any) {
  if (error?.status) {
    return res.status(error.status).json({ message: error.message });
  }
  if (error instanceof z.ZodError) {
    log('error', 'Grouped workout response validation failed:', error);
    return next(
      Object.assign(new Error('Internal response validation failed'), {
        status: 500,
      })
    );
  }
  return next(error);
}
/**
 * @swagger
 * tags:
 *   name: Fitness & Workouts
 *   description: Exercise database, workout presets, and activity logging.
 */
/**
 * @swagger
 * /exercise-preset-entries:
 *   post:
 *     summary: Create a grouped workout session
 *     tags: [Fitness & Workouts]
 *     description: |
 *       Creates a grouped workout from a workout preset, an inline exercises array, or both.
 *       `workout_preset_id` alone copies that preset's own stored exercise/set structure.
 *       `exercises` alone creates a freeform session with the given structure.
 *       Both together (e.g. a live workout started from a preset) tag the session to that
 *       preset for stats scoping while using the client-supplied exercise/set structure
 *       verbatim, keeping the session editable like any other client-authored session.
 *       Returns the full nested grouped session payload used by the mobile client.
 *       A client may mint the session `id` itself. Repeating a create with an `id` the caller already created
 *       returns the stored session with 200 and creates nothing, so a client that lost the first answer can retry.
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: A session with the supplied `id` already exists for this user; it is returned unchanged.
 *       201:
 *         description: The grouped workout session was created successfully.
 *       409:
 *         description: The supplied `id` cannot be used.
 *       400:
 *         description: Invalid request body.
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: Workout preset not found.
 */
router.post('/', isAuthenticated, async (req, res, next) => {
  try {
    const parsedBody = createPresetSessionRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return sendValidationError(
        res,
        'Invalid grouped workout payload.',
        parsedBody.error
      );
    }
    const { session, replayed } =
      await exerciseService.createOrReplayGroupedWorkoutSession(
        req.userId,

        req.originalUserId || req.userId,
        parsedBody.data
      );
    const response = presetSessionResponseSchema.parse(session);
    // 200 tells a client that minted the id that this was a repeat: nothing
    // was created and the stored session may be older than what it sent.
    res.status(replayed ? 200 : 201).json(response);
  } catch (error) {
    log('error', 'Error creating grouped workout session:', error);
    handleRouteError(error, res, next);
  }
});

/**
 * @swagger
 * /exercise-preset-entries/locations:
 *   get:
 *     summary: Get distinct workout locations previously logged by the user
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: List of location names.
 *       401:
 *         description: Unauthorized.
 */
router.get('/locations', isAuthenticated, async (req, res, next) => {
  try {
    const locations = await exercisePresetEntryRepository.getDistinctLocations(
      req.userId
    );
    res.status(200).json(locations);
  } catch (error) {
    log('error', 'Error fetching distinct workout locations:', error);
    handleRouteError(error, res, next);
  }
});

/**
 * @swagger
 * /exercise-preset-entries/{id}:
 *   get:
 *     summary: Get a grouped workout session by ID
 *     tags: [Fitness & Workouts]
 *     description: Returns the full nested grouped workout session, including child exercises and sets.
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The grouped workout session.
 *       400:
 *         description: Invalid grouped workout ID.
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: Grouped workout session not found.
 */
router.get('/:id', isAuthenticated, async (req, res, next) => {
  try {
    const parsedParams = presetEntryIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendValidationError(
        res,
        'Invalid grouped workout id.',
        parsedParams.error
      );
    }
    const groupedWorkout = await exerciseService.getGroupedWorkoutSessionById(
      req.userId,
      parsedParams.data.id
    );
    if (!groupedWorkout) {
      return res
        .status(404)
        .json({ message: 'Exercise preset entry not found.' });
    }
    const response = presetSessionResponseSchema.parse(groupedWorkout);
    res.status(200).json(response);
  } catch (error) {
    log(
      'error',
      `Error getting grouped workout session ${req.params.id}:`,
      error
    );
    handleRouteError(error, res, next);
  }
});
/**
 * @swagger
 * /exercise-preset-entries/{id}:
 *   put:
 *     summary: Update a grouped workout session
 *     tags: [Fitness & Workouts]
 *     description: Updates grouped workout header fields and, for manual, sparky, or workout plan sessions, can replace the child exercises array in one request. Returns the full nested grouped session payload.
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The grouped workout session was updated successfully.
 *       400:
 *         description: Invalid request body or grouped workout ID.
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: Grouped workout session not found.
 *       409:
 *         description: Nested exercise edits are not supported for synced/imported grouped workouts.
 */
router.put('/:id', isAuthenticated, async (req, res, next) => {
  try {
    const parsedParams = presetEntryIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendValidationError(
        res,
        'Invalid grouped workout id.',
        parsedParams.error
      );
    }
    const parsedBody = updatePresetSessionRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return sendValidationError(
        res,
        'Invalid grouped workout update payload.',
        parsedBody.error
      );
    }
    const groupedWorkout = await exerciseService.updateGroupedWorkoutSession(
      req.userId,

      req.originalUserId || req.userId,
      parsedParams.data.id,
      parsedBody.data
    );
    const response = presetSessionResponseSchema.parse(groupedWorkout);
    res.status(200).json(response);
  } catch (error) {
    log(
      'error',
      `Error updating grouped workout session ${req.params.id}:`,
      error
    );
    handleRouteError(error, res, next);
  }
});
/**
 * @swagger
 * /exercise-preset-entries/{id}:
 *   delete:
 *     summary: Delete a grouped workout session
 *     tags: [Fitness & Workouts]
 *     description: >
 *       Deletes a grouped workout session and cascades to its child exercise entries.
 *       When neither optional guard parameter is supplied, deletion is unconditional.
 *       Supply `expected_revision` and/or `only_if_unfinished=true` to perform an atomic
 *       guarded delete that returns 409 Conflict if another device modified or finished
 *       the session.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Grouped workout session ID.
 *       - in: query
 *         name: expected_revision
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1
 *         description: Optional expected session revision; returns 409 if the current server revision differs.
 *       - in: query
 *         name: only_if_unfinished
 *         required: false
 *         schema:
 *           type: boolean
 *         description: When true, refuses deletion with 409 if the session already has a `finished_at` timestamp.
 *     responses:
 *       204:
 *         description: Grouped workout session deleted successfully.
 *       400:
 *         description: Invalid grouped workout ID or invalid guarded-delete query parameters (`expected_revision` / `only_if_unfinished`).
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: Grouped workout session not found.
 *       409:
 *         description: Guarded delete refused because the workout session was modified or finished by another device.
 */
router.delete('/:id', isAuthenticated, async (req, res, next) => {
  try {
    const parsedParams = presetEntryIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendValidationError(
        res,
        'Invalid grouped workout id.',
        parsedParams.error
      );
    }
    const parsedQuery = deletePresetEntryQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) {
      return sendValidationError(
        res,
        'Invalid grouped workout delete query.',
        parsedQuery.error
      );
    }
    const hasCondition =
      parsedQuery.data.expected_revision !== undefined ||
      parsedQuery.data.only_if_unfinished === true;
    const deleted = hasCondition
      ? await exercisePresetEntryRepository.deleteExercisePresetEntry(
          parsedParams.data.id,
          req.userId,
          {
            ...(parsedQuery.data.expected_revision !== undefined
              ? { expectedRevision: parsedQuery.data.expected_revision }
              : {}),
            ...(parsedQuery.data.only_if_unfinished === true
              ? { onlyIfUnfinished: true }
              : {}),
          }
        )
      : await exercisePresetEntryRepository.deleteExercisePresetEntry(
          parsedParams.data.id,
          req.userId
        );
    if (deleted === 'conflict') {
      return res.status(409).json({
        message:
          'This workout session was modified or finished by another device.',
      });
    }
    if (!deleted) {
      return res.status(404).json({
        message: 'Exercise preset entry not found or not authorized.',
      });
    }
    res.status(204).send();
  } catch (error) {
    log(
      'error',
      `Error deleting grouped workout session ${req.params.id}:`,
      error
    );
    next(error);
  }
});
export default router;
