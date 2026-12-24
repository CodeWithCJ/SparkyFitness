import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, vi } from 'vitest';

// Keep the actual Express middleware, including the Better Auth Node adapter.
// Stub the external services before loading the route graph.
const {
  authHandler,
  getSession,
  apiKeyManagement,
  getGlobalSettings,
  syncTrustedProviders,
  checkAuthSchema,
} = vi.hoisted(() => ({
  authHandler: vi.fn(
    async (_request: Request) => new Response(null, { status: 204 })
  ),
  getSession: vi.fn().mockResolvedValue(null),
  apiKeyManagement: {
    listApiKeys: vi.fn(),
    createApiKey: vi.fn(),
    deleteApiKey: vi.fn(),
  },
  getGlobalSettings: vi.fn(),
  syncTrustedProviders: vi.fn(async () => []),
  checkAuthSchema: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}));

vi.mock('../../auth.js', () => {
  const auth = {
    handler: authHandler,
    api: { getSession, ...apiKeyManagement },
  };
  return {
    auth,
    default: { auth, syncTrustedProviders, checkAuthSchema },
    connectAuthPoolForProbe: vi.fn(),
    syncTrustedProviders,
    checkAuthSchema,
  };
});
vi.mock('../../db/poolManager.js', async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  return { dbContextStorage: new AsyncLocalStorage() };
});
vi.mock('../../services/restoreLock.js', async (original) => ({
  ...(await original<typeof import('../../services/restoreLock.js')>()),
  restoreInProgress: async () => false,
}));
vi.mock('../../models/globalSettingsRepository.js', () => ({
  default: { getGlobalSettings },
  isMfaMandatory: async () => false,
  isMcpOAuthEnabled: async () => false,
  isPublicApiDocsAllowed: async () => false,
  getMcpOAuthAllowedRedirectUris: async () => [],
}));

// Some routers resolve their storage directory at import time.
const fixtureRoot = await mkdtemp(join(tmpdir(), 'sparky-app-'));
export const uploadsRoot = join(fixtureRoot, 'uploads');
vi.stubEnv('SPARKY_FITNESS_CUSTOM_TEMP_DIRECTORY', join(fixtureRoot, 'temp'));
vi.stubEnv('SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY', uploadsRoot);
vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'false');
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(fixtureRoot, { recursive: true, force: true });
});

const { createApp } = await import('../../SparkyFitnessServer.js');
export {
  createApp as createTestApp,
  authHandler,
  getSession,
  apiKeyManagement,
  getGlobalSettings,
  syncTrustedProviders,
  checkAuthSchema,
};
