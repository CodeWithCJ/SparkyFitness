import { resolveMockDataOptions } from '../utils/mockDataOptions.js';
import express from 'express';
import fitbitIntegrationService from '../integrations/fitbit/fitbitService.js';
import fitbitService from '../services/fitbitService.js';
import { log } from '../config/logging.js';
import requireSelfActor from '../middleware/requireSelfMiddleware.js';
import authMiddleware from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import {
  SYNC_ALREADY_RUNNING_RESPONSE,
  startProviderSync,
} from '../services/providerSyncClaim.js';
import { authorizeErrorStatus, publicErrorMessage } from '../utils/errors.js';
import { validateSyncDateRange } from '../utils/syncDateRange.js';
import { OAuthStateError } from '../utils/oauthState.js';
const router = express.Router();
/**
 * @swagger
 * /integrations/fitbit/authorize:
 *   get:
 *     summary: Initiate Fitbit OAuth flow
 *     tags: [External Integrations]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Authorization URL.
 */
router.get(
  '/authorize',
  authMiddleware.authenticate,
  // Self-only: the diary gate resolves to diary_read on GET, which would expose
  // the owner's OAuth client id to a read-only delegate.
  requireSelfActor,
  async (req, res) => {
    try {
      const userId = req.userId;
      const baseUrl =
        process.env.SPARKY_FITNESS_FRONTEND_URL || 'http://localhost:8080';
      const redirectUri = `${baseUrl}/fitbit/callback`;
      const authorizationUrl =
        await fitbitIntegrationService.getAuthorizationUrl(userId, redirectUri);
      res.json({ authUrl: authorizationUrl });
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      log('error', `Error initiating Fitbit authorization: ${error.message}`);
      res.status(authorizeErrorStatus(error)).json({
        message: 'Error initiating Fitbit authorization',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/fitbit/callback:
 *   post:
 *     summary: Handle Fitbit OAuth callback
 *     tags: [External Integrations]
 */
router.post(
  '/callback',
  authMiddleware.authenticate,
  // Self-only: linking from a switched/delegated context would let a delegate
  // attach their own Fitbit account to the owner's row. See ouraRoutes callback.
  requireSelfActor,
  async (req, res) => {
    try {
      const { code, state } = req.body;

      const baseUrl =
        process.env.SPARKY_FITNESS_FRONTEND_URL || 'http://localhost:8080';
      const redirectUri = `${baseUrl}/fitbit/callback`;
      if (!code) {
        return res
          .status(400)
          .json({ message: 'Authorization code not received.' });
      }
      const actorUserId =
        req.originalUserId || req.authenticatedUserId || req.userId;
      const result = await fitbitIntegrationService.exchangeCodeForTokens(
        state,
        code,
        redirectUri,
        actorUserId
      );
      if (result.success) {
        res
          .status(200)
          .json({ message: 'Fitbit account linked successfully.' });
      } else {
        res.status(500).json({ message: 'Failed to connect Fitbit account.' });
      }
    } catch (error) {
      // One opaque 400 for every state failure; the reason stays server-side.
      if (error instanceof OAuthStateError) {
        log('warn', `Fitbit OAuth state rejected (${error.reason}).`);
        return res
          .status(400)
          .json({ message: 'Invalid or expired authorization state.' });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      log('error', `Error handling Fitbit OAuth callback: ${error.message}`);
      res.status(500).json({
        message: 'Error handling Fitbit OAuth callback',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/fitbit/sync:
 *   post:
 *     summary: Manually trigger a Fitbit data sync
 *     tags: [External Integrations]
 */
router.post(
  '/sync',
  authMiddleware.authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res) => {
    try {
      const userId = req.userId;
      const { startDate, endDate } = req.body;

      const rangeCheck = validateSyncDateRange(startDate, endDate, {
        required: false,
      });
      if (!rangeCheck.valid) {
        return res.status(400).json({ message: rangeCheck.error });
      }
      const { dataSource, saveMockData } = await resolveMockDataOptions(
        req.body,
        req.authenticatedUserId
      );
      log(
        'info',
        `[fitbitRoutes] Manual sync triggered for user ${userId}${startDate ? ` from ${startDate}` : ''}${endDate ? ` to ${endDate}` : ''}${dataSource ? ` (Source: ${dataSource})` : ''}`
      );
      const started = await startProviderSync(
        { userId, providerType: 'fitbit' },
        () =>
          fitbitService.syncFitbitData(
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
      await started.running;
      res
        .status(200)
        .json({ message: 'Fitbit data sync completed successfully.' });
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      log('error', `Error initiating manual Fitbit sync: ${error.message}`);
      res.status(500).json({
        message: 'Error initiating manual Fitbit sync',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/fitbit/disconnect:
 *   post:
 *     summary: Disconnect a Fitbit account
 *     tags: [External Integrations]
 */
router.post(
  '/disconnect',
  authMiddleware.authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res) => {
    try {
      const userId = req.userId;
      await fitbitService.disconnectFitbit(userId);
      res
        .status(200)
        .json({ message: 'Fitbit account disconnected successfully.' });
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      log('error', `Error disconnecting Fitbit account: ${error.message}`);
      res.status(500).json({
        message: 'Error disconnecting Fitbit account',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/fitbit/status:
 *   get:
 *     summary: Get Fitbit connection status
 *     tags: [External Integrations]
 */
router.get(
  '/status',
  authMiddleware.authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res) => {
    try {
      const userId = req.userId;
      const status = await fitbitService.getStatus(userId);
      res.status(200).json(status);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      log('error', `Error getting Fitbit status: ${error.message}`);
      res.status(500).json({
        message: 'Error getting Fitbit status',
        error: publicErrorMessage(error),
      });
    }
  }
);
export default router;
