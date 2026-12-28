import { resolveMockDataOptions } from '../utils/mockDataOptions.js';
import express from 'express';
import hevyService from '../integrations/hevy/hevyService.js';
import { log } from '../config/logging.js';
import authMiddleware from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import {
  SYNC_ALREADY_RUNNING_RESPONSE,
  syncClaimTarget,
  startProviderSync,
} from '../services/providerSyncClaim.js';
import { publicErrorMessage } from '../utils/errors.js';
const router = express.Router();
const hevySyncRateLimiter = createUserRateLimiter(60, 60_000);

const enforceHevySyncRateLimit: express.RequestHandler = (req, res, next) => {
  const retryAfter = hevySyncRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many Hevy sync requests. Please try again shortly.',
    });
    return;
  }
  next();
};
/**
 * @swagger
 * /integrations/hevy/sync:
 *   post:
 *     summary: Manually trigger a Hevy data sync
 *     tags: [External Integrations]
 */
// codeql[js/missing-rate-limiting] enforceHevySyncRateLimit (createUserRateLimiter) bounds per-user syncs; CodeQL only recognizes express-rate-limit.
router.post(
  '/sync',
  // codeql[js/missing-rate-limiting] enforceHevySyncRateLimit below bounds per-user syncs.
  authMiddleware.authenticate,
  // codeql[js/missing-rate-limiting] enforceHevySyncRateLimit below bounds per-user syncs.
  checkPermissionMiddleware('diary'),
  enforceHevySyncRateLimit,
  // codeql[js/missing-rate-limiting] enforceHevySyncRateLimit above bounds per-user syncs.
  async (req, res) => {
    try {
      const userId = req.userId;

      const createdByUserId = req.userId;
      const { providerId, startDate, endDate } = req.body;
      const { dataSource, saveMockData } = await resolveMockDataOptions(
        req.body,
        req.authenticatedUserId
      );
      const fullSync =
        req.query.fullSync === 'true' || req.body.fullSync === true;
      log(
        'info',
        `[hevyRoutes] Manual sync triggered for user ${userId}${startDate ? ` from ${startDate}` : ''}${endDate ? ` to ${endDate}` : ''}`
      );
      const started = await startProviderSync(
        syncClaimTarget(userId, 'hevy', providerId),
        () =>
          hevyService.syncHevyData(
            userId,
            createdByUserId,
            fullSync,
            providerId,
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
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      log('error', `Error initiating manual Hevy sync: ${error.message}`);
      // Check for 401 Unauthorized from Hevy API
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.includes('401')) {
        return res.status(401).json({
          message: 'Invalid Hevy API Key. Please check your key and try again.',
          // @ts-expect-error TS(2571): Object is of type 'unknown'.
          error: error.message,
        });
      }
      res.status(500).json({
        message: 'Error initiating manual Hevy sync',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/hevy/status:
 *   get:
 *     summary: Get Hevy connection status
 *     tags: [External Integrations]
 */
// codeql[js/missing-rate-limiting] enforceHevySyncRateLimit (createUserRateLimiter) bounds per-user requests; CodeQL only recognizes express-rate-limit.
router.get(
  '/status',
  // codeql[js/missing-rate-limiting] enforceHevySyncRateLimit below bounds per-user requests.
  authMiddleware.authenticate,
  // codeql[js/missing-rate-limiting] enforceHevySyncRateLimit below bounds per-user requests.
  checkPermissionMiddleware('diary'),
  enforceHevySyncRateLimit,
  // codeql[js/missing-rate-limiting] enforceHevySyncRateLimit above bounds per-user requests.
  async (req, res) => {
    try {
      const userId = req.userId;
      const status = await hevyService.getStatus(userId);
      res.status(200).json(status);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      log('error', `Error getting Hevy status: ${error.message}`);
      res.status(500).json({
        message: 'Error getting Hevy status',
        error: publicErrorMessage(error),
      });
    }
  }
);
export default router;
