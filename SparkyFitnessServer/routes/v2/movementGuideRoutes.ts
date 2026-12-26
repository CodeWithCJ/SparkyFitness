import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../../utils/clientIp.js';
import { z } from 'zod';
import { saveMovementGuideBodySchema } from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import {
  deleteMovementGuide,
  listMovementGuides,
  saveMovementGuide,
} from '../../models/movementGuideRepository.js';

const router = express.Router();
const uuid = z.uuid();

router.use(
  rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
  })
);
router.use(authenticate);
router.use(onBehalfOfMiddleware);
// Movement guides describe the owner's body, so no one else reads them.
router.use(
  createRequireSelfActor({
    action: 'a movement guide request',
    message:
      'Forbidden: movement guides are only available for your own account.',
  })
);

/**
 * @swagger
 * /v2/exercise-movement-guides:
 *   get:
 *     summary: List your rep counting movement guides
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: exercise_id
 *         schema: {type: string, format: uuid}
 *     responses:
 *       200:
 *         description: The saved guides
 *       400:
 *         description: Invalid exercise_id
 *       403:
 *         description: Not the owner
 */
router.get('/', async (req, res, next) => {
  try {
    const exerciseId = req.query.exercise_id;
    const parsed = uuid.optional().safeParse(exerciseId);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid exercise_id' });
    }
    const guides = await listMovementGuides(
      req.userId,
      parsed.data,
      req.authenticatedUserId || req.userId
    );
    res.json({ guides });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/exercise-movement-guides:
 *   put:
 *     summary: Save a movement guide (creates or replaces one)
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [exercise_id, source, view, guide]
 *             properties:
 *               exercise_id: {type: string, format: uuid}
 *               source: {type: string, enum: [camera, watch]}
 *               view: {type: string, enum: [front, side, diagonal, wrist]}
 *               guide: {type: object, description: A camera or watch guide}
 *     responses:
 *       200:
 *         description: The saved guide
 *       400:
 *         description: Invalid request body
 *       403:
 *         description: Not the owner
 *       404:
 *         description: Exercise not found
 */
router.put('/', async (req, res, next) => {
  try {
    const parsed = saveMovementGuideBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const saved = await saveMovementGuide(
      req.userId,
      parsed.data,
      req.authenticatedUserId || req.userId
    );
    if (!saved) {
      return res.status(404).json({ error: 'Exercise not found' });
    }
    res.json(saved);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/exercise-movement-guides/{id}:
 *   delete:
 *     summary: Remove a movement guide
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: {type: string, format: uuid}
 *     responses:
 *       204:
 *         description: Removed
 *       403:
 *         description: Not the owner
 *       404:
 *         description: No such guide
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = uuid.safeParse(req.params.id);
    const removed =
      id.success &&
      (await deleteMovementGuide(
        req.userId,
        id.data,
        req.authenticatedUserId || req.userId
      ));
    if (!removed) {
      return res.status(404).json({ error: 'Movement guide not found' });
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
