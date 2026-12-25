import express, { type RequestHandler } from 'express';
import {
  FEATURE_PLATFORMS,
  featureChoicesPatchSchema,
  featureStorage,
  isFeatureKey,
  updateMeasurementSourcePrioritySchema,
  voiceInputPreferencesSchema,
} from '@workspace/shared';
import { authenticate } from '../middleware/authMiddleware.js';
import { createRequireSelfActor } from '../middleware/requireSelfMiddleware.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import preferenceService from '../services/preferenceService.js';
import measurementSourceRepository from '../models/measurementSourceRepository.js';
import { clearUserTdeeCache } from '../services/AdaptiveTdeeService.js';
import {
  OpenFoodFactsAutomaticSyncRequestSchema,
  OpenFoodFactsAutomaticSyncResponseSchema,
} from '@workspace/shared';
import {
  getOpenFoodFactsSyncSettings,
  updateOpenFoodFactsSyncSettings,
} from '../services/openFoodFactsSyncSettingsService.js';
const router = express.Router();
const preferencesWriteRateLimiter = createUserRateLimiter(60, 60_000);

const enforcePreferencesWriteRateLimit: RequestHandler = (req, res, next) => {
  const retryAfter = preferencesWriteRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many preference updates. Please try again shortly.',
    });
    return;
  }
  next();
};

router.get(
  '/openfoodfacts-contributions',
  authenticate,
  async (req, res, next) => {
    try {
      const settings = await getOpenFoodFactsSyncSettings(
        req.authenticatedUserId
      );
      res
        .status(200)
        .json(OpenFoodFactsAutomaticSyncResponseSchema.parse(settings));
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  '/openfoodfacts-contributions',
  authenticate,
  async (req, res, next) => {
    const parsed = OpenFoodFactsAutomaticSyncRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid Open Food Facts automatic contribution settings.',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    try {
      const settings = await updateOpenFoodFactsSyncSettings(
        req.authenticatedUserId,
        parsed.data
      );
      res
        .status(200)
        .json(OpenFoodFactsAutomaticSyncResponseSchema.parse(settings));
    } catch (error) {
      next(error);
    }
  }
);

const validateVoicePreferences: RequestHandler = (req, res, next) => {
  const parsed = voiceInputPreferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid voice input preferences.' });
    return;
  }
  next();
};

/**
 * Someone acting for the owner never reads the breastfeeding setting (#1929),
 * so their saves leave it as the owner set it.
 */
function withoutOwnerOnlyWrites(
  req: express.Request,
  body: Record<string, unknown>
): Record<string, unknown> {
  if (!req.authenticatedUserId || req.authenticatedUserId === req.userId) {
    return body;
  }
  const copy = { ...body };
  delete copy.breastfeeding_mode;
  delete copy.breastfeeding_baby_birth_date;
  delete copy.breastfeeding_kcal_override;
  return copy;
}

// Like actionTagRoutes and plateInventoryRoutes: someone acting for the owner
// gets a message about this, not the account-linking default.
const requireOwnFeatures = createRequireSelfActor({
  action: 'a feature switch change',
  message:
    'Forbidden: features can only be turned on or off on your own account.',
});

/**
 * @swagger
 * /user-preferences/features:
 *   get:
 *     summary: Read the optional feature choices
 *     description: >-
 *       The features the person turned on or off, one map per platform (web,
 *       mobile); a feature not listed is at its default. Someone acting for
 *       the person can read them. Cycle tracking is not here: it has its own
 *       setting (GET /v2/cycle/settings).
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The stored choices.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FeatureChoicesResponse'
 *       403:
 *         description: Acting for someone whose grant does not cover their settings.
 *   patch:
 *     summary: Turn optional features on or off
 *     description: >-
 *       Merges the given choices into one platform's map, or both. true or
 *       false sets a feature, null resets it to its default, and features or
 *       platforms not sent keep their value. Owner only. Cycle tracking has its
 *       own setting (PUT /v2/cycle/settings) and is refused here.
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             minProperties: 1
 *             additionalProperties: false
 *             properties:
 *               web:
 *                 $ref: '#/components/schemas/FeatureChoicesPlatformPatch'
 *               mobile:
 *                 $ref: '#/components/schemas/FeatureChoicesPlatformPatch'
 *     responses:
 *       200:
 *         description: The stored choices after the change.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FeatureChoicesResponse'
 *       400:
 *         description: Invalid body, a feature with its own setting, or more than 64 stored choices on a platform.
 *       403:
 *         description: Acting on someone else's behalf.
 */
