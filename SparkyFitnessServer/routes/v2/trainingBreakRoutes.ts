import express, { type Response } from 'express';
import { z } from 'zod';
import {
  createTrainingBreakBodySchema,
  TRAINING_BREAK_ERROR_CODES,
  trainingBreakCheckInBodySchema,
  trainingBreakReturnBodySchema,
  updateTrainingBreakBodySchema,
  type TrainingBreaksResponse,
} from '@workspace/shared';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import { TrainingBreakOverlapError } from '../../models/trainingBreakRepository.js';
import {
  deleteTrainingBreak,
  endTrainingBreak,
  getTrainingBreaks,
  returnToTraining,
  startTrainingBreak,
  stillOffTraining,
  TrainingBreakDatesError,
  updateTrainingBreak,
} from '../../services/trainingBreakService.js';

/**
 * Time off from training. Owner-only, because the reason can be health data: a
 * delegated context is refused, and report viewers get only the dates, from
 * the training calendar and the consistency report.
 */
const router = express.Router();

router.use(requireSelfActor);

router.param('id', (_req, res, next, id) => {
  if (z.uuid().safeParse(id).success) next();
  else notFound(res);
});

const notFound = (res: Response) =>
  res.status(404).json({ error: 'Time off not found' });

const badBody = (res: Response, error: z.ZodError) =>
  res
    .status(400)
    .json({ error: 'Invalid request body', details: z.treeifyError(error) });

const send = (res: Response, body: TrainingBreaksResponse | null) =>
  body ? res.json(body) : notFound(res);

/** Answers a refused change; false when the error is not one of those. */
function refused(res: Response, error: unknown): boolean {
  if (error instanceof TrainingBreakOverlapError) {
    res.status(409).json({
      error: 'You already have time off on some of these days.',
      code: TRAINING_BREAK_ERROR_CODES.overlap,
    });
    return true;
  }
  if (error instanceof TrainingBreakDatesError) {
    res
      .status(400)
      .json({ error: error.message, code: TRAINING_BREAK_ERROR_CODES.dates });
    return true;
  }
  return false;
}

/**
 * @swagger
 * /v2/training-breaks:
 *   get:
 *     summary: Get time off from training
 *     description: The person's time off of the last year and what it means today (off, coming back, or nothing).
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: Today, the time off and its status.
 *   post:
 *     summary: Take time off from training
 *     description: Holds the run program and the streaks on these days. A missing end means the person is not sure yet.
 *     tags: [Exercise]
 *     responses:
 *       201:
 *         description: The time off and its status.
 *       400:
 *         description: Invalid body or dates.
 *       409:
 *         description: The days overlap other time off.
 */
router.get('/', async (req, res, next) => {
  try {
    res.json(await getTrainingBreaks(req.userId));
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const parsed = createTrainingBreakBodySchema.safeParse(req.body);
    if (!parsed.success) return badBody(res, parsed.error);
    res.status(201).json(await startTrainingBreak(req.userId, parsed.data));
  } catch (error) {
    if (!refused(res, error)) next(error);
  }
});

/**
 * @swagger
 * /v2/training-breaks/{id}:
 *   put:
 *     summary: Change time off
 *     description: Only the fields sent change. New dates or a new reason ask about the way back again.
 *     tags: [Exercise]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: The time off and its status.
 *       400:
 *         description: Invalid body or dates.
 *       404:
 *         description: No such time off.
 *       409:
 *         description: The days overlap other time off.
 *   delete:
 *     summary: Delete time off
 *     tags: [Exercise]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: The remaining time off and its status.
 *       404:
 *         description: No such time off.
 */
router.put('/:id', async (req, res, next) => {
  try {
    const parsed = updateTrainingBreakBodySchema.safeParse(req.body);
    if (!parsed.success) return badBody(res, parsed.error);
    send(
      res,
      await updateTrainingBreak(req.userId, req.params.id, parsed.data)
    );
  } catch (error) {
    if (!refused(res, error)) next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    send(res, await deleteTrainingBreak(req.userId, req.params.id));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/training-breaks/{id}/check-in:
 *   post:
 *     summary: Say whether time off goes on
 *     description: still_off true keeps resting and is asked again in three days; false ends it yesterday, which after being sick means feeling better.
 *     tags: [Exercise]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: The time off and its status.
 *       404:
 *         description: No such time off.
 * /v2/training-breaks/{id}/return:
 *   post:
 *     summary: Choose how to come back
 *     description: ease makes the next runs and lifting sessions lighter as the status plan says; skip carries on as planned. Choosing again changes nothing.
 *     tags: [Exercise]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: The time off and its status.
 *       404:
 *         description: No such time off, or nothing to choose.
 */
router.post('/:id/check-in', async (req, res, next) => {
  try {
    const parsed = trainingBreakCheckInBodySchema.safeParse(req.body);
    if (!parsed.success) return badBody(res, parsed.error);
    const answer = parsed.data.still_off ? stillOffTraining : endTrainingBreak;
    send(res, await answer(req.userId, req.params.id));
  } catch (error) {
    if (!refused(res, error)) next(error);
  }
});

router.post('/:id/return', async (req, res, next) => {
  try {
    const parsed = trainingBreakReturnBodySchema.safeParse(req.body);
    if (!parsed.success) return badBody(res, parsed.error);
    send(
      res,
      await returnToTraining(req.userId, req.params.id, parsed.data.choice)
    );
  } catch (error) {
    next(error);
  }
});

export default router;
