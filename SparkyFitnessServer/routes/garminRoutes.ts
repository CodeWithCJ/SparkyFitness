import { resolveMockDataOptions } from '../utils/mockDataOptions.js';
import express from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import requireSelfActor from '../middleware/requireSelfMiddleware.js';
import garminConnectService from '../integrations/garminconnect/garminConnectService.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import measurementService from '../services/measurementService.js';
import { parseGarminHealthMeasurements } from '../integrations/garminconnect/garminMeasurementMapping.js';
import { log } from '../config/logging.js';
import garminService from '../services/garminService.js';
import garminWeightPush from '../integrations/garminconnect/garminWeightPush.js';
import garminWaterPush from '../integrations/garminconnect/garminWaterPush.js';
import {
  pushNextRunWorkoutToGarmin,
  pushRunProgramWeekToGarmin,
  pushPresetToGarmin,
  pushWorkoutPlanToGarmin,
  MAX_PLAN_WEEKS,
} from '../services/garminWorkoutPushService.js';
import { GARMIN_PERSONAL_PROVIDER_TYPE, isDayString } from '@workspace/shared';
import {
  getGarminSyncPhaseErrors,
  isGarminServiceUnreachable,
  type GarminSyncResult,
} from '../services/garminSyncResult.js';
import {
  SYNC_ALREADY_RUNNING_RESPONSE,
  startProviderSync,
  syncClaimTarget,
} from '../services/providerSyncClaim.js';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import { getClientIp } from '../utils/clientIp.js';
import { validateSyncDateRange } from '../utils/syncDateRange.js';
const router = express.Router();
const garminIpRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
router.use(garminIpRateLimiter);
router.use(express.json());

interface GarminManualSyncResponse extends GarminSyncResult {
  failedPhases: string[];
  serviceUnreachable: boolean;
}

interface GarminStatusResponse {
  isLinked: boolean;
  lastUpdated?: Date | string | null;
  lastSyncAt?: Date | string | null;
  tokenExpiresAt?: Date | string | null;
  /** Only checked while a Garmin provider exists. */
  serviceReachable?: boolean;
  /** `garmin` (sign-in) or `garmin_personal` (Personal API key). */
  providerType?: string;
  /**
   * A Personal API key connection whose key Garmin refused (deleted, replaced
   * or expired in Garmin Connect); syncing needs a new key.
   */
  keyRefused?: boolean;
  message: string;
}

/** Garmin Personal API keys are long opaque strings; this only bounds them. */
const PERSONAL_API_KEY_MAX_LENGTH = 4096;
const personalApiConnectSchema = z.object({
  api_key: z.string().trim().min(1).max(PERSONAL_API_KEY_MAX_LENGTH),
});
/**
 * A sealed sign-in can be answered again after a wrong code until it expires,
 * so cap the codes a user can try in that window; Garmin's own throttling is
 * not ours to rely on.
 */
export const MFA_ATTEMPT_MAX = 5;
export const MFA_ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
export const mfaAttemptLimiter = createUserRateLimiter(
  MFA_ATTEMPT_MAX,
  MFA_ATTEMPT_WINDOW_MS
);
/**
 * @swagger
 * /integrations/garmin/login:
 *   post:
 *     summary: Garmin direct login
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email: { type: 'string' }
 *               password: { type: 'string' }
 *             required: [email, password]
 *     responses:
 *       200:
 *         description: Login result.
 */
