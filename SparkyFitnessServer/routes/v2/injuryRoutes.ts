import express from 'express';
import { z } from 'zod';
import {
  createInjuryBodySchema,
  createInjuryCheckinBodySchema,
  todayInZone,
  updateInjuryBodySchema,
} from '@workspace/shared';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import {
  InjuryDatesError,
  InjuryEntryNotFoundError,
  InjuryNotStartedError,
  InjuryRecoveredError,
  InjurySideError,
  addInjuryCheckin,
  createInjury,
  deleteInjury,
  deleteInjuryCheckin,
  getInjury,
  listInjuries,
  updateInjury,
} from '../../models/injuryRepository.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';

/**
 * Injuries and pain ratings. Owner-only: a delegated context is refused.
 */
const router = express.Router();

router.use(
  createRequireSelfActor({
    action: 'to read or change injuries',
    message: 'Forbidden: injuries are only available for your own account.',
  })
);

const idSchema = z.uuid();

function invalid(res: express.Response, details: unknown) {
  return res.status(400).json({ error: 'Invalid request body', details });
}

function injuryNotFound(res: express.Response) {
  return res
    .status(404)
    .json({ error: 'Injury not found.', code: 'INJURY_NOT_FOUND' });
}

router.param('id', (req, res, next, id) => {
  if (!idSchema.safeParse(id).success) return injuryNotFound(res);
  next();
});

/**
 * @swagger
 * /v2/injuries:
 *   get:
 *     summary: List injuries
 *     description: Open injuries first, each with its latest pain rating. Owner only.
 *     tags: [Wellness & Metrics]
 *     responses:
 *       200:
 *         description: "{ injuries }"
 *   post:
 *     summary: Record an injury
 *     tags: [Wellness & Metrics]
 *     responses:
 *       201:
 *         description: The injury.
 *       400:
 *         description: Invalid body.
 */
router.get('/', async (req, res, next) => {
  try {
    res.json({
      injuries: await listInjuries(req.userId, req.authenticatedUserId),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const parsed = createInjuryBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.format());
    res
      .status(201)
      .json(
        await createInjury(req.userId, parsed.data, req.authenticatedUserId)
      );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/injuries/{id}:
 *   get:
 *     summary: Get one injury
 *     description: With every pain rating and the last 12 weeks of running distance and lifting sets.
 *     tags: [Wellness & Metrics]
 *     responses:
 *       200:
 *         description: The injury with `checkins` and `weeks`.
 *       404:
 *         description: No such injury (code INJURY_NOT_FOUND).
 *   patch:
 *     summary: Change an injury, or mark it recovered
 *     description: Only fields sent change. `recovered_on` null reopens it.
 *     tags: [Wellness & Metrics]
 *     responses:
 *       200:
 *         description: The injury.
 *   delete:
 *     summary: Delete an injury and its ratings
 *     tags: [Wellness & Metrics]
 *     responses:
 *       204:
 *         description: Deleted.
 */
router.get('/:id', async (req, res, next) => {
  try {
    const today = todayInZone(await loadUserTimezone(req.userId));
    const injury = await getInjury(
      req.userId,
      req.params.id,
      today,
      req.authenticatedUserId
    );
    if (!injury) return injuryNotFound(res);
    res.json(injury);
  } catch (error) {
    next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const parsed = updateInjuryBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.format());
    const injury = await updateInjury(
      req.userId,
      req.params.id,
      parsed.data,
      req.authenticatedUserId
    );
    if (!injury) return injuryNotFound(res);
    res.json(injury);
  } catch (error) {
    if (error instanceof InjurySideError) {
      return res.status(400).json({
        error: 'This area needs a side, or takes none.',
        code: 'INJURY_SIDE',
      });
    }
    if (error instanceof InjuryDatesError) {
      return res.status(400).json({
        error: 'Recovery cannot be before the start date.',
        code: 'INJURY_DATES',
      });
    }
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await deleteInjury(
      req.userId,
      req.params.id,
      req.authenticatedUserId
    );
    if (!deleted) return injuryNotFound(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/injuries/{id}/checkins:
 *   post:
 *     summary: Rate the pain of an open injury, 0 to 10
 *     tags: [Wellness & Metrics]
 *     responses:
 *       201:
 *         description: The rating.
 *       404:
 *         description: No such injury, or diary entry (code ENTRY_NOT_FOUND).
 *       409:
 *         description: The injury is marked recovered (code INJURY_RECOVERED), or the day is before it started (code INJURY_NOT_STARTED).
 */
router.post('/:id/checkins', async (req, res, next) => {
  try {
    const parsed = createInjuryCheckinBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.format());
    const checkin = await addInjuryCheckin(
      req.userId,
      req.params.id,
      parsed.data,
      req.authenticatedUserId
    );
    if (!checkin) return injuryNotFound(res);
    res.status(201).json(checkin);
  } catch (error) {
    if (error instanceof InjuryRecoveredError) {
      return res.status(409).json({
        error: 'This injury is marked recovered.',
        code: 'INJURY_RECOVERED',
      });
    }
    if (error instanceof InjuryNotStartedError) {
      return res.status(409).json({
        error: 'This injury had not started on that day.',
        code: 'INJURY_NOT_STARTED',
      });
    }
    if (error instanceof InjuryEntryNotFoundError) {
      return res
        .status(404)
        .json({ error: 'Diary entry not found.', code: 'ENTRY_NOT_FOUND' });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/injuries/{id}/checkins/{checkinId}:
 *   delete:
 *     summary: Delete one pain rating
 *     tags: [Wellness & Metrics]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: checkinId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       204:
 *         description: Deleted.
 *       404:
 *         description: No such injury or rating.
 */
router.delete('/:id/checkins/:checkinId', async (req, res, next) => {
  try {
    const deleted =
      idSchema.safeParse(req.params.checkinId).success &&
      (await deleteInjuryCheckin(
        req.userId,
        req.params.id,
        req.params.checkinId,
        req.authenticatedUserId
      ));
    if (!deleted) {
      return res
        .status(404)
        .json({ error: 'Rating not found.', code: 'CHECKIN_NOT_FOUND' });
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