router.get('/features', authenticate, async (req, res, next) => {
  try {
    const choices = await preferenceService.getFeatureChoices(
      req.authenticatedUserId ?? req.userId,
      req.userId
    );
    if (!choices) {
      return res.status(403).json({
        error: "Forbidden: your access doesn't include this person's settings.",
      });
    }
    res.status(200).json({ feature_choices: choices });
  } catch (error) {
    // Never defaults: an app shown "no choices" would bring back the features
    // the person turned off.
    next(error);
  }
});

router.patch(
  '/features',
  authenticate,
  requireOwnFeatures,
  async (req, res, next) => {
    const parsed = featureChoicesPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid feature choices.' });
    }
    const ownSetting = FEATURE_PLATFORMS.flatMap((platform) =>
      Object.keys(parsed.data[platform] ?? {}).filter(
        (key) => isFeatureKey(key) && featureStorage(key) !== 'choices'
      )
    );
    if (ownSetting.length > 0) {
      return res.status(400).json({
        error: 'These features have their own setting.',
        keys: [...new Set(ownSetting)],
      });
    }
    try {
      const result = await preferenceService.updateFeatureChoices(
        req.userId,
        parsed.data
      );
      if (result.status === 'tooMany') {
        return res.status(400).json({ error: 'Too many feature choices.' });
      }
      if (result.status === 'noRow') {
        // Every account gets a row when its profile is created; only a DELETE
        // of /user-preferences removes it. Not a 404, so apps can read any 404
        // here as "this server predates the route".
        throw new Error('User preferences row missing.');
      }
      res.status(200).json({ feature_choices: result.choices });
    } catch (error) {
      next(error);
    }
  }
);

const requireOwnSourcePriority = createRequireSelfActor({
  action: 'a measurement source ranking request',
  message:
    'Forbidden: measurement sources can only be ranked on your own account.',
});

/**
 * @swagger
 * /user-preferences/measurement-source-priority:
 *   get:
 *     summary: Read the measurement source ranking
 *     description: >-
 *       The person's ranking of the sources that write body measurements and
 *       the daily Active Calories, highest first, and the synced sources that
 *       have sent any, even if another source has replaced their values. An
 *       empty ranking means the last write wins. Owner only.
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The ranking.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 source_priority:
 *                   type: array
 *                   items:
 *                     type: string
 *                 available_sources:
 *                   type: array
 *                   items:
 *                     type: string
 *       403:
 *         description: Acting on someone else's behalf.
 *   put:
 *     summary: Rank the measurement sources
 *     description: >-
 *       Replaces the ranking. A source then no longer overwrites a value a
 *       higher one wrote for the same day. Manual entries always come first
 *       and are not listed, sources left out rank below the listed ones, and
 *       steps keep the highest total whatever the ranking. Stored values do
 *       not change. Owner only.
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [source_priority]
 *             additionalProperties: false
 *             properties:
 *               source_priority:
 *                 type: array
 *                 maxItems: 50
 *                 description: Highest first; empty turns ranking off.
 *                 items:
 *                   type: string
 *                   maxLength: 100
 *     responses:
 *       200:
 *         description: The stored ranking, as GET returns it.
 *       400:
 *         description: Invalid body, a source listed twice, or a manual source.
 *       403:
 *         description: Acting on someone else's behalf.
 */
