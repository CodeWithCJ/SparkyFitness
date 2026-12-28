import express from 'express';
import { addRunnerRoutineRequestSchema } from '@workspace/shared';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import {
  addRunnerRoutine,
  listRunnerRoutines,
  UnknownRunnerRoutineError,
} from '../../services/runnerRoutineService.js';
import { WorkoutProgramExercisesUnavailableError } from '../../services/workoutProgramService.js';

/**
 * Built-in runner routines. The catalog is `RUNNER_ROUTINES` in
 * `@workspace/shared`. Owner-only, like the workout splits: adding one writes
 * to the person's own exercise library and presets.
 */
const router = express.Router();

router.use(requireSelfActor);

/**
 * @swagger
 * /v2/runner-routines:
 *   get:
 *     summary: Which runner routines the person has added
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: Every routine id, with the person's preset for it or null.
 */
router.get('/', async (req, res, next) => {
  try {
    res.status(200).json(await listRunnerRoutines(req.userId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/runner-routines/{routineId}:
 *   post:
 *     summary: Add a runner routine as a workout preset
 *     tags: [Exercise]
 *     parameters:
 *       - in: path
 *         name: routineId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name:
 *                 type: string
 *               description:
 *                 type: string
 *               exerciseNotes:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *     responses:
 *       200:
 *         description: The person already had it; nothing was made.
 *       201:
 *         description: The new preset.
 *       400:
 *         description: Invalid body.
 *       404:
 *         description: Unknown routine.
 *       502:
 *         description: The exercise database could not supply some exercises (`missingExerciseIds`); nothing was created.
 */
router.post('/:routineId', async (req, res, next) => {
  try {
    const parsed = addRunnerRoutineRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid runner routine.',
        details: parsed.error.flatten(),
      });
    }
    const result = await addRunnerRoutine(
      req.userId,
      req.params.routineId,
      parsed.data
    );
    res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    if (error instanceof UnknownRunnerRoutineError) {
      return res.status(404).json({ error: error.message });
    }
    if (error instanceof WorkoutProgramExercisesUnavailableError) {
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
