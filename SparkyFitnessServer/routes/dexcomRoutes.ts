import { resolveMockDataOptions } from '../utils/mockDataOptions.js';
import express from 'express';
import dexcomIntegrationService from '../integrations/dexcom/dexcomService.js';
import dexcomService from '../services/dexcomService.js';
import { log } from '../config/logging.js';
import requireSelfActor from '../middleware/requireSelfMiddleware.js';
import authMiddleware from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import {
  CallbackBodySchema,
  SyncBodySchema,
} from '../schemas/dexcomSchemas.js';
import {
  SYNC_ALREADY_RUNNING_RESPONSE,
  startProviderSync,
} from '../services/providerSyncClaim.js';
import { authorizeErrorStatus, publicErrorMessage } from '../utils/errors.js';
import { validateSyncDateRange } from '../utils/syncDateRange.js';
import { OAuthStateError } from '../utils/oauthState.js';
import {
  DexcomLinkSupersededError,
  DexcomReauthRequiredError,
} from '../integrations/dexcom/dexcomService.js';
const router = express.Router();
/**
 * Resolves and validates the canonical Dexcom redirect URI.
 * Normalizes trailing slashes on base URLs and validates client-requested redirect URIs.
 */
export function getDexcomRedirectUri(requestedRedirectUri?: unknown): string {
  const defaultOrigin = (
    process.env.SPARKY_FITNESS_FRONTEND_URL || 'http://localhost:8080'
  ).replace(/\/$/, '');
  const defaultRedirectUri = `${defaultOrigin}/dexcom/callback`;

  if (
    typeof requestedRedirectUri !== 'string' ||
    !requestedRedirectUri.trim()
  ) {
    return defaultRedirectUri;
  }

  try {
    const parsed = new URL(requestedRedirectUri.trim());
    if (parsed.pathname.replace(/\/$/, '') !== '/dexcom/callback') {
      return defaultRedirectUri;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return defaultRedirectUri;
    }

    const trustedOrigins = new Set<string>();
    trustedOrigins.add(defaultOrigin);
    if (process.env.SPARKY_FITNESS_EXTRA_TRUSTED_ORIGINS) {
      process.env.SPARKY_FITNESS_EXTRA_TRUSTED_ORIGINS.split(',')
        .map((o) => o.trim().replace(/\/$/, ''))
        .filter(Boolean)
        .forEach((o) => trustedOrigins.add(o));
    }

    const reqOrigin = parsed.origin.replace(/\/$/, '');
    if (trustedOrigins.has(reqOrigin)) {
      return `${reqOrigin}/dexcom/callback`;
    }

    return defaultRedirectUri;
  } catch {
    return defaultRedirectUri;
  }
}

/**
 * @swagger
 * /integrations/dexcom/authorize:
 *   get:
 *     summary: Initiate Dexcom OAuth flow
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
  // Self-only: a permission gate resolves to read access on GET, which would expose
  // the owner's OAuth client id to a read-only delegate.
  requireSelfActor,
  async (req, res) => {
    try {
      const userId = req.userId;
      const redirectUri = getDexcomRedirectUri(req.query.redirect_uri);
      const authorizationUrl =
        await dexcomIntegrationService.getAuthorizationUrl(userId, redirectUri);
      res.json({ authUrl: authorizationUrl });
    } catch (error) {
      log(
        'error',
        `Error initiating Dexcom authorization: ${(error as Error).message}`
      );
      res.status(authorizeErrorStatus(error)).json({
        message: 'Error initiating Dexcom authorization',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/dexcom/callback:
 *   post:
 *     summary: Handle Dexcom OAuth callback
 *     tags: [External Integrations]
 */