router.get(
  '/measurement-source-priority',
  authenticate,
  requireOwnSourcePriority,
  async (req, res, next) => {
    try {
      res
        .status(200)
        .json(
          await measurementSourceRepository.getMeasurementSourcePriority(
            req.userId
          )
        );
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  '/measurement-source-priority',
  authenticate,
  requireOwnSourcePriority,
  async (req, res, next) => {
    const parsed = updateMeasurementSourcePrioritySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues.map((issue) => issue.message).join(', '),
      });
    }
    try {
      const saved =
        await measurementSourceRepository.setMeasurementSourcePriority(
          req.userId,
          parsed.data.source_priority
        );
      if (!saved) throw new Error('User preferences row missing.');
      res
        .status(200)
        .json(
          await measurementSourceRepository.getMeasurementSourcePriority(
            req.userId
          )
        );
    } catch (error) {
      next(error);
    }
  }
);

// Endpoint to bootstrap timezone from the device only if unset
router.post('/bootstrap-timezone', authenticate, async (req, res, next) => {
  const { timezone } = req.body;
  try {
    const preferences = await preferenceService.bootstrapUserTimezone(
      req.userId,

      req.userId,
      timezone
    );
    res.status(200).json(preferences);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.status === 400) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(400).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message ===
      'User preferences not found or not authorized to update.'
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
// Endpoint to update user preferences
/**
 * @swagger
 * /user-preferences:
 *   put:
 *     summary: Update user preferences
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UserPreferences'
 *     responses:
 *       200:
 *         description: Preferences updated successfully.
 */
// codeql[js/missing-rate-limiting] enforcePreferencesWriteRateLimit (createUserRateLimiter)
// bounds per-user writes; CodeQL only recognizes express-rate-limit.
router.put(
  '/',
  authenticate,
  enforcePreferencesWriteRateLimit,
  validateVoicePreferences,
  async (req, res, next) => {
    const preferenceData = withoutOwnerOnlyWrites(req, req.body);
    try {
      const updatedPreferences = await preferenceService.updateUserPreferences(
        req.userId,

        req.userId,
        preferenceData
      );
      clearUserTdeeCache(req.userId);
      res.status(200).json(withoutOwnerOnlyWrites(req, updatedPreferences));
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.status === 400) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(400).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
        'User preferences not found or not authorized to update.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
// Endpoint to delete user preferences
/**
 * @swagger
 * /user-preferences:
 *   delete:
 *     summary: Delete user preferences
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Preferences deleted successfully.
 */
router.delete('/', authenticate, async (req, res, next) => {
  try {
    const result = await preferenceService.deleteUserPreferences(
      req.userId,

      req.userId
    );
    res.status(200).json(result);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'User preferences not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
// Endpoint to fetch user preferences
/**
 * @swagger
 * /user-preferences:
 *   get:
 *     summary: Get user preferences
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: User preferences.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/UserPreferences'
 */
router.get('/', authenticate, async (req, res, next) => {
  try {
    const preferences = await preferenceService.getUserPreferences(
      req.authenticatedUserId ?? req.userId,
      req.userId
    );
    res.status(200).json(preferences);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'User preferences not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
// Endpoint to upsert user preferences
/**
 * @swagger
 * /user-preferences:
 *   post:
 *     summary: Upsert user preferences
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UserPreferences'
 *     responses:
 *       200:
 *         description: Preferences upserted successfully.
 */
// codeql[js/missing-rate-limiting] enforcePreferencesWriteRateLimit (createUserRateLimiter)
// bounds per-user writes; CodeQL only recognizes express-rate-limit.
router.post(
  '/',
  authenticate,
  enforcePreferencesWriteRateLimit,
  validateVoicePreferences,
  async (req, res, next) => {
    const preferenceData = withoutOwnerOnlyWrites(req, req.body);
    try {
      const newPreferences = await preferenceService.upsertUserPreferences(
        req.userId,
        preferenceData
      );
      clearUserTdeeCache(req.userId);
      res.status(200).json(withoutOwnerOnlyWrites(req, newPreferences));
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.status === 400) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(400).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
export default router;
