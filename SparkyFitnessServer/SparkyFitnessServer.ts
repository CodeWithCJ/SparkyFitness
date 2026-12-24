import path from 'path';
import { emailLoginGuard } from './middleware/emailLoginGuard.js';
import { passkeyLoginGuard } from './middleware/passkeyLoginGuard.js';
import { magicLinkLoginGuard } from './middleware/magicLinkLoginGuard.js';
import { restoreWriteFence } from './middleware/restoreWriteFence.js';
import { blsImportJsonTooLarge } from './middleware/blsImportRequestLimit.js';
import { UPLOAD_STAGING_DIR, isSafePathSegment } from './utils/uploadsPath.js';

import fs from 'fs';
import type { ServerResponse } from 'http';
import express from 'express';
// @ts-expect-error TS7016
import cors from 'cors';
// @ts-expect-error TS7016
import cookieParser from 'cookie-parser';
import { bridgeBearerAuthHeader } from './utils/bearerAuthBridge.js';
import { endPool } from './db/poolManager.js';
import { installShutdownHandlers } from './utils/gracefulShutdown.js';
import { watchAuthSchema } from './utils/authSchemaWatch.js';
import { log } from './config/logging.js';
import { authenticate, authenticateMcp } from './middleware/authMiddleware.js';
import { isApiKeyAuthRouteBlocked } from './middleware/readOnlyApiKeyGuard.js';
import {
  adminAuthRouteNeedsMfaEnrolment,
  isBetterAuthAdminRoute,
} from './middleware/adminAuthMfaGate.js';
import { MFA_ENROLLMENT_REQUIRED_CODE } from '@workspace/shared';
import { canonicalAuthPath } from './utils/canonicalAuthPath.js';
import { requestLogger } from './middleware/requestLogger.js';
import { applySignOutCookieCleanup } from './middleware/signOutCookieCleanup.js';
import {
  createMcpOAuthAuthGate,
  interceptMcpOAuthAuthRequest,
} from './middleware/mcpOAuthAuthInterceptor.js';
import {
  isDemoMode,
  isDemoEmail,
  isDemoPasswordResetToken,
  isDemoRestrictedAuthPath,
  getDemoEmail,
  demoRestrictionGuard,
} from './middleware/demoGuardMiddleware.js';
import {
  seedDemoUser,
  purgeDemoUserIfExists,
} from './services/demoSeedService.js';
import { fromNodeHeaders } from 'better-auth/node';
import foodRoutes from './routes/foodRoutes.js';
import favoritesRoutes from './routes/favoritesRoutes.js';
// @ts-expect-error TS1192
import v2FoodRoutes from './routes/v2/foodRoutes.js';
// @ts-expect-error TS1192
import v2ExerciseEntryRoutes from './routes/v2/exerciseEntryRoutes.js';
// @ts-expect-error TS1192
import v2ExerciseRoutes from './routes/v2/exerciseRoutes.js';
import workoutCoachingRoutesV2 from './routes/v2/workoutCoachingRoutes.js';
import workoutPresetRoutesV2 from './routes/v2/workoutPresetRoutes.js';
import mealRoutes from './routes/mealRoutes.js';
import foodEntryRoutes from './routes/foodEntryRoutes.js';
import mealCopyRoutes from './routes/v2/mealCopyRoutes.js';
import foodEntryMealRoutes from './routes/foodEntryMealRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import preferenceRoutes from './routes/preferenceRoutes.js';
import dashboardLayoutRoutes from './routes/dashboardLayoutRoutes.js';
import nutrientDisplayPreferenceRoutes from './routes/nutrientDisplayPreferenceRoutes.js';
import nutrientGoalPreferenceRoutes from './routes/nutrientGoalPreferenceRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import foodAssistantRoutes from './routes/v2/foodAssistantRoutes.js';
import measurementRoutes from './routes/measurementRoutes.js';
import checkInPhotoRoutes from './routes/checkInPhotoRoutes.js';
import goalRoutes from './routes/goalRoutes.js';
import goalPresetRoutes from './routes/goalPresetRoutes.js';
// @ts-expect-error TS1192
import goalPresetRoutesV2 from './routes/v2/goalPresetRoutes.js';
import weeklyGoalPlanRoutes from './routes/weeklyGoalPlanRoutes.js';
import mealPlanTemplateRoutes from './routes/mealPlanTemplateRoutes.js';
import exerciseRoutes from './routes/exerciseRoutes.js';
import exerciseEntryRoutes from './routes/exerciseEntryRoutes.js';
import exercisePresetEntryRoutes from './routes/exercisePresetEntryRoutes.js';
import exerciseStatsRoutes from './routes/exerciseStatsRoutes.js';
import freeExerciseDBRoutes from './routes/freeExerciseDBRoutes.js';
import healthDataRoutes from './integrations/healthData/healthDataRoutes.js';
import sleepRoutes from './routes/sleepRoutes.js';
import sleepScienceRoutes from './routes/sleepScienceRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import externalProviderRoutes from './routes/externalProviderRoutes.js';
import syncedDataRoutes from './routes/syncedDataRoutes.js';
import garminRoutes from './routes/garminRoutes.js';
import withingsRoutes from './routes/withingsRoutes.js';
import withingsDataRoutes from './routes/withingsDataRoutes.js';
import fitbitRoutes from './routes/fitbitRoutes.js';
import ouraRoutes from './routes/ouraRoutes.js';
import huaweiRoutes from './routes/huaweiRoutes.js';
import googleHealthRoutes from './routes/googleHealthRoutes.js';
import polarRoutes from './routes/polarRoutes.js';
import corosRoutes from './routes/corosRoutes.js';
import stravaRoutes from './routes/stravaRoutes.js';
import hevyRoutes from './routes/hevyRoutes.js';
import liftosaurRoutes from './routes/liftosaurRoutes.js';
import intervalsRoutes from './routes/intervalsRoutes.js';
import zeppBridgeRoutes from './routes/zeppBridgeRoutes.js';
import moodRoutes from './routes/moodRoutes.js';
import fastingRoutes from './routes/fastingRoutes.js';
import adaptiveTdeeRoutes from './routes/adaptiveTdeeRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import adminCustomFoodSourceRoutes from './routes/adminCustomFoodSourceRoutes.js';
import globalSettingsRoutes from './routes/globalSettingsRoutes.js';
import versionRoutes from './routes/versionRoutes.js';
import announcementRoutes from './routes/announcementRoutes.js';
import onboardingRoutes from './routes/onboardingRoutes.js';
import customNutrientRoutes from './routes/customNutrientRoutes.js';
import aiUnitConversionRoutes from './routes/aiUnitConversionRoutes.js';
import allergenPreferenceRoutes from './routes/allergenPreferenceRoutes.js';
import waterContainerRoutes from './routes/waterContainerRoutes.js';
import waterIntakeRoutesV2 from './routes/v2/waterIntakeRoutes.js';
import medicationRoutesV2 from './routes/v2/medicationRoutes.js';
import symptomRoutesV2 from './routes/v2/symptomRoutes.js';
import cycleRoutesV2 from './routes/v2/cycleRoutes.js';
import pregnancyRoutesV2 from './routes/v2/pregnancyRoutes.js';
import reportRoutesV2 from './routes/v2/reportRoutes.js';
import nutritionKineticsRoutesV2 from './routes/v2/nutritionKineticsRoutes.js';
import mindfulnessRoutesV2 from './routes/v2/mindfulnessRoutes.js';
import oralCareRoutesV2 from './routes/v2/oralCareRoutes.js';
import labResultRoutesV2 from './routes/v2/labResultRoutes.js';
import labReportRoutesV2 from './routes/v2/labReportRoutes.js';
import immunizationRoutesV2 from './routes/v2/immunizationRoutes.js';
import heartRateZoneRoutesV2 from './routes/v2/heartRateZoneRoutes.js';
import recipeImportRoutesV2 from './routes/v2/recipeImportRoutes.js';
import foodProviderImageRoutesV2 from './routes/v2/foodProviderImageRoutes.js';
import clinicalRecordRoutesV2 from './routes/v2/clinicalRecordRoutes.js';
import runProgramRoutesV2 from './routes/v2/runProgramRoutes.js';
import fitnessTestRoutesV2 from './routes/v2/fitnessTestRoutes.js';
import runGoalRoutesV2 from './routes/v2/runGoalRoutes.js';
import workoutSplitRoutesV2 from './routes/v2/workoutSplitRoutes.js';
import workoutProgramRoutesV2 from './routes/v2/workoutProgramRoutes.js';
import shoppingListRoutesV2 from './routes/v2/shoppingListRoutes.js';
import coachRoutesV2 from './routes/v2/coachRoutes.js';
import shoeRoutesV2 from './routes/v2/shoeRoutes.js';
import bikeRoutesV2 from './routes/v2/bikeRoutes.js';
import gymMachineRoutesV2 from './routes/v2/gymMachineRoutes.js';
import plateInventoryRoutesV2 from './routes/v2/plateInventoryRoutes.js';
import weatherRoutesV2 from './routes/v2/weatherRoutes.js';
import customReportRoutesV2 from './routes/v2/customReportRoutes.js';
import webhookRoutesV2 from './routes/v2/webhookRoutes.js';
import actionTagRoutesV2 from './routes/v2/actionTagRoutes.js';
import routeRoutesV2 from './routes/v2/routeRoutes.js';
import challengeRoutesV2 from './routes/v2/challengeRoutes.js';
import dailyCompletenessRoutesV2 from './routes/v2/dailyCompletenessRoutes.js';
import journalRoutesV2 from './routes/v2/journalRoutes.js';
import backupRoutes from './routes/backupRoutes.js';
import errorHandler from './middleware/errorHandler.js';
import reviewRoutes from './routes/reviewRoutes.js';
import { scheduleBackgroundJobs } from './services/backgroundJobScheduler.js';
// @ts-expect-error TS1192
import dailySummaryRoutes from './routes/dailySummaryRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import mealTypeRoutes from './routes/mealTypeRoutes.js';
// @ts-expect-error TS7016
import swaggerUi from 'swagger-ui-express';
import redoc from 'redoc-express';
import swaggerSpecs from './config/swagger.js';
import {
  createCorsOriginChecker,
  CORS_ALLOWED_HEADERS,
} from './utils/corsHelper.js';
import authModule from './auth.js';
import { toNodeHandler } from 'better-auth/node';
import freeExerciseDBService from './integrations/freeexercisedb/FreeExerciseDBService.js';
import { downloadImage } from './utils/imageDownloader.js';
import authRoutes from './routes/authRoutes.js';
import mcpRoutes from './routes/mcpRoutes.js';
import currentCredentialRoutes from './routes/auth/currentCredentialRoutes.js';
import identityRoutes from './routes/identityRoutes.js';
import oidcSettingsRoutes from './routes/oidcSettingsRoutes.js';
import adminAuthRoutes from './routes/adminAuthRoutes.js';
import workoutPresetRoutes from './routes/workoutPresetRoutes.js';
import workoutPlanTemplateRoutes from './routes/workoutPlanTemplateRoutes.js';
import { upsertEnvOidcProvider } from './utils/oidcEnvConfig.js';
import userRepository from './models/userRepository.js';
import genericHealthRoutes from './routes/genericHealthRoutes.js';
import { revokeOAuthAuthorization } from './models/oauthClientRepository.js';