router.post(
  '/callback',
  authMiddleware.authenticate,
  // Linking a provider is self-only: writing the OAuth tokens/identity onto the
  // owner's row from a switched/delegated context would let a delegate attach
  // their own provider account to the owner. requireSelfActor rejects a switched
  // context, matching the /authorize route above.
  requireSelfActor,
  async (req, res) => {
    try {
      const bodyResult = CallbackBodySchema.safeParse(req.body);
      if (!bodyResult.success) {
        return res
          .status(400)
          .json({ message: 'Authorization code not received.' });
      }
      const { code, redirect_uri, state } = bodyResult.data;
      const actorUserId = req.userId;
      const redirectUri = getDexcomRedirectUri(redirect_uri);
      const result = await dexcomIntegrationService.exchangeCodeForTokens(
        state,
        code,
        redirectUri,
        actorUserId
      );
      // The claim predicate already binds the state to this user.
      if (result.ownerUserId !== actorUserId) {
        return res.status(403).json({
          message: 'Forbidden: OAuth state is not bound to this user.',
        });
      }
      if (result.success) {
        res
          .status(200)
          .json({ message: 'Dexcom account linked successfully.' });
      } else {
        res.status(500).json({ message: 'Failed to connect Dexcom account.' });
      }
    } catch (error) {
      if (error instanceof DexcomLinkSupersededError) {
        return res.status(409).json({
          message: error.message,
          code: 'DEXCOM_LINK_SUPERSEDED',
        });
      }
      if (error instanceof OAuthStateError) {
        log('warn', `Dexcom OAuth state rejected (${error.reason}).`);
        // A repeated callback whose state an earlier request already claimed.
        // The code lets the page treat it as "already being linked".
        if (error.reason === 'unknown') {
          return res.status(409).json({
            message: 'This Dexcom authorization has already been used.',
            code: 'DEXCOM_LINK_REPEATED',
          });
        }
        return res
          .status(400)
          .json({ message: 'Invalid or expired authorization state.' });
      }
      log(
        'error',
        `Error handling Dexcom OAuth callback: ${(error as Error).message}`
      );
      res.status(500).json({
        message: 'Error handling Dexcom OAuth callback',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/dexcom/sync:
 *   post:
 *     summary: Manually trigger a Dexcom data sync
 *     tags: [External Integrations]
 */
router.post(
  '/sync',
  authMiddleware.authenticate,
  // The readings land in health_metric_samples, which the check-in permission
  // guards, and the sync writes as the owner, so row security won't stop a
  // delegate who only has the diary.
  checkPermissionMiddleware('checkin'),
  async (req, res) => {
    try {
      const bodyResult = SyncBodySchema.safeParse(req.body);
      if (!bodyResult.success) {
        return res.status(400).json({ message: 'Invalid request body.' });
      }
      const { startDate, endDate } = bodyResult.data;
      const rangeCheck = validateSyncDateRange(startDate, endDate, {
        required: false,
      });
      if (!rangeCheck.valid) {
        return res.status(400).json({ message: rangeCheck.error });
      }
      const { dataSource, saveMockData } = await resolveMockDataOptions(
        bodyResult.data,
        req.authenticatedUserId
      );
      const userId = req.userId;
      log(
        'info',
        `[dexcomRoutes] Manual sync triggered for user ${userId}${startDate ? ` from ${startDate}` : ''}${endDate ? ` to ${endDate}` : ''}${dataSource ? ` (Source: ${dataSource})` : ''}`
      );
      const started = await startProviderSync(
        { userId, providerType: 'dexcom' },
        () =>
          dexcomService.syncDexcomData(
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
      // A failed span is collected rather than thrown, so the readings from
      // the other spans still count; the answer must still say it fell short.
      if (result.failedRequiredFetches.length > 0) {
        res.status(502).json({
          message:
            'Dexcom sync was incomplete: some glucose readings could not be read. Sync again later.',
        });
        return;
      }
      res
        .status(200)
        .json({ message: 'Dexcom data sync completed successfully.' });
    } catch (error) {
      if (error instanceof DexcomReauthRequiredError) {
        res.status(409).json({
          message: error.message,
          code: 'DEXCOM_REAUTH_REQUIRED',
        });
        return;
      }
      log(
        'error',
        `Error initiating manual Dexcom sync: ${(error as Error).message}`
      );
      res.status(500).json({
        message: 'Error initiating manual Dexcom sync',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/dexcom/disconnect:
 *   post:
 *     summary: Disconnect a Dexcom account
 *     tags: [External Integrations]
 */
router.post(
  '/disconnect',
  authMiddleware.authenticate,
  checkPermissionMiddleware('checkin'),
  // Only the owner can link again, so only the owner can unlink.
  requireSelfActor,
  async (req, res) => {
    try {
      const userId = req.userId;
      await dexcomService.disconnectDexcom(userId);
      res
        .status(200)
        .json({ message: 'Dexcom account disconnected successfully.' });
    } catch (error) {
      log(
        'error',
        `Error disconnecting Dexcom account: ${(error as Error).message}`
      );
      res.status(500).json({
        message: 'Error disconnecting Dexcom account',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/dexcom/status:
 *   get:
 *     summary: Get Dexcom connection status
 *     tags: [External Integrations]
 */
router.get(
  '/status',
  authMiddleware.authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res) => {
    try {
      const userId = req.userId;
      const status = await dexcomService.getStatus(userId);
      res.status(200).json(status);
    } catch (error) {
      log('error', `Error getting Dexcom status: ${(error as Error).message}`);
      res.status(500).json({
        message: 'Error getting Dexcom status',
        error: publicErrorMessage(error),
      });
    }
  }
);
export default router;
