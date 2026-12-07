import express from 'express';
import { z } from 'zod';
import {
  createGymMachineBodySchema,
  updateGymMachineBodySchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import {
  createGymMachine,
  deleteGymMachine,
  getGymMachineById,
  getGymMachines,
  updateGymMachine,
} from '../../models/gymMachineRepository.js';

const router = express.Router();

router.use(authenticate);
router.use(onBehalfOfMiddleware);
// Machines are exercise gear like shoes (#3990): diary delegates manage them.
router.use(checkPermissionMiddleware('diary'));

const machineIdSchema = z.string().uuid();

/** An id that is not a UUID can't name a machine: answer 404, not a database error. */
function parseMachineId(value: unknown): string | null {
  const parsed = machineIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * @swagger
 * /v2/gym-machines:
 *   get:
 *     summary: List gym machines
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Machines, ordered by label then name, each with the number of presets linking it
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/gym-machines
router.get('/', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const machines = await getGymMachines(req.userId, authenticatedUserId);
    res.json(machines);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/gym-machines/{id}:
 *   get:
 *     summary: Get one gym machine
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Machine id
 *     responses:
 *       200:
 *         description: The machine
 *       404:
 *         description: Machine not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/gym-machines/:id
router.get('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const machineId = parseMachineId(req.params.id);
    const machine = machineId
      ? await getGymMachineById(req.userId, machineId, authenticatedUserId)
      : null;
    if (!machine) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    res.json(machine);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/gym-machines:
 *   post:
 *     summary: Add a gym machine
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
 *               name: {type: string, minLength: 1, maxLength: 120}
 *               label: {type: string, nullable: true, maxLength: 30, description: 'Number or code on the machine, e.g. R04'}
 *               brand: {type: string, nullable: true, maxLength: 120}
 *               notes: {type: string, nullable: true, maxLength: 1000, description: 'Settings such as seat height'}
 *     responses:
 *       201:
 *         description: The created machine
 *       400:
 *         description: Invalid request body
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// POST /api/v2/gym-machines
router.post('/', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const parsed = createGymMachineBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const created = await createGymMachine(
      req.userId,
      parsed.data,
      authenticatedUserId
    );
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/gym-machines/{id}:
 *   put:
 *     summary: Update a gym machine (only the fields sent change)
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Machine id
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: {type: string, minLength: 1, maxLength: 120}
 *               label: {type: string, nullable: true, maxLength: 30}
 *               brand: {type: string, nullable: true, maxLength: 120}
 *               notes: {type: string, nullable: true, maxLength: 1000}
 *     responses:
 *       200:
 *         description: The updated machine
 *       400:
 *         description: Invalid request body
 *       404:
 *         description: Machine not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// PUT /api/v2/gym-machines/:id
router.put('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const parsed = updateGymMachineBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const machineId = parseMachineId(req.params.id);
    const updated = machineId
      ? await updateGymMachine(
          req.userId,
          machineId,
          parsed.data,
          authenticatedUserId
        )
      : null;
    if (!updated) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/gym-machines/{id}:
 *   delete:
 *     summary: Delete a gym machine
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Machine id
 *     responses:
 *       200:
 *         description: Deleted; linked preset exercises keep their data but lose the link
 *       404:
 *         description: Machine not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/gym-machines/:id
router.delete('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const machineId = parseMachineId(req.params.id);
    const deleted = machineId
      ? await deleteGymMachine(req.userId, machineId, authenticatedUserId)
      : false;
    if (!deleted) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    res.json({ success: true, message: 'Machine deleted successfully' });
  } catch (error) {
    next(error);
  }
});

export default router;