import { clientIpMiddleware } from './utils/clientIp.js';
import ipaddr from 'ipaddr.js';

import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// How many proxies sit in front of the app, deciding which X-Forwarded-For
// entry Express reports as req.ip. The default of 1 covers the bundled setup,
// where only the frontend container's nginx is in front. Add a hop for each
// extra proxy (reverse proxy, tunnel connector, load balancer) or req.ip will
// resolve to an internal address shared by every visitor.
// Alternatively, SPARKY_FITNESS_TRUSTED_PROXIES can specify explicit CIDR blocks / IPs.
const trustedProxiesEnv = process.env.SPARKY_FITNESS_TRUSTED_PROXIES?.trim();
const trustedProxyHops = Number.parseInt(
  process.env.SPARKY_FITNESS_TRUSTED_PROXY_HOPS ?? '',
  10
);
if (trustedProxiesEnv) {
  const rawProxies = trustedProxiesEnv
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const validProxies = rawProxies.filter((p) => {
    if (ipaddr.isValid(p)) return true;
    try {
      ipaddr.parseCIDR(p);
      return true;
    } catch {
      console.warn(
        `[WARN] Skipping invalid SPARKY_FITNESS_TRUSTED_PROXIES entry: "${p}"`
      );
      return false;
    }
  });
  if (validProxies.length > 0) {
    app.set('trust proxy', validProxies);
  } else {
    console.warn(
      '[WARN] No valid CIDRs/IPs found in SPARKY_FITNESS_TRUSTED_PROXIES. Falling back to hop count.'
    );
    app.set(
      'trust proxy',
      Number.isInteger(trustedProxyHops) && trustedProxyHops >= 0
        ? trustedProxyHops
        : 1
    );
  }
} else {
  app.set(
    'trust proxy',
    Number.isInteger(trustedProxyHops) && trustedProxyHops >= 0
      ? trustedProxyHops
      : 1
  );
}
// 304s from ETag revalidation break the iOS mobile app (#1353).
app.set('etag', false);

