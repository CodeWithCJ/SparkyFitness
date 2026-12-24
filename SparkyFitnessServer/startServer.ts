import { createApp } from './SparkyFitnessServer.js';
import authModule from './auth.js';
import { log } from './config/logging.js';
import {
  getDemoEmail,
  isDemoEmail,
  isDemoMode,
} from './middleware/demoGuardMiddleware.js';
import userRepository from './models/userRepository.js';
import { scheduleBackgroundJobs } from './services/backgroundJobScheduler.js';
import {
  seedDemoUser,
  purgeDemoUserIfExists,
} from './services/demoSeedService.js';
import { watchAuthSchema } from './utils/authSchemaWatch.js';
import { installShutdownHandlers } from './utils/gracefulShutdown.js';
import { upsertEnvOidcProvider } from './utils/oidcEnvConfig.js';

// index.ts imports this module only after migrations and RLS have completed.
export async function startServer() {
  // Upsert OIDC provider from env when SPARKY_FITNESS_OIDC_ISSUER_URL + CLIENT_ID + SECRET + PROVIDER_SLUG are set
  try {
    await upsertEnvOidcProvider();
  } catch (err) {
    log('error', 'OIDC env provider upsert failed:', err);
  }
  const app = createApp();
  // Sync trusted SSO providers after database is ready (so Better Auth sees env-upserted and DB providers)
  await authModule
    .syncTrustedProviders()
    .catch((err: unknown) =>
      console.error('[AUTH] Post-init SSO sync failed:', err)
    );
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
  const PORT = process.env.SPARKY_FITNESS_SERVER_PORT || 3010;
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
  return server;
}
