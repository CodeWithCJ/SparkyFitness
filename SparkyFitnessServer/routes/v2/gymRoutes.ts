import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { createGymBodySchema, updateGymBodySchema } from '@workspace/shared';
import { getClientIp } from '../../utils/clientIp.js';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import {
  createGym,
  deleteGym,
  getGyms,
  GymLimitError,
  updateGym,
} from '../../models/gymRepository.js';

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
// Gyms hold the machines, so they follow the machines' permission.
router.use(checkPermissionMiddleware('diary'));

/** An id that is not a UUID can't name a gym: answer 404, not a database error. */
function parseGymId(value: unknown): string | null {
  const parsed = z.string().uuid().safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * @swagger
 * /v2/gyms:
 *   get:
 *     summary: List saved gyms
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The gyms in the person's order
 *       403:
 *         description: Missing diary permission
 *   post:
 *     summary: Add a gym (the first one becomes the default)
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: {type: string, minLength: 1, maxLength: 80}
 *               equipment: {type: array, items: {type: string}, description: 'Canonical equipment names; bodyweight is always available'}
 *               features: {type: array, items: {type: string, enum: [bench, rack, pull_up_bar]}}
 *               max_dumbbell_kg: {type: number, nullable: true}
 *               is_default: {type: boolean}
 *     responses:
 *       201:
 *         description: The created gym
 *       400:
 *         description: Invalid request body, or too many gyms
 *       403:
 *         description: Missing diary permission
 */
router.get('/', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    res.json(await getGyms(req.userId, authenticatedUserId));
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const parsed = createGymBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    res
      .status(201)
      .json(await createGym(req.userId, parsed.data, authenticatedUserId));
  } catch (error) {
    if (error instanceof GymLimitError) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/gyms/{id}:
 *   put:
 *     summary: Update a gym (only the fields sent change)
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - {in: path, name: id, required: true, schema: {type: string, format: uuid}}
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: {type: string}
 *               equipment: {type: array, items: {type: string}}
 *               features: {type: array, items: {type: string}}
 *               max_dumbbell_kg: {type: number, nullable: true}
 *               is_default: {type: boolean, enum: [true]}
 *     responses:
 *       200:
 *         description: The updated gym
 *       404:
 *         description: Gym not found
 *   delete:
 *     summary: Delete a gym; its machines and past workouts stay
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - {in: path, name: id, required: true, schema: {type: string, format: uuid}}
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: Gym not found
 */
router.put('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const parsed = updateGymBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const gymId = parseGymId(req.params.id);
    const gym = gymId
      ? await updateGym(req.userId, gymId, parsed.data, authenticatedUserId)
      : null;
    if (!gym) return res.status(404).json({ error: 'Gym not found' });
    res.json(gym);
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const gymId = parseGymId(req.params.id);
    const deleted = gymId
      ? await deleteGym(req.userId, gymId, authenticatedUserId)
      : false;
    if (!deleted) return res.status(404).json({ error: 'Gym not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