// Inject the canonical client IP into x-client-ip for Better Auth and downstream
// handlers. Express computes req.ip using the 'trust proxy' configuration above
// (or getClientIp resolves it from SPARKY_FITNESS_REAL_IP_HEADER).
// Setting req.headers['x-client-ip'] ensures Better Auth can accurately identify
// the real client IP behind reverse proxy chains instead of rejecting multi-hop
// X-Forwarded-For headers and falling back to a shared rate-limit bucket.
// Any client-supplied x-client-ip header is overwritten to prevent spoofing.
app.use(clientIpMiddleware);
const PORT = process.env.SPARKY_FITNESS_SERVER_PORT || 3010;
console.log(
  `DEBUG: SPARKY_FITNESS_FRONTEND_URL is: ${process.env.SPARKY_FITNESS_FRONTEND_URL}`
);
const allowPrivateNetworks = process.env.ALLOW_PRIVATE_NETWORK_CORS === 'true';
if (allowPrivateNetworks) {
  console.warn(
    '[SECURITY] Private network CORS is ENABLED. Ensure this is only on self-hosted/private networks.'
  );
}
// Use cors middleware to allow requests from your frontend (and optionally private networks)
// Use cors middleware with dynamic configuration to allow Referer fallback (essential for HTTP IPs)
app.use(
  // @ts-expect-error TS7006
  cors((req, callback) => {
    const originChecker = createCorsOriginChecker(
      process.env.SPARKY_FITNESS_FRONTEND_URL || 'http://localhost:8080',
      allowPrivateNetworks,
      process.env.SPARKY_FITNESS_EXTRA_TRUSTED_ORIGINS
    );
    const origin = req.header('Origin');
    originChecker(
      origin,
      // @ts-expect-error TS7006
      (_err, allowed) => {
        callback(null, {
          origin: allowed,
          methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
          allowedHeaders: CORS_ALLOWED_HEADERS,
          exposedHeaders: ['mcp-session-id', 'www-authenticate'],
          credentials: true,
          maxAge: 86400,
        });
      },
      req
    );
  })
);
// Before every route, /mcp and Better Auth included; after CORS so a browser
// can read the 503.
app.use(restoreWriteFence);
// OAuth discovery is top-level even though Better Auth itself is mounted under
// /api/auth. Hosted MCP clients probe both the origin and resource-specific
// forms. Keep the explicit allowlist so unrelated /.well-known routes (such as
// ACME challenges) are untouched. When the admin feature switch is off these
// probes retain the old 404 behavior, preserving API-key-only deployments.
app.use(async (req, res, next) => {
  const metadataKind = classifyMcpOAuthMetadataPath(req.path);
  if (metadataKind === null) return next();
  const oauthEnabled =
    metadataKind === 'unsupported-oidc' ? false : await isMcpOAuthEnabled();
  if (
    shouldReturnMcpOAuthMetadataNotFound(
      req.path,
      oauthEnabled,
      getMcpOAuthAvailability().available
    )
  ) {
    return res.status(404).json({ error: 'not_found' });
  }

  // Delegate to the plugin's canonical metadata endpoints rather than
  // duplicating its advertised capabilities. MCP clients commonly probe the
  // public root aliases served above, while Better Auth uses the
  // issuer/resource-specific RFC forms internally.
  const { auth } = authModule;
  const internalMetadataUrl = new URL(
    metadataKind === 'resource'
      ? '/.well-known/oauth-protected-resource/mcp'
      : '/.well-known/oauth-authorization-server/api/auth',
    getPublicOrigin()
  );
  const metadataResponse = await auth.handler(
    new globalThis.Request(internalMetadataUrl, {
      method: req.method,
      headers: fromNodeHeaders(req.headers),
    })
  );
  metadataResponse.headers.forEach((value, name) => {
    res.setHeader(name, value);
  });
  res.status(metadataResponse.status);
  if (req.method === 'HEAD' || !metadataResponse.body) return res.end();
  return res.send(Buffer.from(await metadataResponse.arrayBuffer()));
});
// External MCP endpoint — a self-contained chain mounted top-level (not /api)
// to skip the /api/auth interceptor and cache-control middleware. It sits
// before the global parser so its route-local parser wins (the global
// parser would set req._body first and no-op the local one). cookieParser is
// local because the global one also runs after the global parser, and
// authenticate reads req.cookies. requestLogger is local because the global
// one also runs after this mount, so /mcp requests would never reach it.
app.use(
  '/mcp',
  requestLogger({ logCompletion: true }),
  express.json({ limit: isDemoMode() ? '1mb' : '50mb' }),
  cookieParser(),
  authenticateMcp,
  // /mcp mounts ahead of the global route table, so it needs the demo guard
  // explicitly — the app-level one below never sees these requests.
  demoRestrictionGuard,
  mcpRoutes
);
// The BLS import route is the one /api/ path the proxy lets take a large body
// (an uploaded archive, docker/nginx.conf), and its only JSON body is the
// language choice. This parser runs before authentication like every one here, so it
// is capped far below the global limit and mounted first: a body it accepts is
// marked as parsed and the global parser skips it, and one over the cap is
// refused (413) before anything is buffered. Multipart uploads are not JSON
// and pass through untouched.
app.use('/api/foods/bls/bulk-import', express.json({ limit: '64kb' }));
// An oversized body is answered with a message about this route, not the
// shared handler's image-size one.
app.use('/api/foods/bls/bulk-import', blsImportJsonTooLarge);
// Middleware to parse JSON bodies for all incoming requests
// Increased limit to 50mb to accommodate image uploads. A public demo instance
// takes a much lower cap: the routes that need the headroom (image analysis,
// uploads, FIT import) are blocked for the demo account anyway, and a 50mb
// parse per request is a cheap way for an anonymous visitor to burn memory.
app.use(express.json({ limit: isDemoMode() ? '1mb' : '50mb' }));
app.use(cookieParser());
// --- Better Auth Mounting Logic (Moved to after migrations) ---
let syncTrustedProviders: typeof authModule.syncTrustedProviders | undefined;
let betterAuthHandlerInstance: ReturnType<typeof toNodeHandler> | null = null;
const mountBetterAuth = () => {
  try {
    console.log('[AUTH] Starting Better Auth mounting phase...');
    const { auth } = authModule;
    syncTrustedProviders = authModule.syncTrustedProviders;
    betterAuthHandlerInstance = toNodeHandler(auth);
    console.log('[AUTH] Better Auth handler successfully mounted.');
  } catch (error) {
    console.error('[AUTH FATAL] Initialization failed:', error);
    throw error; // Propagate to block startup if auth fails
  }
};
app.use(emailLoginGuard);
app.use(passkeyLoginGuard);
app.use(magicLinkLoginGuard);
app.use(
  createMcpOAuthAuthGate({
    isAuthHandlerMounted: () => betterAuthHandlerInstance !== null,
    isOAuthEnabled: isMcpOAuthEnabled,
    isOAuthAvailable: () => getMcpOAuthAvailability().available,
  })
);
// Catch ALL requests starting with /api/auth early.
app.use(async (req, res, next) => {
  if (req.originalUrl.startsWith('/api/auth') && betterAuthHandlerInstance) {
    const normalizedAuthPath = req.path.replace(/\/+$/, '');
    // Route decisions below use the path as Better Auth will resolve it, not
    // the raw one a dot-segment URL could dodge.
    const canonicalPath = canonicalAuthPath(
      req.originalUrl.split('?')[0] ?? req.path
    );

    // 1. Skip interceptor for discovery routes - let them fall through to authRoutes.js
    const isDiscovery =
      normalizedAuthPath === '/api/auth/settings' ||
      normalizedAuthPath === '/api/auth/mfa-factors' ||
      normalizedAuthPath === '/api/auth/demo-login' ||
      normalizedAuthPath === '/api/auth/oauth-consent-details' ||
      normalizedAuthPath.startsWith('/api/auth/web-login');
    if (isDiscovery) {
      return next();
    }

    if (isDemoMode()) {
      // Prefix matches throughout: exact equality misses trailing-slash and
      // sub-path variants that Better Auth still routes.
      const isRestrictedAuthPath =
        canonicalPath === null || isDemoRestrictedAuthPath(canonicalPath);

      // API keys are read-only for the sandbox rather than invisible: minting
      // one would outlive the daily reset, but listing the account's own keys
      // gives away nothing (Better Auth returns the key itself only at
      // creation) and blocking the read just makes the settings screen throw.
      const isApiKeyPath =
        canonicalPath === '/api/auth/api-key' ||
        !!canonicalPath?.startsWith('/api/auth/api-key/');
      const isRestrictedApiKeyPath =
        isApiKeyPath && req.method.toUpperCase() !== 'GET';

      // Password-recovery endpoints are unauthenticated, so there is no session
      // to match on — identify the account from the request itself, or the demo
      // credential could be reset out from under the sandbox.
      //
      // The two request endpoints name it by address. `/reset-password` does
      // not: it carries `{ newPassword, token }`, so the account has to be
      // resolved from the token, which Better Auth accepts in either the body
      // or the query string.
      const recoveryPrefixes = [
        '/api/auth/forget-password',
        '/api/auth/request-password-reset',
        '/api/auth/reset-password',
      ];
      const isRecoveryPath = recoveryPrefixes.some(
        (prefix) =>
          canonicalPath === prefix || !!canonicalPath?.startsWith(prefix + '/')
      );
      if (
        isRecoveryPath &&
        (isDemoEmail(req.body?.email) ||
          (await isDemoPasswordResetToken(
            // `||`, not `??`: Better Auth resolves the token as
            // `ctx.body.token || ctx.query?.token`, so an empty body token still
            // falls through to the query string there and must here too.
            req.body?.token || req.query?.token
          )))
      ) {
        log(
          'warn',
          `[DEMO GUARD] Blocked password recovery on ${req.method} ${req.path} for the demo account`
        );
        return res.status(403).json({
          error:
            'This action is disabled on the demo account to keep the instance available for everyone.',
          code: 'DEMO_ACTION_RESTRICTED',
        });
      }

      if (isRestrictedAuthPath || isRestrictedApiKeyPath) {
        try {
          const { auth } = authModule;
          const session = await auth.api.getSession({
            headers: fromNodeHeaders(req.headers),
          });
          if (session?.user && isDemoEmail(session.user.email)) {
            log(
              'warn',
              `[DEMO GUARD] Blocked Better Auth mutation on ${req.method} ${req.path} for demo user`
            );
            return res.status(403).json({
              error:
                'This action is disabled on the demo account to keep the instance available for everyone.',
              code: 'DEMO_ACTION_RESTRICTED',
            });
          }
        } catch {
          // If session retrieval fails, fall through
        }
      }
    }

    // Translate Bearer token to cookie / x-api-key before passing to the Better
    // Auth handler. This resolves compatibility issues with Buffer secrets in
    // @better-auth/utils/hmac and is shared with middleware/authMiddleware.ts via
    // bridgeBearerAuthHeader so the two paths can't drift.
    try {
      await bridgeBearerAuthHeader(req);
    } catch (e) {
      log(
        'error',
        `Failed to bridge Bearer auth header in early interceptor: ${e}`
      );
    }

    // API keys of any scope must not reach Better Auth's account-level
    // mutations, passkey registration, or admin routes. These routes never
    // pass through `authenticate`, so check here.
    if (isApiKeyAuthRouteBlocked(req)) {
      log(
        'warn',
        `[AUTH HANDLER] API key refused for ${req.method} ${req.path}`
      );
      return res
        .status(403)
        .json({ error: 'API keys cannot perform account-level actions.' });
    }

    // Better Auth's admin routes never pass through `authenticate`, so the
    // "Enforce MFA" rule is applied here for them.
    if (isBetterAuthAdminRoute(req.originalUrl.split('?')[0] ?? req.path)) {
      try {
        const { auth } = authModule;
        const session = await auth.api.getSession({
          headers: fromNodeHeaders(req.headers),
        });
        if (await adminAuthRouteNeedsMfaEnrolment(session)) {
          return res.status(403).json({
            error:
              'Two-step sign-in is required on this server. Set it up to continue.',
            code: MFA_ENROLLMENT_REQUIRED_CODE,
          });
        }
      } catch (error) {
        log(
          'error',
          'Could not check the MFA requirement for an admin route:',
          error
        );
        res.set('Retry-After', '5');
        return res
          .status(503)
          .json({ error: 'Authentication is temporarily unavailable.' });
      }
    }

    const handledMcpOAuthRequest = await interceptMcpOAuthAuthRequest(
      req,
      res,
      {
        getSessionUserId: async () => {
          try {
            const { auth } = authModule;
            const session = await auth.api.getSession({
              headers: fromNodeHeaders(req.headers),
            });
            return session?.user?.id ?? null;
          } catch {
            return null;
          }
        },
        revokeAuthorization: revokeOAuthAuthorization,
        getAllowedRedirectUris: getMcpOAuthAllowedRedirectUris,
      }
    );
    if (handledMcpOAuthRequest) return;

    // 2. Manual Sign-Out Cleanup: preserve sparky_active_user_id delete
    // cookie across Better Auth's own Set-Cookie writes.
    if (req.method === 'POST' && req.path === '/api/auth/sign-out') {
      console.log(
        '[AUTH HANDLER] Manual Cleanup: Clearing sparky_active_user_id on logout'
      );
      applySignOutCookieCleanup(res, req.secure);
    }
    log(
      'debug',
      `[AUTH HANDLER] Intercepted request: ${req.method} ${req.originalUrl}`
    );
    return betterAuthHandlerInstance(req, res);
  }
  next();
});
// Log all incoming requests - AFTER auth to see what falls through
app.use(requestLogger());
// Serve static files from the 'uploads' directory
const UPLOADS_BASE_DIR = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY)
  : path.join(__dirname, 'uploads');

