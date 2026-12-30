import express from 'express';
import {
  importWorkoutSplitRequestSchema,
  runnerScheduleResponseSchema,
} from '@workspace/shared';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import { ValidationError } from '../../utils/errors.js';
import { loadRunnerSchedule } from '../../services/runnerStrengthService.js';
import {
  importWorkoutSplit,
  UnknownWorkoutSplitError,
  WorkoutSplitExercisesUnavailableError,
} from '../../services/workoutSplitService.js';

/**
 * Built-in strength splits. The catalog itself is `WORKOUT_SPLITS` in
 * `@workspace/shared`, so clients list it without a request; these routes make
 * the person's own copy of one and say where a runner's program would go. Owner-only: it adds to the person's own
 * exercise library, presets and plans, so a delegated context is refused.
 */
const router = express.Router();

router.use(requireSelfActor);

/**
 * @swagger
 * /v2/workout-splits/runner-schedule:
 *   get:
 *     summary: Where a runner's strength program would go
 *     description: >
 *       The suggested weekdays beside the person's run program and the dated
 *       phases (lighter first weeks, the full program, easing off before a
 *       race) of a program added today. Nothing is saved.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: The suggested days and phases.
 */
router.get('/runner-schedule', async (req, res, next) => {
  try {
    // The schema leaves out what only the server uses.
    res.json(
      runnerScheduleResponseSchema.parse(await loadRunnerSchedule(req.userId))
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/workout-splits/{splitId}/import:
 *   post:
 *     summary: Import a built-in workout split
 *     description: >
 *       Adds the split's exercises to the person's library from
 *       free-exercise-db, creates one preset per session and a sequential
 *       workout plan that runs them in order. Nothing is created when the
 *       exercise database cannot supply every exercise. A runner's program is
 *       added as one dated plan per phase, each with its own presets.
 *     tags: [Exercise]
 *     parameters:
 *       - in: path
 *         name: splitId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [planName, sessionNames]
 *             properties:
 *               planName:
 *                 type: string
 *               sessionNames:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *               activate:
 *                 type: boolean
 *               runner:
 *                 type: object
 *                 description: Only for a runner's program.
 *                 properties:
 *                   newToLifting:
 *                     type: boolean
 *     responses:
 *       201:
 *         description: The new plan, the preset made for each session and how many exercises were added to the library.
 *       400:
 *         description: Invalid body, or a session has no name.
 *       404:
 *         description: Unknown split.
 *       502:
 *         description: The exercise database could not supply some exercises (`missingExerciseIds`); nothing was created.
 */
router.post('/:splitId/import', async (req, res, next) => {
  try {
    const parsed = importWorkoutSplitRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid workout split import.',
        details: parsed.error.flatten(),
      });
    }
    const result = await importWorkoutSplit(
      req.userId,
      req.params.splitId,
      parsed.data
    );
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof UnknownWorkoutSplitError) {
      return res.status(404).json({ error: error.message });
    }
    if (error instanceof ValidationError) {
      return res.status(400).json({ error: error.message });
    }
    if (error instanceof WorkoutSplitExercisesUnavailableError) {
      return res.status(502).json({
        error:
          'Some exercises could not be added from the exercise database. Try again when it is reachable.',
        missingExerciseIds: error.missingExerciseIds,
      });
    }
    next(error);
  }
});

export default router;
