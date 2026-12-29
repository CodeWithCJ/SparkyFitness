import express from 'express';
import {
  assignShoeBodySchema,
  createShoeBodySchema,
  GARMIN_PROVIDER_TYPE,
  isGarminProviderType,
  shoeStatusSchema,
  updateShoeBodySchema,
} from '@workspace/shared';
import externalProviderRepository from '../../models/externalProviderRepository.js';
import { listGarminGear } from '../../services/garminGearService.js';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import {
  assignShoeToExerciseEntry,
  createShoe,
  deleteShoe,
  getShoeById,
  getShoes,
  updateShoe,
} from '../../models/shoeRepository.js';

const router = express.Router();

const PG_UNIQUE_VIOLATION = '23505';
const GEAR_TAKEN_ERROR = 'That Garmin gear is already linked to another pair';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === PG_UNIQUE_VIOLATION
  );
}

router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('diary'));

/**
 * @swagger
 * /v2/shoes:
 *   get:
 *     summary: List running shoes
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [active, retired]
 *         description: Only return shoes with this status
 *     responses:
 *       200:
 *         description: Shoes with mileage derived from linked diary entries
 *       400:
 *         description: status is not active or retired
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/shoes?status=active|retired
router.get('/', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    let status;
    if (req.query.status !== undefined) {
      const parsed = shoeStatusSchema.safeParse(req.query.status);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: 'status must be active or retired' });
      }
      status = parsed.data;
    }
    const shoes = await getShoes(req.userId, authenticatedUserId, status);
    res.json(shoes);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/shoes/assignments/{exerciseEntryId}:
 *   put:
 *     summary: Link a diary entry to a shoe, or clear the link
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: exerciseEntryId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [shoe_id]
 *             properties:
 *               shoe_id:
 *                 type: string
 *                 format: uuid
 *                 nullable: true
 *                 description: Shoe to link, or null to clear
 *     responses:
 *       200:
 *         description: The updated assignment
 *       400:
 *         description: Invalid request body
 *       404:
 *         description: Exercise entry or shoe not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// PUT /api/v2/shoes/assignments/:exerciseEntryId  { shoe_id: string | null }
// Registered before /:id so "assignments" is never read as a shoe id.
router.put('/assignments/:exerciseEntryId', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const parsed = assignShoeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const assigned = await assignShoeToExerciseEntry(
      req.userId,
      req.params.exerciseEntryId,
      parsed.data.shoe_id,
      authenticatedUserId
    );
    if (!assigned) {
      return res
        .status(404)
        .json({ error: 'Exercise entry or shoe not found' });
    }
    res.json(assigned);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/shoes/garmin-gear:
 *   get:
 *     summary: List the gear on the linked Garmin account
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Garmin gear (id, name, type, retired) to link a shoe to
 *       400:
 *         description: Garmin is not linked
 *       403:
 *         description: Only the account owner can read their Garmin gear
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/shoes/garmin-gear
// Registered before /:id so "garmin-gear" is never read as a shoe id.
router.get('/garmin-gear', requireSelfActor, async (req, res, next) => {
  try {
    // Only the caller's own Garmin link counts: the by-name lookup can return a
    // public provider another account owns, ahead of the caller's own.
    const ownProviders =
      await externalProviderRepository.getExternalDataProvidersByUserId(
        req.userId,
        req.userId
      );
    const garminProviders = ownProviders.filter(
      (p: {
        provider_name: string;
        provider_type?: string;
        user_id: string;
        is_public?: boolean;
      }) =>
        isGarminProviderType(p.provider_type) &&
        p.user_id === req.userId &&
        !p.is_public
    );
    const connectProvider = garminProviders.find(
      (p: { provider_type?: string }) =>
        p.provider_type === GARMIN_PROVIDER_TYPE
    );
    if (!connectProvider) {
      return res.status(400).json({
        error:
          garminProviders.length > 0
            ? 'Garmin Connect sign-in is required to load gear'
            : 'Garmin is not linked',
      });
    }
    res.json(await listGarminGear(req.userId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/shoes/{id}:
 *   get:
 *     summary: Get one running shoe
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Shoe id
 *     responses:
 *       200:
 *         description: The shoe
 *       404:
 *         description: Shoe not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/shoes/:id
router.get('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const shoe = await getShoeById(
      req.userId,
      req.params.id,
      authenticatedUserId
    );
    if (!shoe) {
      return res.status(404).json({ error: 'Shoe not found' });
    }
    res.json(shoe);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/shoes:
 *   post:
 *     summary: Add a running shoe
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
 *               brand: {type: string, nullable: true, maxLength: 120}
 *               model: {type: string, nullable: true, maxLength: 120}
 *               nickname: {type: string, nullable: true, maxLength: 120}
 *               purchase_date: {type: string, format: date, nullable: true}
 *               purchase_price: {type: number, minimum: 0, maximum: 99999999.99, nullable: true}
 *               starting_distance_km: {type: number, minimum: 0, maximum: 9999999.99}
 *               retirement_distance_km: {type: number, exclusiveMinimum: 0, maximum: 9999999.99}
 *               is_default: {type: boolean}
 *     responses:
 *       201:
 *         description: The created shoe
 *       400:
 *         description: Invalid request body
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// The Garmin gear link belongs to the account owner. Someone acting on the
// owner's behalf keeps their diary-write access to the other shoe fields, but a
// gear link in their body is ignored (an update leaves the stored link alone).
function isActingForOwner(req: express.Request): boolean {
  const actorUserId =
    req.originalUserId || req.authenticatedUserId || req.userId;
  return actorUserId !== req.userId;
}

// POST /api/v2/shoes
router.post('/', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const parsed = createShoeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const body = isActingForOwner(req)
      ? { ...parsed.data, garmin_gear_uuid: null }
      : parsed.data;
    const created = await createShoe(req.userId, body, authenticatedUserId);
    res.status(201).json(created);
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({ error: GEAR_TAKEN_ERROR });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/shoes/{id}:
 *   put:
 *     summary: Update, retire or reactivate a running shoe
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Shoe id
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: {type: string, minLength: 1, maxLength: 120}
 *               brand: {type: string, nullable: true, maxLength: 120}
 *               model: {type: string, nullable: true, maxLength: 120}
 *               nickname: {type: string, nullable: true, maxLength: 120}
 *               purchase_date: {type: string, format: date, nullable: true}
 *               purchase_price: {type: number, minimum: 0, maximum: 99999999.99, nullable: true}
 *               starting_distance_km: {type: number, minimum: 0, maximum: 9999999.99}
 *               retirement_distance_km: {type: number, exclusiveMinimum: 0, maximum: 9999999.99}
 *               is_default: {type: boolean}
 *               status: {type: string, enum: [active, retired]}
 *     responses:
 *       200:
 *         description: The updated shoe
 *       400:
 *         description: Invalid request body
 *       404:
 *         description: Shoe not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// PUT /api/v2/shoes/:id
router.put('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const parsed = updateShoeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const withoutGearLink = { ...parsed.data };
    delete withoutGearLink.garmin_gear_uuid;
    const updated = await updateShoe(
      req.userId,
      req.params.id,
      isActingForOwner(req) ? withoutGearLink : parsed.data,
      authenticatedUserId
    );
    if (!updated) {
      return res.status(404).json({ error: 'Shoe not found' });
    }
    res.json(updated);
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({ error: GEAR_TAKEN_ERROR });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/shoes/{id}:
 *   delete:
 *     summary: Delete a running shoe
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Shoe id
 *     responses:
 *       200:
 *         description: Deleted; linked diary entries keep their data but lose the link
 *       404:
 *         description: Shoe not found
 *       403:
 *         description: Missing diary permission
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/shoes/:id
router.delete('/:id', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const deleted = await deleteShoe(
      req.userId,
      req.params.id,
      authenticatedUserId
    );
    if (!deleted) {
      return res.status(404).json({ error: 'Shoe not found' });
    }
    res.json({ success: true, message: 'Shoe deleted successfully' });
  } catch (error) {
    next(error);
  }
});

export default router;
