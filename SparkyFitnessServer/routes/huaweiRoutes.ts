import { resolveMockDataOptions } from '../utils/mockDataOptions.js';
import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../utils/clientIp.js';
import huaweiIntegrationService from '../integrations/huawei/huaweiService.js';
import huaweiService from '../services/huaweiService.js';
import { log } from '../config/logging.js';
import requireSelfActor from '../middleware/requireSelfMiddleware.js';
import authMiddleware from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import {
  CallbackBodySchema,
  SyncBodySchema,
} from '../schemas/huaweiSchemas.js';
import {
  SYNC_ALREADY_RUNNING_RESPONSE,
  startProviderSync,
} from '../services/providerSyncClaim.js';
import { authorizeErrorStatus, publicErrorMessage } from '../utils/errors.js';
import { validateSyncDateRange } from '../utils/syncDateRange.js';
import { OAuthStateError } from '../utils/oauthState.js';
const router = express.Router();
router.use(
  rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
  })
);
/**
 * Resolves and validates the canonical Huawei Health redirect URI.
 * Normalizes trailing slashes on base URLs and validates client-requested redirect URIs.
 */
export function getHuaweiRedirectUri(requestedRedirectUri?: unknown): string {
  const defaultOrigin = (
    process.env.SPARKY_FITNESS_FRONTEND_URL || 'http://localhost:8080'
  ).replace(/\/$/, '');
  const defaultRedirectUri = `${defaultOrigin}/huawei/callback`;

  if (
    typeof requestedRedirectUri !== 'string' ||
    !requestedRedirectUri.trim()
  ) {
    return defaultRedirectUri;
  }

  try {
    const parsed = new URL(requestedRedirectUri.trim());
    if (parsed.pathname.replace(/\/$/, '') !== '/huawei/callback') {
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
      return `${reqOrigin}/huawei/callback`;
    }

    return defaultRedirectUri;
  } catch {
    return defaultRedirectUri;
  }
}

/**
 * @swagger
 * /integrations/huawei/authorize:
 *   get:
 *     summary: Initiate Huawei Health OAuth flow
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
      const redirectUri = getHuaweiRedirectUri(req.query.redirect_uri);
      const authorizationUrl =
        await huaweiIntegrationService.getAuthorizationUrl(userId, redirectUri);
      res.json({ authUrl: authorizationUrl });
    } catch (error) {
      log(
        'error',
        `Error initiating Huawei Health authorization: ${(error as Error).message}`
      );
      res.status(authorizeErrorStatus(error)).json({
        message: 'Error initiating Huawei Health authorization',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/huawei/callback:
 *   post:
 *     summary: Handle Huawei Health OAuth callback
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
      const { code, state, redirect_uri } = bodyResult.data;
      const redirectUri = getHuaweiRedirectUri(redirect_uri);
      const actorUserId =
        req.originalUserId || req.authenticatedUserId || req.userId;
      const result = await huaweiIntegrationService.exchangeCodeForTokens(
        state,
        code,
        redirectUri,
        actorUserId
      );
      if (result.success) {
        res
          .status(200)
          .json({ message: 'Huawei Health account linked successfully.' });
      } else {
        res
          .status(500)
          .json({ message: 'Failed to connect Huawei Health account.' });
      }
    } catch (error) {
      // One opaque 400 for every state failure; the reason stays server-side.
      if (error instanceof OAuthStateError) {
        log('warn', `Huawei Health OAuth state rejected (${error.reason}).`);
        return res
          .status(400)
          .json({ message: 'Invalid or expired authorization state.' });
      }
      log(
        'error',
        `Error handling Huawei Health OAuth callback: ${(error as Error).message}`
      );
      res.status(500).json({
        message: 'Error handling Huawei Health OAuth callback',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/huawei/sync:
 *   post:
 *     summary: Manually trigger a Huawei Health data sync
 *     tags: [External Integrations]
 */
router.post(
  '/sync',
  authMiddleware.authenticate,
  checkPermissionMiddleware('diary'),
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
        `[huaweiRoutes] Manual sync triggered for user ${userId}${startDate ? ` from ${startDate}` : ''}${endDate ? ` to ${endDate}` : ''}${dataSource ? ` (Source: ${dataSource})` : ''}`
      );
      const started = await startProviderSync(
        { userId, providerType: 'huawei' },
        () =>
          huaweiService.syncHuaweiData(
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
      if (
        result.failedRequiredFetches.length > 0 ||
        result.workoutsFailed > 0
      ) {
        res.status(502).json({
          message:
            'Huawei Health sync was incomplete: some data could not be read or saved. Sync again later.',
        });
        return;
      }
      res
        .status(200)
        .json({ message: 'Huawei Health data sync completed successfully.' });
    } catch (error) {
      log(
        'error',
        `Error initiating manual Huawei Health sync: ${(error as Error).message}`
      );
      res.status(500).json({
        message: 'Error initiating manual Huawei Health sync',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/huawei/disconnect:
 *   post:
 *     summary: Disconnect a Huawei Health account
 *     tags: [External Integrations]
 */
router.post(
  '/disconnect',
  authMiddleware.authenticate,
  checkPermissionMiddleware('diary'),
  // Only the owner can link again, so only the owner can unlink.
  requireSelfActor,
  async (req, res) => {
    try {
      const userId = req.userId;
      await huaweiService.disconnectHuawei(userId);
      res
        .status(200)
        .json({ message: 'Huawei Health account disconnected successfully.' });
    } catch (error) {
      log(
        'error',
        `Error disconnecting Huawei Health account: ${(error as Error).message}`
      );
      res.status(500).json({
        message: 'Error disconnecting Huawei Health account',
        error: publicErrorMessage(error),
      });
    }
  }
);
/**
 * @swagger
 * /integrations/huawei/status:
 *   get:
 *     summary: Get Huawei Health connection status
 *     tags: [External Integrations]
 */
router.get(
  '/status',
  authMiddleware.authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res) => {
    try {
      const userId = req.userId;
      const status = await huaweiService.getStatus(userId);
      res.status(200).json(status);
    } catch (error) {
      log(
        'error',
        `Error getting Huawei Health status: ${(error as Error).message}`
      );
      res.status(500).json({
        message: 'Error getting Huawei Health status',
        error: publicErrorMessage(error),
      });
    }
  }
);
export default router;
