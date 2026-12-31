import express from 'express';
import { z } from 'zod';
import {
  createRaceBodySchema,
  runDayStringSchema,
  updateRaceBodySchema,
} from '@workspace/shared';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import {
  deleteRace,
  getRunsOn,
  markResultPrompted,
} from '../../models/raceRepository.js';
import {
  createRace,
  getRaceLog,
  InvalidRaceError,
  RaceNotFoundError,
  updateRace,
} from '../../services/raceService.js';

/**
 * A person's race log. Owner-only, like the running goals: a delegated context
 * is refused.
 */
const router = express.Router();

router.use(requireSelfActor);

const idSchema = z.uuid();

const invalid = (res: express.Response, error: z.ZodError) =>
  res
    .status(400)
    .json({ error: 'Invalid request', details: z.treeifyError(error) });

const sendError = (
  error: unknown,
  res: express.Response,
  next: express.NextFunction
) => {
  if (error instanceof InvalidRaceError) {
    return res.status(400).json({ error: error.message });
  }
  if (error instanceof RaceNotFoundError) {
    return res.status(404).json({ error: error.message });
  }
  next(error);
};

/**
 * @swagger
 * /v2/races:
 *   get:
 *     summary: List your races
 *     description: Every race, newest day first, with the linked run and, after a race day, a one-time prompt to add the result.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: The race log.
 *   post:
 *     summary: Add a race
 *     tags: [Exercise]
 *     responses:
 *       201:
 *         description: The new race.
 *       400:
 *         description: Invalid race.
 */
router.get('/', async (req, res, next) => {
  try {
    res.json(await getRaceLog(req.userId, req.authenticatedUserId));
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const body = createRaceBodySchema.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    res
      .status(201)
      .json(await createRace(req.userId, body.data, req.authenticatedUserId));
  } catch (error) {
    sendError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/races/runs:
 *   get:
 *     summary: Runs logged on a day, to link to a race
 *     tags: [Exercise]
 *     parameters:
 *       - { in: query, name: date, required: true, schema: { type: string, format: date } }
 *     responses:
 *       200:
 *         description: The runs, longest first.
 */
router.get('/runs', async (req, res, next) => {
  try {
    const day = runDayStringSchema.safeParse(req.query.date);
    if (!day.success) return invalid(res, day.error);
    res.json({
      runs: await getRunsOn(req.userId, day.data, req.authenticatedUserId),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/races/{id}:
 *   patch:
 *     summary: Change a race
 *     description: Only fields present are changed; null clears one.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: The race.
 *       404:
 *         description: No such race.
 *   delete:
 *     summary: Delete a race
 *     description: The linked run stays in the diary.
 *     tags: [Exercise]
 *     responses:
 *       204:
 *         description: Deleted.
 */
router.patch('/:id', async (req, res, next) => {
  try {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return invalid(res, id.error);
    const body = updateRaceBodySchema.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    res.json(
      await updateRace(req.userId, id.data, body.data, req.authenticatedUserId)
    );
  } catch (error) {
    sendError(error, res, next);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return invalid(res, id.error);
    const found = await deleteRace(
      req.userId,
      id.data,
      req.authenticatedUserId
    );
    if (!found) return res.status(404).json({ error: 'Race not found.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/races/{id}/dismiss-prompt:
 *   post:
 *     summary: Do not ask for this race's result again
 *     tags: [Exercise]
 *     responses:
 *       204:
 *         description: Saved.
 */
router.post('/:id/dismiss-prompt', async (req, res, next) => {
  try {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return invalid(res, id.error);
    const found = await markResultPrompted(
      req.userId,
      id.data,
      req.authenticatedUserId
    );
    if (!found) return res.status(404).json({ error: 'Race not found.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
