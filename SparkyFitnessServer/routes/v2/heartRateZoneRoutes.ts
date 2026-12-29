import express from 'express';
import {
  GARMIN_PROVIDER_TYPES,
  updateHeartRateZonesBodySchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import heartRateZoneService from '../../services/heartRateZoneService.js';
import { getGarminHeartRateZones } from '../../services/garminHeartRateZoneImport.js';
import externalProviderRepository from '../../models/externalProviderRepository.js';

/**
 * A person's heart rate zone settings (max and resting heart rate, zone
 * method, custom floors) and the zones they produce. Owner-only: the settings
 * live on the owner's `user_preferences` row, whose RLS lets delegates read the
 * row but not change it, and this route goes further and refuses a delegated
 * context for both reads and writes.
 */
const router = express.Router();

router.use(authenticate);
router.use(requireSelfActor);

/**
 * @swagger
 * /v2/heart-rate-zones:
 *   get:
 *     summary: Get heart rate zone settings
 *     description: Returns the saved settings and the five zones (with bpm ranges) they produce, plus where the max heart rate came from.
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Settings and resolved zones.
 *   put:
 *     summary: Update heart rate zone settings
 *     description: Applies to workouts stored from now on and to what the app shows; stored time in zone is not recomputed. Send `reset` to return to the defaults.
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Updated settings and resolved zones.
 *       400:
 *         description: Invalid settings.
 */
router.get('/', async (req, res, next) => {
  try {
    res.json(
      await heartRateZoneService.getHeartRateZones(
        req.userId,
        req.authenticatedUserId
      )
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/heart-rate-zones/garmin:
 *   get:
 *     summary: Read the heart rate zones set on the linked Garmin account
 *     description: Returns the five zone floors and the max and resting heart rate Garmin uses (running zones, else Garmin's default profile). Nothing is saved; apply them with PUT using method `custom`.
 *     tags: [Fitness & Workouts]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The Garmin zones.
 *       400:
 *         description: Garmin is not linked.
 *       404:
 *         description: Garmin has no usable zones for this account.
 */
router.get('/garmin', async (req, res, next) => {
  try {
    const provider =
      await externalProviderRepository.getExternalDataProviderByUserIdAndProviderTypes(
        req.userId,
        GARMIN_PROVIDER_TYPES
      );
    if (!provider || provider.user_id !== req.userId) {
      return res
        .status(400)
        .json({ error: 'Garmin Connect account not found for this user.' });
    }
    const zones = await getGarminHeartRateZones(req.userId);
    if (!zones) {
      return res
        .status(404)
        .json({ error: 'Garmin has no heart rate zones for this account.' });
    }
    res.json(zones);
  } catch (error) {
    next(error);
  }
});

router.put('/', async (req, res, next) => {
  const parsed = updateHeartRateZonesBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid heart rate zone settings.',
      details: parsed.error.flatten(),
    });
  }
  try {
    res.json(
      await heartRateZoneService.updateHeartRateZones(
        req.userId,
        req.authenticatedUserId,
        parsed.data
      )
    );
  } catch (error) {
    next(error);
  }
});

export default router;