console.log('SparkyFitnessServer UPLOADS_BASE_DIR:', UPLOADS_BASE_DIR);
// Mount at both paths for compatibility during transition.
// Disable etag/lastModified — iOS CFNetwork mis-handles the resulting 304s
// on freshly uploaded images (#1353). Filenames embed Date.now() so URLs
// are already effectively immutable; maxAge + immutable lets clients cache
// by URL without ever revalidating (no validators exist, so a stale entry
// means a full re-download, never a 304).
// Harden how stored uploads are served: `X-Content-Type-Options: nosniff` pins
// each file to its declared type, and `Content-Disposition: attachment` is
// defense-in-depth so a stored file can't render inline in our origin on direct
// navigation (ignored for <img>/subresource loads, so it doesn't affect how the
// app displays these images). express.static reads `setHeaders`; res.sendFile
// (the on-demand route below) reads `headers`.
const uploadsSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Disposition': 'attachment',
};
const uploadsStaticOptions = {
  etag: false,
  lastModified: false,
  maxAge: '7d',
  immutable: true,
  setHeaders: (res: ServerResponse) => {
    for (const [name, value] of Object.entries(uploadsSecurityHeaders)) {
      res.setHeader(name, value);
    }
  },
  headers: uploadsSecurityHeaders,
};
// Check-in progress photos and pregnancy bump photos are sensitive. Block
// direct access via the public static mounts so they can only be reached
// through their authenticated, ownership-checked routes:
//   GET /api/measurements/check-in-photos/file/:id   (check-in)
//   GET /api/v2/pregnancy/photos/file/:id            (pregnancy)
// Journal pictures are served only by GET /api/v2/journal/photos/file/:id.
// Check-in is delegatable via the 'checkin' permission; pregnancy is
// owner-only reproductive-health data and is never shared or delegated, so its
// route deliberately carries no permission middleware.
// 404 (not 403) so we don't confirm whether a given path exists.
// This block MUST stay above the express.static mounts below — moving it after
// them silently re-exposes every file. tests/uploadsStaticMount.test.ts guards
// both the behavior and the source ordering.
const SENSITIVE_UPLOAD_SUBTREES = new Set([
  'check-in',
  'journal',
  'pregnancy',
  'symptoms',
]);
app.use(['/uploads', '/api/uploads'], (req, res, next) => {
  // Match the path the way serve-static resolves it, not the way it was
  // written: a prefix test against the raw URL would not account for percent-
  // encoded separators or `..` segments, which serve-static decodes and
  // normalizes before it looks for a file. So decode once (as it does),
  // normalize, and test the resulting first segment.
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    // Malformed percent-encoding never reaches a real file.
    res.status(400).end();
    return;
  }
  const normalized = path.posix.normalize(decodedPath.replace(/\\/g, '/'));
  // Win32 / NTFS drops trailing dots and spaces from every path component, so
  // 'journal.' and 'journal ' open the real 'journal' directory. Trim the first
  // segment before matching, and lowercase because Express routing and
  // macOS/Windows filesystems are case-insensitive.
  const firstSegment = normalized
    .split('/')
    .filter(Boolean)[0]
    ?.replace(/[. ]+$/, '')
    .toLowerCase();
  // Request and restore staging (including a restore's kept copy of every
  // subtree above) is never served.
  if (
    firstSegment &&
    (SENSITIVE_UPLOAD_SUBTREES.has(firstSegment) ||
      firstSegment === UPLOAD_STAGING_DIR)
  ) {
    res.status(404).end();
    return;
  }
  next();
});
app.use('/api/uploads', express.static(UPLOADS_BASE_DIR, uploadsStaticOptions));
app.use('/uploads', express.static(UPLOADS_BASE_DIR, uploadsStaticOptions));
// Mounted after uploads so static image Cache-Control isn't clobbered.
// Skip /api/uploads so the on-demand image route (which falls through static
// on first download) doesn't get no-store applied to immutable image URLs.
app.use('/api', (req, res, next) => {
  if (!req.originalUrl.startsWith('/api/uploads')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});
// On-demand image serving route
/**
 * @swagger
 * /uploads/exercises/{exerciseId}/{imageFileName}:
 *   get:
 *     summary: serve exercise images
 *     tags: [Utility]
 *     parameters:
 *       - in: path
 *         name: exerciseId
 *         required: true
 *         schema:
 *           type: string
 *         description: The ID of the exercise.
 *       - in: path
 *         name: imageFileName
 *         required: true
 *         schema:
 *           type: string
 *         description: The filename of the image.
 *     responses:
 *       200:
 *         description: The image file.
 *         content:
 *           image/*:
 *             schema:
 *               type: string
 *               format: binary
 *       404:
 *         description: Image not found.
 *       500:
 *         description: Server error.
 */
app.get(
  [
    '/api/uploads/exercises/:exerciseId/:imageFileName',
    '/uploads/exercises/:exerciseId/:imageFileName',
  ],
  async (req, res, _next) => {
    const { exerciseId, imageFileName } = req.params;
    // This route is public, and Express decodes %2F into '/', so both parts
    // are refused unless each is one plain name. Otherwise an id such as
    // '../../owner/repo/main/exercises/X' would fetch another repository's JSON
    // below and save its picture outside the uploads folder.
    if (!isSafePathSegment(exerciseId) || !isSafePathSegment(imageFileName)) {
      return res.status(400).send('Invalid image path.');
    }

    // Security: Resolve and normalize the path to prevent traversal attacks
    const exercisesBaseDir = path.resolve(UPLOADS_BASE_DIR, 'exercises');

    // 1. Try the primary (new) path: exercises/:exerciseId/:imageFileName
    let localImagePath = path.resolve(
      exercisesBaseDir,
      exerciseId as string,
      imageFileName as string
    );

    // 2. Fallback to the flat path (old): exercises/:imageFileName
    const flatImagePath = path.resolve(
      exercisesBaseDir,
      imageFileName as string
    );

    const isWindows = process.platform === 'win32';
    const normalizedBaseDir = isWindows
      ? exercisesBaseDir.toLowerCase()
      : exercisesBaseDir;

    const normalizedLocalPath = isWindows
      ? localImagePath.toLowerCase()
      : localImagePath;
    const normalizedFlatPath = isWindows
      ? flatImagePath.toLowerCase()
      : flatImagePath;

    // Check primary path
    let resolvedStatus = 'NOT_FOUND';
    if (
      normalizedLocalPath.startsWith(`${normalizedBaseDir}${path.sep}`) &&
      fs.existsSync(localImagePath)
    ) {
      resolvedStatus = 'FOUND_IN_SUBFOLDER';
    } else if (
      normalizedFlatPath.startsWith(`${normalizedBaseDir}${path.sep}`) &&
      fs.existsSync(flatImagePath)
    ) {
      // Fallback found
      localImagePath = flatImagePath;
      resolvedStatus = 'FOUND_IN_FLAT_FOLDER';
    }

    log(
      'debug',
      `[ImageServe] Resolution for ${exerciseId}/${imageFileName}: ${resolvedStatus}`
    );

    if (resolvedStatus !== 'NOT_FOUND') {
      return res.sendFile(localImagePath, uploadsStaticOptions);
    }
    // If not found, attempt to re-download. Resolve image paths from the
    // upstream free-exercise-db record (the canonical source) rather than a
    // per-user DB copy — different users may have locally diverged the images
    // array, and this route is unauthenticated so we have no user context.
    try {
      const exercise = await freeExerciseDBService.getExerciseById(
        // A route parameter is a string; the template it went into before
        // read an array the same way.
        String(exerciseId)
      );
      if (!exercise) {
        return res.status(404).send('Exercise not found.');
      }
      const originalRelativeImagePath = (
        (exercise as { images?: string[] }).images ?? []
      ).find((img) => path.basename(img) === imageFileName);
      if (!originalRelativeImagePath) {
        return res.status(404).send('Image not found for this exercise.');
      }
      const externalImageUrl = freeExerciseDBService.getExerciseImageUrl(
        originalRelativeImagePath
      );
      const downloadedImagePath = await downloadImage(
        externalImageUrl,
        exerciseId as string
      );
      localImagePath = path.resolve(
        exercisesBaseDir,
        exerciseId as string,
        path.basename(downloadedImagePath)
      );
      const normalizedDownloadedPath = isWindows
        ? localImagePath.toLowerCase()
        : localImagePath;
      if (
        !normalizedDownloadedPath.startsWith(`${normalizedBaseDir}${path.sep}`)
      ) {
        return res.status(400).send('Invalid image path.');
      }
      res.sendFile(localImagePath, uploadsStaticOptions);
    } catch (error) {
      // @ts-expect-error TS18046
      log('error', `Error serving image: ${error.message}`);
      res.status(500).send('Error serving image.');
    }
  }
);
import {
  getMcpOAuthAllowedRedirectUris,
  isMcpOAuthEnabled,
  isPublicApiDocsAllowed,
} from './models/globalSettingsRepository.js';
import {
  classifyMcpOAuthMetadataPath,
  getMcpOAuthAvailability,
  getPublicOrigin,
  shouldReturnMcpOAuthMetadataNotFound,
} from './utils/mcpOAuth.js';

const publicRoutes = [
  '/api/auth/settings',
  '/api/auth/mfa-factors',
  '/api/auth/demo-login',
  '/api/auth/web-login',
  '/api/health',
  '/api/version',
  '/api/announcement',
  '/api/uploads',
  '/uploads',
  '/api/ping',
];

// Inspect the original headers and verify the credential once, before the
// general Bearer bridge runs. This route includes its own demo guard.
app.use('/api/identity', currentCredentialRoutes);

// Apply authentication middleware to all remaining protected routes
app.use(async (req, res, next) => {
  if (req.path === '/api/api-docs' || req.path.startsWith('/api/api-docs/')) {
    const isPublicDocs =
      (await isPublicApiDocsAllowed()) ||
      process.env.SPARKY_FITNESS_PUBLIC_API_DOCS === 'true';
    if (isPublicDocs) {
      return next();
    }
  }
  const isPublic = publicRoutes.some((route) => {
    // Exact match or subpath match with trailing slash to prevent partial matches
    // e.g. "/api/health" matches "/api/health" and "/api/health/" but NOT "/api/health-data"
    // e.g. "/api/onboarding" matches "/api/onboarding" and "/api/onboarding/step1"
    if (req.path === route || req.path.startsWith(route + '/')) {
      return true;
    }
    return false;
  });
  if (isPublic) {
    return next();
  }
  authenticate(req, res, next);
});
// Demo restrictions run once, here, ahead of the whole route table. Per-route
// demoGuard calls remain as defense in depth, but this is what guarantees a
// newly added route family is covered without anyone remembering to opt in.
app.use(demoRestrictionGuard);
// Test route
app.get('/api/ping', (_req, res) =>
  res.json({ status: 'ok', time: new Date().toISOString() })
);
// Mounting all API routes
app.use('/api/chat', chatRoutes);
app.use('/api/v2/food-assistant', foodAssistantRoutes);
app.use('/api/ai', aiUnitConversionRoutes);
app.use('/api/foods', foodRoutes);
app.use('/api/favorites', favoritesRoutes);
app.use('/api/v2/foods', v2FoodRoutes);
app.use('/api/v2/exercise-entries', v2ExerciseEntryRoutes);
app.use('/api/v2/exercises', v2ExerciseRoutes);
app.use('/api/v2/workout-coaching', workoutCoachingRoutesV2);
app.use('/api/v2/workout-presets', workoutPresetRoutesV2);
app.use('/api/food-entries', foodEntryRoutes);
app.use('/api/v2/meal-copies', mealCopyRoutes);
app.use('/api/food-entry-meals', foodEntryMealRoutes);
app.use('/api/meals', mealRoutes);
app.use('/api/daily-summary', dailySummaryRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/user-preferences', preferenceRoutes);
app.use('/api/dashboard-layouts', dashboardLayoutRoutes);
app.use('/api/preferences/nutrient-display', nutrientDisplayPreferenceRoutes);
app.use('/api/nutrient-goal-preferences', nutrientGoalPreferenceRoutes);
app.use('/api/measurements', measurementRoutes);
app.use('/api/measurements/check-in-photos', checkInPhotoRoutes);
app.use('/api/goals', goalRoutes);
app.use('/api/user-goals', goalRoutes);
app.use('/api/goal-presets', goalPresetRoutes);
app.use('/api/v2/goal-presets', goalPresetRoutesV2);
app.use('/api/weekly-goal-plans', weeklyGoalPlanRoutes);
app.use('/api/meal-plan-templates', mealPlanTemplateRoutes);
app.use('/api/exercises', exerciseRoutes);
app.use('/api/exercise-entries', exerciseEntryRoutes);
app.use('/api/exercise-preset-entries', exercisePresetEntryRoutes);
app.use('/api/exercise-stats', exerciseStatsRoutes);
app.use('/api/freeexercisedb', freeExerciseDBRoutes);
app.use('/api/health-data', healthDataRoutes);
app.use('/api/generic-health', genericHealthRoutes);
app.use('/api/sleep', sleepRoutes);
app.use('/api/sleep-science', sleepScienceRoutes);
app.use('/api/auth', (req, res, next) => authRoutes(req, res, next));
app.use('/api/identity', (req, res, next) => identityRoutes(req, res, next));
app.use('/api/health', healthRoutes);
app.use('/api/external-providers', externalProviderRoutes);
app.use('/api/synced-data', syncedDataRoutes);
app.use('/api/integrations/garmin', garminRoutes);
app.use('/api/withings', withingsRoutes);
app.use('/api/version', versionRoutes);
app.use('/api/announcement', announcementRoutes);
app.use('/api/onboarding', onboardingRoutes);
app.use('/api/admin/global-settings', globalSettingsRoutes);
app.use('/api/global-settings', globalSettingsRoutes); // Public route for allow-user-ai-config
app.use('/api/admin/oidc-settings', oidcSettingsRoutes);
app.use('/api/admin/backup', backupRoutes);
app.use('/api/integrations/withings/data', withingsDataRoutes);
app.use('/api/integrations/fitbit', fitbitRoutes);
app.use('/api/integrations/oura', ouraRoutes);
app.use('/api/integrations/huawei', huaweiRoutes);
app.use('/api/integrations/googlehealth', googleHealthRoutes);
app.use('/api/integrations/polar', polarRoutes);
app.use('/api/integrations/coros', corosRoutes);
app.use('/api/integrations/strava', stravaRoutes);
app.use('/api/integrations/hevy', hevyRoutes);
app.use('/api/integrations/liftosaur', liftosaurRoutes);
app.use('/api/integrations/intervals', intervalsRoutes);
app.use('/api/integrations/zeppbridge', zeppBridgeRoutes);
app.use('/api/mood', moodRoutes);
app.use('/api/fasting', fastingRoutes);
app.use('/api/admin/custom-food-source', adminCustomFoodSourceRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin/auth', (req, res, next) => adminAuthRoutes(req, res, next));
app.use('/api/water-containers', waterContainerRoutes);
app.use('/api/v2/measurements', waterIntakeRoutesV2);
app.use('/api/v2/medications', medicationRoutesV2);
app.use('/api/v2/symptoms', symptomRoutesV2);
app.use('/api/v2/cycle', cycleRoutesV2);
app.use('/api/v2/pregnancy', pregnancyRoutesV2);
app.use('/api/v2/reports', reportRoutesV2);
app.use('/api/v2/nutrition', nutritionKineticsRoutesV2);
app.use('/api/v2/mindfulness', mindfulnessRoutesV2);
app.use('/api/v2/oral-care', oralCareRoutesV2);
app.use('/api/v2/lab-results', labResultRoutesV2);
app.use('/api/v2/lab-reports', labReportRoutesV2);
app.use('/api/v2/immunizations', immunizationRoutesV2);
app.use('/api/v2/heart-rate-zones', heartRateZoneRoutesV2);
app.use('/api/v2/recipe-imports', recipeImportRoutesV2);
app.use('/api/v2/food-provider-images', foodProviderImageRoutesV2);
app.use('/api/v2/clinical-records', clinicalRecordRoutesV2);
app.use('/api/v2/run-program', runProgramRoutesV2);
app.use('/api/v2/fitness-tests', fitnessTestRoutesV2);
app.use('/api/v2/run-goals', runGoalRoutesV2);
app.use('/api/v2/workout-splits', workoutSplitRoutesV2);
app.use('/api/v2/workout-programs', workoutProgramRoutesV2);
app.use('/api/v2/shopping-list', shoppingListRoutesV2);
app.use('/api/v2/coaches', coachRoutesV2);
app.use('/api/v2/shoes', shoeRoutesV2);
app.use('/api/v2/bikes', bikeRoutesV2);
app.use('/api/v2/gym-machines', gymMachineRoutesV2);
app.use('/api/v2/plate-inventory', plateInventoryRoutesV2);
app.use('/api/v2/weather', weatherRoutesV2);
app.use('/api/v2/custom-reports', customReportRoutesV2);
app.use('/api/v2/webhooks', webhookRoutesV2);
app.use('/api/v2/action-tags', actionTagRoutesV2);
app.use('/api/v2/routes', routeRoutesV2);
app.use('/api/v2/challenges', challengeRoutesV2);
app.use('/api/v2/daily-completeness', dailyCompletenessRoutesV2);
app.use('/api/v2/journal', journalRoutesV2);
app.use('/api/workout-presets', workoutPresetRoutes);
app.use('/api/workout-plan-templates', workoutPlanTemplateRoutes);
app.use('/api/review', reviewRoutes);
app.use('/api/custom-nutrients', customNutrientRoutes);
app.use('/api/allergen-preferences', allergenPreferenceRoutes);
app.use('/api/adaptive-tdee', adaptiveTdeeRoutes);
app.use('/api/meal-types', mealTypeRoutes);
// Swagger
app.use(
  '/api/api-docs/swagger',
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpecs)
);
app.get(
  '/api/api-docs/redoc',
  // @ts-expect-error TS2349
  redoc({ title: 'API Docs', specUrl: '/api/api-docs/json' })
);
app.get('/api/api-docs/json', (_req, res) => res.json(swaggerSpecs));
app.get('/api/api-docs', (_req, res) => res.redirect('/api/api-docs/swagger'));
// Migrations and RLS policies are applied by index.ts before this module is
// imported, so that Better Auth's eager schema validation (run at auth.ts
// module scope) sees the migrated schema. Do not move them back in here.
(async () => {
  // Upsert OIDC provider from env when SPARKY_FITNESS_OIDC_ISSUER_URL + CLIENT_ID + SECRET + PROVIDER_SLUG are set
  try {
    await upsertEnvOidcProvider();
  } catch (err) {
    log('error', 'OIDC env provider upsert failed:', err);
  }
  mountBetterAuth();
  // Sync trusted SSO providers after database is ready (so Better Auth sees env-upserted and DB providers)
  if (syncTrustedProviders) {
    await syncTrustedProviders().catch((err: unknown) =>
      console.error('[AUTH] Post-init SSO sync failed:', err)
    );
  }
  await scheduleBackgroundJobs();
  if (process.env.SPARKY_FITNESS_ADMIN_EMAIL) {
    // A demo account promoted to admin would hand every anonymous visitor the
    // admin panel. Refuse the promotion rather than start up compromised.
    if (isDemoMode() && isDemoEmail(process.env.SPARKY_FITNESS_ADMIN_EMAIL)) {
      throw new Error(
        `SPARKY_FITNESS_ADMIN_EMAIL matches the demo account (${getDemoEmail()}). ` +
          'Refusing to grant admin to the public demo user — use a different admin address.'
      );
    }
    const adminUser = await userRepository.findUserByEmail(
      process.env.SPARKY_FITNESS_ADMIN_EMAIL
    );
    if (adminUser) await userRepository.updateUserRole(adminUser.id, 'admin');
  }
  if (process.env.SPARKY_FITNESS_DEMO_MODE === 'true') {
    try {
      await seedDemoUser();
    } catch (err) {
      log('error', '[DEMO] Demo mode initialization failed:', err);
    }
  } else {
    try {
      await purgeDemoUserIfExists();
    } catch (err) {
      log('error', '[DEMO] Demo auto-purge check failed:', err);
    }
  }
  const server = app.listen(PORT);
  // A binding failure (EADDRINUSE, EACCES) arrives as the server's 'error'
  // event, not as a rejection of this chain. Left unhandled it terminates the
  // process before the catch below can drain the pools, so bridge the two
  // events into the promise. Both listeners are removed once one fires: a
  // lingering 'error' listener would swallow later runtime errors that should
  // still surface.
  await new Promise<void>((resolve, reject) => {
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    const onError = (error: Error) => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    server.once('listening', onListening);
    server.once('error', onError);
  });
  console.log(`DEBUG: Server started and listening on port ${PORT}`);
  log('info', `SparkyFitnessServer listening on port ${PORT}`);
  console.log('View API documentation at: /api/api-docs/swagger');
  // Fix for reverse proxies using HTTP keepalive (e.g. Traefik, Caddy)
  server.keepAliveTimeout = 181000; // Must be > proxy's idle timeout (nginx=75s, traefik=default 180s)
  server.headersTimeout = 182000; // Must be slightly > keepAliveTimeout
  const shutdown = installShutdownHandlers(server);
  watchAuthSchema(
    () => authModule.checkAuthSchema(),
    () => shutdown('Database schema mismatch')
  );
})().catch(async (error) => {
  console.error('Failed to start server:', error);
  // A failed boot must stop the process. Setting process.exitCode alone leaves
  // a live container that never listens, which Docker's restart policy will
  // not retry, so the deployment sits broken instead of restarting.
  try {
    await endPool();
  } catch {
    // Already failing; don't mask the original cause.
  }
  // eslint-disable-next-line n/no-process-exit
  process.exit(1);
});
app.use(errorHandler);