router.post(
  '/login',
  authenticate,
  // Linking a provider is self-only: binding Garmin tokens onto the owner's row
  // from a switched/delegated context would let a delegate attach their own
  // Garmin account to the owner. See the matching Oura/Fitbit/Strava/Google
  // Health callbacks for the same pattern.
  requireSelfActor,
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const { email, password } = req.body;
      if (!email || !password) {
        return res
          .status(400)
          .json({ error: 'Email and password are required.' });
      }
      const result = await garminConnectService.garminLogin(
        userId,
        email,
        password
      );
      // The reply holds Garmin tokens or a sealed sign-in; log only its status.
      log(
        'info',
        `Garmin login microservice status for user ${userId}: ${result.status}`
      );
      if (result.status === 'success' && result.tokens) {
        log(
          'info',
          `Garmin login successful for user ${userId}. Handling tokens...`
        );
        const provider = await garminConnectService.handleGarminTokens(
          userId,
          result.tokens
        );
        res.status(200).json({ status: 'success', provider: provider });
      } else {
        res.status(200).json(result);
      }
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/personal/connect:
 *   post:
 *     summary: Connect Garmin with a Garmin Connect Personal API key
 *     description: The key is checked with Garmin before it is saved. It replaces a Garmin sign-in connection if there is one. The Personal API is read-only, so sending workouts and courses still needs the sign-in.
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               api_key: { type: 'string' }
 *             required: [api_key]
 *     responses:
 *       200:
 *         description: Connected.
 *       400:
 *         description: No key was sent.
 *       401:
 *         description: Garmin refused the key (wrong, expired or deleted).
 */
router.post(
  '/personal/connect',
  authenticate,
  // Linking is self-only, as for /login: a delegate must not attach their own
  // Garmin account to the owner.
  requireSelfActor,
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const input = personalApiConnectSchema.safeParse(req.body);
      if (!input.success) {
        return res
          .status(400)
          .json({ error: 'A Garmin Personal API key is required.' });
      }
      const provider = await garminConnectService.connectGarminPersonalApi(
        userId,
        input.data.api_key
      );
      res.status(200).json({ status: 'success', provider });
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/resume_login:
 *   post:
 *     summary: Resume Garmin login (e.g., after MFA)
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               client_state:
 *                 type: string
 *                 description: The sealed sign-in that /login returned with needs_mfa. It expires after 5 minutes.
 *               mfa_code: { type: 'string' }
 *             required: [client_state, mfa_code]
 *     responses:
 *       200:
 *         description: Login result.
 *       409:
 *         description: The Garmin connection was removed while signing in; start the sign-in again.
 *       429:
 *         description: Too many MFA codes tried in the last 5 minutes.
 */
router.post(
  '/resume_login',
  authenticate,
  // Same self-only requirement as /login: this route is the MFA continuation
  // that also binds Garmin tokens onto the user's row.
  requireSelfActor,
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const { client_state, mfa_code } = req.body;
      if (!client_state || !mfa_code) {
        return res
          .status(400)
          .json({ error: 'Client state and MFA code are required.' });
      }
      const retryAfter = mfaAttemptLimiter.hit(userId);
      if (retryAfter > 0) {
        res.set('Retry-After', String(retryAfter));
        return res
          .status(429)
          .json({ error: 'Too many MFA code attempts. Try again shortly.' });
      }
      const result = await garminConnectService.garminResumeLogin(
        userId,
        client_state,
        mfa_code
      );
      log(
        'info',
        `Garmin resume login microservice status for user ${userId}: ${result.status}`
      );
      if (result.status === 'success' && result.tokens) {
        log(
          'info',
          `Garmin resume login successful for user ${userId}. Handling tokens...`
        );
        const provider = await garminConnectService.handleGarminTokens(
          userId,
          result.tokens
        );
        if (!provider) {
          return res.status(409).json({
            error:
              'The Garmin connection was removed while signing in. Please sign in to Garmin again.',
          });
        }
        return res.status(200).json({ status: 'success', provider });
      }
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/sync/health_and_wellness:
 *   post:
 *     summary: Manually sync health and wellness data from Garmin
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               startDate: { type: 'string', format: 'date' }
 *               endDate: { type: 'string', format: 'date' }
 *               metricTypes: { type: 'array', items: { type: 'string' } }
 *             required: [startDate, endDate]
 *     responses:
 *       200:
 *         description: Sync completed successfully.
 */
router.post(
  '/sync/health_and_wellness',
  authenticate,
  checkPermissionMiddleware('diary'),
  // Replaces the account's stored intraday steps, as the check-in routes do.
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const { startDate, endDate, metricTypes } = req.body;
      log(
        'debug',
        `[garminRoutes] Sync health_and_wellness received startDate: ${startDate}, endDate: ${endDate}`
      );
      const dateValidation = validateSyncDateRange(startDate, endDate, {
        required: true,
      });
      if (!dateValidation.valid) {
        return res.status(400).json({ error: dateValidation.error });
      }
      // Claim the Garmin row itself, as the full sync does: it is either
      // provider type, and a claim by type would miss a Personal API connection.
      const connection =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          userId,
          'garmin'
        );
      const started = await startProviderSync(
        syncClaimTarget(
          userId,
          'garmin',
          connection?.user_id === userId ? connection.id : null
        ),
        async () => {
          const healthWellnessData =
            await garminConnectService.syncGarminHealthAndWellness(
              userId,
              startDate,
              endDate,
              metricTypes
            );
          log(
            'debug',
            `healthWellnessData from Garmin microservice for user ${userId} from ${startDate} to ${endDate}: ${Object.entries(
              healthWellnessData?.data ?? {}
            )
              .map(
                ([metric, value]) =>
                  `${metric}=${Array.isArray(value) ? value.length : 1}`
              )
              .join(', ')}`
          );
          // Process the raw healthWellnessData using garminService
          // This will handle storing raw stress data and derived mood
          const processedGarminHealthData =
            await garminService.processGarminHealthAndWellnessData(
              userId,
              userId,
              healthWellnessData.data,
              startDate,
              endDate
            );
          // Existing processing for other metrics (if any)
          const processedHealthData = [];
          log(
            'info',
            `[GARMIN_SYNC] Processing metrics from Garmin. Available metrics: ${Object.keys(healthWellnessData.data || {}).join(', ')}`
          );
          // Garmin's hydration total includes the water this app sent it.
          // A copy, so garminRawData keeps what Garmin returned.
          const measurementData = healthWellnessData.data
            ? { ...healthWellnessData.data }
            : healthWellnessData.data;
          if (measurementData && Array.isArray(measurementData.hydration)) {
            measurementData.hydration =
              (await garminWaterPush.subtractPushedWater(
                userId,
                measurementData.hydration
              )) ?? [];
          }
          processedHealthData.push(
            ...parseGarminHealthMeasurements(measurementData)
          );
          log(
            'info',
            `[GARMIN_SYNC] Total processed health data items: ${processedHealthData.length}`
          );
          log(
            'debug',
            'Processed health data for measurementService:',
            processedHealthData
          );
          let measurementServiceResult = {};
          if (processedHealthData.length > 0) {
            measurementServiceResult =
              await measurementService.processHealthData(
                processedHealthData,
                userId,
                userId
              );
          }
          let processedSleepData = {};
          if (
            healthWellnessData.data &&
            healthWellnessData.data.sleep &&
            healthWellnessData.data.sleep.length > 0
          ) {
            processedSleepData = await garminService.processGarminSleepData(
              userId,
              userId,
              healthWellnessData.data.sleep,
              startDate,
              endDate
            );
          }
          return {
            message: 'Health and wellness sync completed.',
            garminRawData: healthWellnessData, // Keep raw data for debugging/reference
            processedGarminHealthData: processedGarminHealthData,
            processedMeasurements: measurementServiceResult,
            processedSleep: processedSleepData,
          };
        }
      );
      if (!started) {
        res.status(409).json(SYNC_ALREADY_RUNNING_RESPONSE);
        return;
      }
      res.status(200).json(await started.running);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/sync/activities_and_workouts:
 *   post:
 *     summary: Manually sync activities and workouts data from Garmin
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               startDate: { type: 'string', format: 'date' }
 *               endDate: { type: 'string', format: 'date' }
 *               activityType: { type: 'string' }
 *             required: [startDate, endDate]
 *     responses:
 *       200:
 *         description: Sync result.
 */
router.post(
  '/sync/activities_and_workouts',
  authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const { startDate, endDate, activityType } = req.body;
      log(
        'debug',
        `[garminRoutes] Sync activities_and_workouts received startDate: ${startDate}, endDate: ${endDate}`
      );
      const dateValidation = validateSyncDateRange(startDate, endDate, {
        required: true,
      });
      if (!dateValidation.valid) {
        return res.status(400).json({ error: dateValidation.error });
      }
      const rawData =
        await garminConnectService.fetchGarminActivitiesAndWorkouts(
          userId,
          startDate,
          endDate,
          activityType
        );
      log(
        'debug',
        `Raw activities and workouts data from Garmin microservice for user ${userId} from ${startDate} to ${endDate}:`,
        rawData
      );
      const result = await garminService.processActivitiesAndWorkouts(
        userId,
        rawData,
        startDate,
        endDate
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/sync/nutrition_diary:
 *   post:
 *     summary: Manually sync nutrition diary data from Garmin
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               startDate: { type: 'string', format: 'date' }
 *               endDate: { type: 'string', format: 'date' }
 *             required: [startDate, endDate]
 *     responses:
 *       200:
 *         description: Nutrition sync completed successfully.
 */
router.post(
  '/sync/nutrition_diary',
  authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const { startDate, endDate } = req.body;
      log(
        'debug',
        `[garminRoutes] Sync nutrition_diary received startDate: ${startDate}, endDate: ${endDate}`
      );
      const dateValidation = validateSyncDateRange(startDate, endDate, {
        required: true,
      });
      if (!dateValidation.valid) {
        return res.status(400).json({ error: dateValidation.error });
      }
      const nutritionData =
        await garminConnectService.fetchGarminNutritionDiary(
          userId,
          startDate,
          endDate
        );
      const result = await garminService.processGarminNutritionData(
        userId,
        nutritionData.nutrition_data,
        startDate,
        endDate
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/sync:
 *   post:
 *     summary: Manual full sync for Garmin data
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: >-
 *           Full sync result per phase (health, activities, nutrition), plus
 *           failedPhases (phases with an error) and serviceUnreachable (the
 *           errors show the Garmin microservice could not be reached). A
 *           partly failed sync still answers 200.
 */
router.post(
  '/sync',
  authenticate,
  checkPermissionMiddleware('diary'),
  // The full sync also replaces the account's stored intraday steps.
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const { startDate, endDate } = req.body;
      const rangeCheck = validateSyncDateRange(startDate, endDate, {
        required: false,
      });
      if (!rangeCheck.valid) {
        return res.status(400).json({ error: rangeCheck.error });
      }
      const { dataSource, saveMockData } = await resolveMockDataOptions(
        req.body,
        req.authenticatedUserId
      );
      log(
        'info',
        `[garminRoutes] Manual full sync requested for user ${userId}${startDate ? ` from ${startDate}` : ''}${endDate ? ` to ${endDate}` : ''}`
      );
      // Claim the Garmin row itself: it is either provider type, and a claim
      // by type would miss a Personal API connection.
      const connection =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          userId,
          'garmin'
        );
      const started = await startProviderSync(
        syncClaimTarget(
          userId,
          'garmin',
          connection?.user_id === userId ? connection.id : null
        ),
        () =>
          garminService.syncGarminData(
            userId,
            'manual',
            startDate,
            endDate,
            dataSource,
            saveMockData
          )
      );
      if (!started) {
        res.status(409).json(SYNC_ALREADY_RUNNING_RESPONSE);
        return;
      }
      const result = await started.running;
      const failedPhases = getGarminSyncPhaseErrors(result);
      // Update the last sync timestamp
      const provider =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          userId,
          'garmin'
        );
      if (provider && failedPhases.length === 0) {
        await externalProviderRepository.updateProviderLastSync(
          provider.id,
          new Date()
        );
      } else if (failedPhases.length > 0) {
        log(
          'warn',
          `[garminRoutes] Skipping Garmin last_sync_at update for user ${userId}; failed phases: ${failedPhases.join(', ')}`
        );
      }
      const body: GarminManualSyncResponse = {
        ...result,
        failedPhases,
        serviceUnreachable: isGarminServiceUnreachable(result),
      };
      res.status(200).json(body);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/status:
 *   get:
 *     summary: Get Garmin connection status
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Connection status.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/GarminStatus'
 */
router.get(
  '/status',
  authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      log('debug', `Garmin /status endpoint called for user: ${userId}`);
      const provider =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          userId,
          'garmin'
        );
      // log('debug', `Provider data from externalProviderRepository for user ${userId}:`, provider);
      if (provider) {
        // For security, do not send raw tokens to the frontend.
        // Instead, send status, last updated, and token expiry.
        // You might also send a masked external_user_id if available and useful for display.
        const body: GarminStatusResponse = {
          isLinked: true,
          // updated_at moves on any change to the provider row; kept for
          // older clients. lastSyncAt is the last completed sync.
          lastUpdated: provider.updated_at,
          lastSyncAt: provider.last_sync_at ?? null,
          tokenExpiresAt: provider.token_expires_at,
          serviceReachable:
            await garminConnectService.checkGarminMicroserviceHealth(),
          providerType: provider.provider_type,
          // Connecting always stores a token, and a refused key clears it.
          keyRefused:
            provider.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE &&
            !provider.token_expires_at,
          // externalUserId: provider.external_user_id ? `${provider.external_user_id.substring(0, 4)}...` : null, // Example masking
          message: 'Garmin Connect is linked.',
        };
        res.status(200).json(body);
      } else {
        const body: GarminStatusResponse = {
          isLinked: false,
          message: 'Garmin Connect is not linked.',
        };
        res.status(200).json(body);
      }
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/unlink:
 *   post:
 *     summary: Unlink Garmin account
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Unlinked successfully.
 */
router.post(
  '/unlink',
  authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const provider =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          userId,
          'garmin'
        );
      if (provider) {
        // Reset first: a failure leaves the link in place, so retrying the
        // unlink finds it and finishes the cleanup.
        await garminWaterPush.resetForNewAccount(userId);
        await externalProviderRepository.deleteExternalDataProvider(
          provider.id,
          userId
        );
        res.status(200).json({
          success: true,
          message: 'Garmin Connect account unlinked successfully.',
        });
      } else {
        res
          .status(400)
          .json({ error: 'Garmin Connect account not found for this user.' });
      }
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/sleep_data:
 *   post:
 *     summary: Process sleep data from Garmin
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sleepData: { type: 'array', items: { type: 'object' } }
 *               startDate: { type: 'string', format: 'date' }
 *               endDate: { type: 'string', format: 'date' }
 *             required: [sleepData, startDate, endDate]
 *     responses:
 *       200:
 *         description: Sleep data processed successfully.
 */
router.post(
  '/sleep_data',
  authenticate,
  checkPermissionMiddleware('diary'),
  // Sleep sessions belong to the check-in domain, as in the health sync.
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const { sleepData, startDate, endDate } = req.body; // Expecting an array of sleep entries, startDate, and endDate
      if (!sleepData || !Array.isArray(sleepData)) {
        return res
          .status(400)
          .json({ error: 'Invalid sleepData format. Expected an array.' });
      }
      const dateValidation = validateSyncDateRange(startDate, endDate, {
        required: true,
      });
      if (!dateValidation.valid) {
        return res.status(400).json({ error: dateValidation.error });
      }
      const result = await garminService.processGarminSleepData(
        userId,
        userId,
        sleepData,
        startDate,
        endDate
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/push-run-workout:
 *   post:
 *     summary: Send the next run program workout to Garmin Connect
 *     description: Uploads the due run program workout as a structured Garmin workout and schedules it on `date` (the person's today by default). Garmin Connect then sends it to the paired watch.
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               date: { type: 'string', format: 'date' }
 *               indoor: { type: 'boolean', description: 'Treadmill run: pace bands are left off and heart-rate bands kept.' }
 *     responses:
 *       200:
 *         description: '`{ status: "pushed", workoutId, date, name, steps }` or `{ status: "no_workout" }`.'
 *       400:
 *         description: Garmin is not linked or the date is invalid.
 */
router.post(
  '/push-run-workout',
  authenticate,
  requireSelfActor,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const date: unknown = req.body?.date;
      if (
        date !== undefined &&
        !(typeof date === 'string' && isDayString(date))
      ) {
        return res.status(400).json({ error: 'date must be YYYY-MM-DD.' });
      }
      const indoor: unknown = req.body?.indoor;
      if (indoor !== undefined && typeof indoor !== 'boolean') {
        return res.status(400).json({ error: 'indoor must be a boolean.' });
      }
      const provider =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          req.userId,
          'garmin'
        );
      if (!provider || provider.user_id !== req.userId) {
        return res
          .status(400)
          .json({ error: 'Garmin Connect account not found for this user.' });
      }
      const result = await pushNextRunWorkoutToGarmin(
        req.userId,
        req.authenticatedUserId,
        date,
        indoor === true
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/push-run-week:
 *   post:
 *     summary: Send the coming week of run program workouts to Garmin Connect
 *     description: Uploads each workout the program schedules in the next 7 days as a structured Garmin workout on its day (with no weekdays chosen, only the next workout, for today). A workout already on Garmin under the same name is replaced instead of duplicated.
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               indoor: { type: 'boolean', description: 'Treadmill runs: pace bands are left off and heart-rate bands kept.' }
 *               scope: { type: 'string', enum: [week, program], description: 'week (default) sends the next 7 days; program sends every workout the program has left.' }
 *     responses:
 *       200:
 *         description: '`{ status: "pushed", workouts: [{ date, name, workoutId, replaced }], partial?, stoppedReason?, remainingWorkouts? }` or `{ status: "no_workout" }`.'
 *       400:
 *         description: Garmin is not linked or indoor is not a boolean.
 *       409:
 *         description: The Garmin link was removed or replaced before any batch was sent.
 */
router.post(
  '/push-run-week',
  authenticate,
  requireSelfActor,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const indoor: unknown = req.body?.indoor;
      if (indoor !== undefined && typeof indoor !== 'boolean') {
        return res.status(400).json({ error: 'indoor must be a boolean.' });
      }
      const scope: unknown = req.body?.scope;
      if (scope !== undefined && scope !== 'week' && scope !== 'program') {
        return res
          .status(400)
          .json({ error: 'scope must be "week" or "program".' });
      }
      const linkSession = await garminConnectService.pinGarminLinkSession(
        req.userId
      );
      if (!linkSession) {
        return res
          .status(400)
          .json({ error: 'Garmin Connect account not found for this user.' });
      }
      const result = await pushRunProgramWeekToGarmin(
        req.userId,
        req.authenticatedUserId,
        indoor === true,
        scope ?? 'week',
        linkSession
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/push-strength-workout:
 *   post:
 *     summary: Send a saved strength workout to Garmin Connect
 *     description: Uploads the workout preset as a structured Garmin strength workout (exercises matched to Garmin's catalog by name, sets, reps, weights and rest) and schedules it on `date` (the person's today by default). Garmin Connect then sends it to the paired watch. `unmatched` names exercises Garmin had no match for; they go up as generic steps.
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               preset_id: { type: 'string' }
 *               date: { type: 'string', format: 'date' }
 *             required: [preset_id]
 *     responses:
 *       200:
 *         description: '`{ status: "pushed", workoutId, date, name, exercises, unmatched }`.'
 *       400:
 *         description: Garmin is not linked, the date or preset id is invalid, or the workout has no exercises.
 *       404:
 *         description: Workout not found.
 */
router.post(
  '/push-strength-workout',
  authenticate,
  requireSelfActor,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const presetId: unknown = req.body?.preset_id;
      const date: unknown = req.body?.date;
      if (
        (typeof presetId !== 'string' && typeof presetId !== 'number') ||
        !/^\d+$/.test(String(presetId))
      ) {
        return res.status(400).json({ error: 'preset_id is required.' });
      }
      if (
        date !== undefined &&
        !(typeof date === 'string' && isDayString(date))
      ) {
        return res.status(400).json({ error: 'date must be YYYY-MM-DD.' });
      }
      const provider =
        await externalProviderRepository.getExternalDataProviderByUserIdAndProviderName(
          req.userId,
          'garmin'
        );
      if (!provider || provider.user_id !== req.userId) {
        return res
          .status(400)
          .json({ error: 'Garmin Connect account not found for this user.' });
      }
      const result = await pushPresetToGarmin(req.userId, presetId, date);
      if (result.status === 'not_found') {
        return res.status(404).json({ error: 'Workout not found.' });
      }
      if (result.status === 'empty') {
        return res
          .status(400)
          .json({ error: 'The workout has no exercises to send.' });
      }
      if (result.status === 'unsupported') {
        return res.status(400).json({
          error:
            'This workout cannot be sent: it has distance-based sets or is too large for Garmin.',
        });
      }
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/push-strength-plan:
 *   post:
 *     summary: Send a weekly workout plan to Garmin Connect
 *     description: Uploads the saved workouts of a weekly workout plan and schedules each on the plan's weekdays for the next few weeks (4 by default, at most 12), never past the plan's end day. With no `plan_id` the weekly plans active today are sent. A workout already on Garmin under the same name is replaced and a day it is already on is not scheduled twice. Sequential plans have no weekdays and are refused.
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               plan_id: { type: 'string' }
 *               weeks: { type: 'integer', minimum: 1, maximum: 12 }
 *     responses:
 *       200:
 *         description: '`{ status: "pushed", from, to, workouts, skipped, partial?, stoppedReason?, remainingWorkouts? }` or `{ status: "no_workout" }`.'
 *       400:
 *         description: Garmin not linked, a sequential plan, or invalid input.
 *       404:
 *         description: Plan not found.
 *       409:
 *         description: The Garmin link was removed or replaced before any batch was sent.
 */
router.post(
  '/push-strength-plan',
  authenticate,
  requireSelfActor,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    try {
      const planId: unknown = req.body?.plan_id;
      const weeks: unknown = req.body?.weeks;
      if (
        planId !== undefined &&
        ((typeof planId !== 'string' && typeof planId !== 'number') ||
          !/^\d+$/.test(String(planId)))
      ) {
        return res.status(400).json({ error: 'plan_id is not valid.' });
      }
      if (
        weeks !== undefined &&
        !(
          typeof weeks === 'number' &&
          Number.isInteger(weeks) &&
          weeks >= 1 &&
          weeks <= MAX_PLAN_WEEKS
        )
      ) {
        return res
          .status(400)
          .json({ error: `weeks must be between 1 and ${MAX_PLAN_WEEKS}.` });
      }
      const linkSession = await garminConnectService.pinGarminLinkSession(
        req.userId
      );
      if (!linkSession) {
        return res
          .status(400)
          .json({ error: 'Garmin Connect account not found for this user.' });
      }
      const result = await pushWorkoutPlanToGarmin(
        req.userId,
        planId as string | number | undefined,
        weeks as number | undefined,
        linkSession
      );
      if (result.status === 'not_found') {
        return res.status(404).json({ error: 'Workout plan not found.' });
      }
      if (result.status === 'unsupported') {
        return res.status(400).json({
          error:
            'Only a weekly plan can be sent: a sequential plan has no weekdays.',
        });
      }
      if (result.status === 'too_large') {
        return res.status(400).json({
          error:
            'This plan has too many workouts or days to send at once. Send a shorter span or remove workouts.',
        });
      }
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /integrations/garmin/weight-push:
 *   get:
 *     summary: Whether weigh-ins are sent to Garmin Connect, and how many days were sent
 *     tags: [Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "{ pushWeight, pushedDays, pushedSince }"
 *   put:
 *     summary: Turn the nightly send of weight and body fat to Garmin Connect on or off
 *     description: Owner only.
 *     tags: [Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [enabled]
 *             properties:
 *               enabled: { type: boolean }
 *     responses:
 *       200:
 *         description: "{ pushWeight }"
 *       400:
 *         description: enabled is not a boolean
 */
router.get(
  '/weight-push',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      res.status(200).json(await garminWeightPush.getPushStatus(req.userId));
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  '/weight-push',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
      if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean' });
      }
      const pushWeight = await garminWeightPush.setPushEnabled(
        req.userId,
        enabled
      );
      res.status(200).json({ pushWeight });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @swagger
 * /integrations/garmin/weight-push/run:
 *   post:
 *     summary: Send the last three days of weigh-ins to Garmin Connect now
 *     description: Owner only. Skips a day Garmin already has a matching weigh-in for.
 *     tags: [Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "{ sent, alreadyOnGarmin }"
 *       502:
 *         description: Garmin could not be reached or rejected the weigh-in
 */
router.post(
  '/weight-push/run',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      const started = await startProviderSync(
        { userId: req.userId, providerType: 'garmin' },
        () => garminWeightPush.pushWeight(req.userId)
      );
      if (!started) {
        res.status(409).json(SYNC_ALREADY_RUNNING_RESPONSE);
        return;
      }
      res.status(200).json(await started.running);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @swagger
 * /integrations/garmin/water-push:
 *   get:
 *     summary: Whether water is sent to Garmin Connect, and how many days were sent
 *     tags: [Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "{ pushWater, pushedDays, pushedSince }"
 *   put:
 *     summary: Turn the hourly send of water to Garmin Connect on or off
 *     description: Owner only.
 *     tags: [Integrations]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [enabled]
 *             properties:
 *               enabled: { type: boolean }
 *     responses:
 *       200:
 *         description: "{ pushWater }"
 *       400:
 *         description: enabled is not a boolean
 */
router.get(
  '/water-push',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      res.status(200).json(await garminWaterPush.getPushStatus(req.userId));
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  '/water-push',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
      if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean' });
      }
      const pushWater = await garminWaterPush.setPushEnabled(
        req.userId,
        enabled
      );
      res.status(200).json({ pushWater });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @swagger
 * /integrations/garmin/water-push/run:
 *   post:
 *     summary: Send the last three days of water to Garmin Connect now
 *     description: Owner only. Sends only the change since the last send for each day.
 *     tags: [Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "{ sent }"
 *       409:
 *         description: A Garmin sync or send is already running
 *       502:
 *         description: Garmin could not be reached or refused a day
 */
router.post(
  '/water-push/run',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      const started = await startProviderSync(
        { userId: req.userId, providerType: 'garmin' },
        () => garminWaterPush.pushWater(req.userId)
      );
      if (!started) {
        res.status(409).json(SYNC_ALREADY_RUNNING_RESPONSE);
        return;
      }
      res.status(200).json(await started.running);
    } catch (error) {
      next(error);
    }
  }
);

export default router;
