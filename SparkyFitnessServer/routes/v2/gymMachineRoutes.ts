import express from 'express';
import { z } from 'zod';
import {
  createGymMachineBodySchema,
  updateGymMachineBodySchema,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { describeError } from '../../utils/errors.js';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import {
  createGymMachine,
  deleteGymMachine,
  getGymMachineById,
  getGymMachines,
  setGymMachineImage,
  updateGymMachine,
} from '../../models/gymMachineRepository.js';
import {
  cleanupStagedImages,
  finalizeUploadedImages,
  removeEntityImageDir,
  removeOrphanedImages,
  stagedFilesFrom,
  uploadSingleImage,
} from '../../middleware/imageUpload.js';

const router = express.Router();

router.use(authenticate);
router.use(onBehalfOfMiddleware);
// Machines are exercise gear like shoes (#3990): diary delegates manage them.
router.use(checkPermissionMiddleware('diary'));

const machineIdSchema = z.string().uuid();

/**
 * Removes photo files that are no longer used. Best effort: by the time this
 * runs the database already says what the machine's photo is, so a failure
 * here must neither turn a saved change into an error nor go on to delete a
 * photo that is in use.
 */
async function removeUnusedPhotos(
  previous: (string | null)[],
  kept: (string | null)[],
  machineId: string
): Promise<void> {
  try {
    await removeOrphanedImages(previous, kept, {
      domain: 'gym_machines',
      entityId: machineId,
    });
  } catch (error) {
    log(
      'warn',
      `Could not remove unused gym machine photo files: ${describeError(error)}`
    );
  }
}

/**
 * Removes freshly uploaded photo files after a save that failed with an error.
 * The error can come after the database already took the new photo (the
 * connection closing before the answer arrived), so a file the machine points
 * at is kept, and so are all of them when that can't be checked: a leftover
 * file does no harm, a machine pointing at a missing one shows a broken photo.
 */
async function discardUploadsAfterFailedSave(
  uploaded: string[],
  machineId: string,
  userId: string,
  actorId: string
): Promise<void> {
  let currentImage: string | null;
  try {
    const current = await getGymMachineById(userId, machineId, actorId);
    currentImage = current?.image_url ?? null;
  } catch (error) {
    log(
      'warn',
      `Could not check which gym machine photo is in use, keeping the upload: ${describeError(error)}`
    );
    return;
  }
  const unused = uploaded.filter((path) => path !== currentImage);
  if (unused.length > 0) {
    await removeUnusedPhotos(unused, [], machineId);
  }
}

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
 *               kind: {type: string, enum: [machine, fixed_weight], default: machine, description: 'fixed_weight for dumbbells, kettlebells or fixed barbells, which need a weight_stack. Cannot be changed later.'}
 *               name: {type: string, minLength: 1, maxLength: 120}
 *               label: {type: string, nullable: true, maxLength: 30, description: 'Number or code on the machine, e.g. R04'}
 *               brand: {type: string, nullable: true, maxLength: 120}
 *               notes: {type: string, nullable: true, maxLength: 1000, description: 'Settings such as seat height'}
 *               plate_loaded: {type: boolean, description: 'Loaded with plates; the plate calculator then uses this machine'}
 *               base_weight_kg: {type: number, nullable: true, minimum: 0, maximum: 1000, description: 'Starting resistance (sled or carriage) in kg'}
 *               weight_horns: {type: integer, minimum: 1, maximum: 8, description: 'Weight horns the plates are loaded on'}
 *               weight_stack:
 *                 type: object
 *                 nullable: true
 *                 description: 'Weight stack in the unit printed on the machine; null clears it. Suggestions for linked preset exercises snap to these weights.'
 *                 required: [unit, ranges, add_ons]
 *                 properties:
 *                   unit: {type: string, enum: [kg, lbs]}
 *                   ranges:
 *                     type: array
 *                     minItems: 1
 *                     maxItems: 6
 *                     description: 'Evenly spaced pin positions, e.g. from 4 every 4 up to 24'
 *                     items:
 *                       type: object
 *                       required: [from, step, to]
 *                       properties:
 *                         from: {type: number, minimum: 0.1}
 *                         step: {type: number, minimum: 0.1}
 *                         to: {type: number, minimum: 0.1}
 *                   add_ons:
 *                     type: array
 *                     maxItems: 3
 *                     description: 'Weights that can each be added once on top of any position'
 *                     items: {type: number, minimum: 0.1}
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
 *               plate_loaded: {type: boolean, description: 'Loaded with plates; the plate calculator then uses this machine'}
 *               base_weight_kg: {type: number, nullable: true, minimum: 0, maximum: 1000, description: 'Starting resistance (sled or carriage) in kg'}
 *               weight_horns: {type: integer, minimum: 1, maximum: 8, description: 'Weight horns the plates are loaded on'}
 *               weight_stack:
 *                 type: object
 *                 nullable: true
 *                 description: 'Weight stack in the unit printed on the machine; null clears it. Suggestions for linked preset exercises snap to these weights.'
 *                 required: [unit, ranges, add_ons]
 *                 properties:
 *                   unit: {type: string, enum: [kg, lbs]}
 *                   ranges:
 *                     type: array
 *                     minItems: 1
 *                     maxItems: 6
 *                     description: 'Evenly spaced pin positions, e.g. from 4 every 4 up to 24'
 *                     items:
 *                       type: object
 *                       required: [from, step, to]
 *                       properties:
 *                         from: {type: number, minimum: 0.1}
 *                         step: {type: number, minimum: 0.1}
 *                         to: {type: number, minimum: 0.1}
 *                   add_ons:
 *                     type: array
 *                     maxItems: 3
 *                     description: 'Weights that can each be added once on top of any position'
 *                     items: {type: number, minimum: 0.1}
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
    // The photo lives in the machine's own folder; drop it with the machine.
    if (machineId) await removeEntityImageDir('gym_machines', machineId);
    res.json({ success: true, message: 'Machine deleted successfully' });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/gym-machines/{id}/image:
 *   post:
 *     summary: Set a gym machine's photo (replaces the current one)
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
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [image]
 *             properties:
 *               image:
 *                 type: string
 *                 format: binary
 *                 description: JPEG, PNG, GIF or WebP, up to 10 MB
 *     responses:
 *       200:
 *         description: The updated machine
 *       400:
 *         description: No image supplied, or not a valid image
 *       404:
 *         description: Machine not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// POST /api/v2/gym-machines/:id/image
router.post('/:id/image', uploadSingleImage, async (req, res, next) => {
  const machineId = parseMachineId(req.params.id);
  const authenticatedUserId = req.authenticatedUserId || req.userId;
  let uploadedPaths: string[] = [];
  // Set once the new photo is saved on the machine. From then on its file
  // must stay, whatever else goes wrong.
  let photoSaved = false;
  try {
    if (!machineId) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    const existing = await getGymMachineById(
      req.userId,
      machineId,
      authenticatedUserId
    );
    if (!existing) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    if (stagedFilesFrom(req).length === 0) {
      return res.status(400).json({ error: 'An image file is required.' });
    }
    uploadedPaths = await finalizeUploadedImages(
      stagedFilesFrom(req),
      'gym_machines',
      machineId
    );
    const newImage = uploadedPaths[0] ?? null;
    const result = await setGymMachineImage(
      req.userId,
      machineId,
      newImage,
      authenticatedUserId
    );
    if (!result) {
      // The machine was deleted meanwhile; don't leave its new file behind.
      await removeEntityImageDir('gym_machines', machineId);
      return res.status(404).json({ error: 'Machine not found' });
    }
    photoSaved = true;
    // Replacing the photo must not leave the old file on disk.
    await removeUnusedPhotos([result.previousImageUrl], [newImage], machineId);
    res.json(result.machine);
  } catch (error) {
    // The files are already out of staging, so only this handler can remove
    // them, and only when the machine is known not to point at them.
    if (!photoSaved && machineId && uploadedPaths.length > 0) {
      await discardUploadsAfterFailedSave(
        uploadedPaths,
        machineId,
        req.userId,
        authenticatedUserId
      );
    }
    next(error);
  } finally {
    await cleanupStagedImages(req);
  }
});

/**
 * @swagger
 * /v2/gym-machines/{id}/image:
 *   delete:
 *     summary: Remove a gym machine's photo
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
 *         description: The updated machine
 *       404:
 *         description: Machine not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/gym-machines/:id/image
router.delete('/:id/image', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const machineId = parseMachineId(req.params.id);
    const result = machineId
      ? await setGymMachineImage(
          req.userId,
          machineId,
          null,
          authenticatedUserId
        )
      : null;
    if (!machineId || !result) {
      return res.status(404).json({ error: 'Machine not found' });
    }
    await removeUnusedPhotos([result.previousImageUrl], [], machineId);
    res.json(result.machine);
  } catch (error) {
    next(error);
  }
});

export default router;
