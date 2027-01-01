import express, { RequestHandler } from 'express';
import {
  exerciseHistoryQuerySchema,
  exerciseHistoryResponseSchema,
  exerciseSessionResponseSchema,
  trimActivityRequestSchema,
} from '@workspace/shared';
import {
  ActivityEditError,
  getTrimState,
  trimEntry,
  undoTrim,
} from '../../services/activityEditService.js';
import { demoGuard } from '../../middleware/demoGuardMiddleware.js';
import {
  getExerciseEntryHistory,
  getExerciseEntriesByDateV2,
} from '../../services/exerciseEntryHistoryService.js';
import { z } from 'zod';

import { log } from '../../config/logging.js';
import { annotateUserExerciseSessions } from '../../services/exerciseCalorieSplitService.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { canAccessUserData } from '../../utils/permissionUtils.js';

const router = express.Router();

router.use(checkPermissionMiddleware('diary'));

/**
 * @swagger
 * /v2/exercise-entries/history:
 *   get:
 *     summary: Get paginated exercise entry history
 *     tags: [Fitness & Workouts]
 *     description: Returns paginated exercise sessions (preset groups and standalone entries) sorted by date descending.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *         description: Page number (1-based)
 *       - in: query
 *         name: pageSize
 *         schema:
 *           type: integer
 *           default: 20
 *         description: Number of sessions per page (max 100)
 *       - in: query
 *         name: userId
 *         schema:
 *           type: string
 *         description: Optional user ID for family access
 *       - in: query
 *         name: exerciseId
 *         schema:
 *           type: string
 *         description: Only return sessions containing this exercise
 *     responses:
 *       200:
 *         description: Paginated exercise history
 *       403:
 *         description: User does not have permission to access this resource
 *       500:
 *         description: Internal server error
 */
const historyHandler: RequestHandler = async (req, res, next) => {
  try {
    const parsedQuery = exerciseHistoryQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({
        error: 'Invalid query parameters',
        details: parsedQuery.error.flatten().fieldErrors,
      });
      return;
    }

    const {
      page,
      pageSize,
      userId: queryUserId,
      exerciseId,
    } = parsedQuery.data;

    // Family access permission check

    const targetUserId = queryUserId || req.userId;

    const actorUserId = req.originalUserId || req.userId;

    if (queryUserId && queryUserId !== actorUserId) {
      const hasPermission = await canAccessUserData(
        queryUserId,
        'diary',
        actorUserId
      );
      if (!hasPermission) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    const result = await getExerciseEntryHistory(
      targetUserId,
      page,
      pageSize,
      exerciseId ?? null
    );
    const response = exerciseHistoryResponseSchema.parse(result);
    res.status(200).json(response);
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'ZodError') {
      log('error', 'v2 exercise history response validation failed:', error);
      next(
        Object.assign(new Error('Internal response validation failed'), {
          status: 500,
        })
      );
      return;
    }
    next(error);
  }
};

router.get('/history', historyHandler);

/**
 * @swagger
 * /v2/exercise-entries/by-date:
 *   get:
 *     summary: Get exercise sessions for a specific date
 *     tags: [Fitness & Workouts]
 *     description: Returns exercise sessions (preset groups and standalone entries) for a given date with properly parsed exercise snapshots.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: selectedDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: The date to retrieve exercise entries for (YYYY-MM-DD)
 *       - in: query
 *         name: userId
 *         schema:
 *           type: string
 *         description: Optional user ID for family access
 *     responses:
 *       200:
 *         description: Exercise sessions for the specified date
 *       400:
 *         description: Missing or invalid selectedDate parameter
 *       403:
 *         description: User does not have permission to access this resource
 *       500:
 *         description: Internal server error
 */
const byDateHandler: RequestHandler = async (req, res, next) => {
  try {
    const { selectedDate, userId: queryUserId } = req.query;

    if (!selectedDate || typeof selectedDate !== 'string') {
      res.status(400).json({ error: 'Selected date is required.' });
      return;
    }

    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(selectedDate)) {
      res
        .status(400)
        .json({ error: 'Selected date must be in YYYY-MM-DD format.' });
      return;
    }

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (queryUserId !== null && queryUserId !== undefined) {
      if (typeof queryUserId !== 'string' || !uuidRegex.test(queryUserId)) {
        res.status(400).json({ error: 'userId must be a valid UUID.' });
        return;
      }
    }

    const targetUserId = (queryUserId as string) || req.userId;

    const actorUserId = req.originalUserId || req.userId;

    if (queryUserId && queryUserId !== actorUserId) {
      const hasPermission = await canAccessUserData(
        queryUserId,
        'diary',
        actorUserId
      );
      if (!hasPermission) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    const sessions = await getExerciseEntriesByDateV2(
      targetUserId,
      selectedDate
    );
    const annotatedSessions = await annotateUserExerciseSessions(
      targetUserId,
      sessions,
      selectedDate
    );
    const response = z
      .array(exerciseSessionResponseSchema)
      .parse(annotatedSessions);
    res.status(200).json(response);
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'ZodError') {
      log('error', 'v2 exercise by-date response validation failed:', error);
      next(
        Object.assign(new Error('Internal response validation failed'), {
          status: 500,
        })
      );
      return;
    }
    next(error);
  }
};

const entryIdSchema = z.string().uuid();

function trimRoute(
  run: (
    userId: string,
    actingUserId: string,
    entryId: string,
    body: unknown
  ) => Promise<unknown>
): RequestHandler {
  return async (req, res, next) => {
    const id = entryIdSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'Exercise entry ID must be a UUID.' });
      return;
    }
    try {
      const result = await run(
        req.userId,
        req.originalUserId || req.userId,
        id.data,
        req.body
      );
      if (result === undefined) res.status(204).send();
      else res.status(200).json(result);
    } catch (error) {
      if (error instanceof ActivityEditError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  };
}

/**
 * @swagger
 * /v2/exercise-entries/{id}/trim:
 *   get:
 *     summary: What a recorded activity can be trimmed to
 *     tags: [Fitness & Workouts]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: The whole recording, the current cut and a suggestion. }
 *       404: { description: Exercise entry not found. }
 *   post:
 *     summary: Trim the start or end off a recorded activity
 *     tags: [Fitness & Workouts]
 *     description: Totals, laps and heart rate zones follow. Can be undone at any time.
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [keep_from, keep_to]
 *             properties:
 *               keep_from: { type: string, format: date-time }
 *               keep_to: { type: string, format: date-time }
 *     responses:
 *       204: { description: Trimmed. }
 *       400: { description: Nothing to trim, or too little would be left. }
 *   delete:
 *     summary: Undo a trim
 *     tags: [Fitness & Workouts]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       204: { description: The recording is as it was. }
 */
router.get('/:id/trim', trimRoute(getTrimState));
router.post(
  '/:id/trim',
  demoGuard,
  trimRoute((userId, actingUserId, id, body) =>
    trimEntry(userId, actingUserId, id, trimActivityRequestSchema.parse(body))
  )
);
router.delete('/:id/trim', demoGuard, trimRoute(undoTrim));

router.get('/by-date', byDateHandler);

module.exports = router;
