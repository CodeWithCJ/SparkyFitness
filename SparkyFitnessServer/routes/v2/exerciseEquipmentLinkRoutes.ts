import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import {
  exerciseEquipmentLinkParamsSchema,
  setExerciseEquipmentLinkBodySchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import {
  deleteExerciseEquipmentLink,
  getExerciseEquipmentLinks,
  setExerciseEquipmentLink,
} from '../../models/exerciseEquipmentLinkRepository.js';
import { getClientIp } from '../../utils/clientIp.js';

const router = express.Router();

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
// Links point at the owner's private bars, so like the plate inventory they
// are the owner's alone.
router.use(
  createRequireSelfActor({
    action: 'an exercise equipment link request',
    message:
      'Forbidden: plates and bars are only available for your own account.',
  })
);

/**
 * @swagger
 * /v2/exercise-equipment-links:
 *   get:
 *     summary: The bar or plate-loaded machine a person uses for each exercise
 *     description: >
 *       One link per exercise, for the plate calculator. Exactly one of
 *       `bar_id` (a plate inventory bar id) and `gym_machine_id` is set.
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "`{ links: [{ exercise_id, bar_id, gym_machine_id }] }`"
 *       403:
 *         description: Only the owner can read their links
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/exercise-equipment-links
router.get('/', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const links = await getExerciseEquipmentLinks(
      req.userId,
      authenticatedUserId
    );
    res.json({ links });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/exercise-equipment-links/{exerciseId}:
 *   put:
 *     summary: Link an exercise to one of the person's bars or plate-loaded machines
 *     description: >
 *       Replaces any earlier link. Any exercise the person can see may be
 *       linked. Linking a standard bar (`preset-<kind>`) before a plate
 *       inventory is saved saves the standard inventory first.
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: exerciseId
 *         required: true
 *         schema: {type: string, format: uuid}
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             oneOf:
 *               - type: object
 *                 required: [bar_id]
 *                 properties:
 *                   bar_id: {type: string, maxLength: 64}
 *               - type: object
 *                 required: [gym_machine_id]
 *                 properties:
 *                   gym_machine_id: {type: string, format: uuid}
 *     responses:
 *       200:
 *         description: The saved link
 *       400:
 *         description: Invalid body, an unknown bar, or a machine that is not the person's or not plate loaded
 *       403:
 *         description: Only the owner can link their exercises
 *       404:
 *         description: Exercise not found
 *       500:
 *         description: Internal server error
 */
// PUT /api/v2/exercise-equipment-links/:exerciseId
router.put('/:exerciseId', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const params = exerciseEquipmentLinkParamsSchema.safeParse(req.params);
    if (!params.success) {
      return res.status(404).json({ error: 'Exercise not found' });
    }
    const body = setExerciseEquipmentLinkBodySchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: body.error.format(),
      });
    }
    const link = await setExerciseEquipmentLink(
      req.userId,
      params.data.exerciseId,
      body.data,
      authenticatedUserId
    );
    if (!link) {
      return res.status(404).json({ error: 'Exercise not found' });
    }
    res.json(link);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/exercise-equipment-links/{exerciseId}:
 *   delete:
 *     summary: Remove an exercise's bar or machine link
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: exerciseId
 *         required: true
 *         schema: {type: string, format: uuid}
 *     responses:
 *       200:
 *         description: Removed
 *       403:
 *         description: Only the owner can change their links
 *       404:
 *         description: The exercise had no link
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/exercise-equipment-links/:exerciseId
router.delete('/:exerciseId', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const params = exerciseEquipmentLinkParamsSchema.safeParse(req.params);
    if (!params.success) {
      return res.status(404).json({ error: 'Link not found' });
    }
    const deleted = await deleteExerciseEquipmentLink(
      req.userId,
      params.data.exerciseId,
      authenticatedUserId
    );
    if (!deleted) {
      return res.status(404).json({ error: 'Link not found' });
    }
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
