import { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016
import request from 'supertest';

const { jobs, shutdown, install, watch, purge, upsert } = vi.hoisted(() => {
  const shutdown = vi.fn();
  return {
    jobs: vi.fn(),
    shutdown,
    install: vi.fn(() => shutdown),
    watch:
      vi.fn<typeof import('../utils/authSchemaWatch.js').watchAuthSchema>(),
    purge: vi.fn(),
    upsert: vi.fn(),
  };
});
vi.mock('../services/backgroundJobScheduler.js', () => ({
  scheduleBackgroundJobs: jobs,
}));
vi.mock('../services/demoSeedService.js', () => ({
  purgeDemoUserIfExists: purge,
}));
vi.mock('../utils/oidcEnvConfig.js', () => ({ upsertEnvOidcProvider: upsert }));
vi.mock('../utils/gracefulShutdown.js', () => ({
  installShutdownHandlers: install,
}));
vi.mock('../utils/authSchemaWatch.js', () => ({ watchAuthSchema: watch }));

// Importing either module must be safe before any call to startServer.
// Fail immediately if the old self-starting import is reintroduced.
vi.mock('../utils/initializeDatabase.js', () => {
  throw new Error('Only index.ts may initialize the database');
});
const importListener = vi
  .spyOn(Server.prototype, 'listen')
  .mockImplementation(() => {
    throw new Error('Unexpected listener during import');
  });
const { createTestApp, getSession, syncTrustedProviders, checkAuthSchema } =
  await import('./helpers/createTestApp.js');
const { startServer } = await import('../startServer.js');
const startupEffects = [
  upsert,
  syncTrustedProviders,
  jobs,
  purge,
  install,
  watch,
];
const startedOnImport = [
  importListener,
  ...startupEffects,
  checkAuthSchema,
].some((service) => service.mock.calls.length > 0);
importListener.mockRestore();

function mockSuccessfulListen() {
  return vi.spyOn(Server.prototype, 'listen').mockImplementation(function (
    this: Server
  ) {
    queueMicrotask(() => this.emit('listening'));
    return this;
  });
}

describe('server lifecycle', () => {
  beforeEach(() => {
    vi.stubEnv('SPARKY_FITNESS_ADMIN_EMAIL', '');
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('imports the application and startup modules without starting services', () => {
    expect(startedOnImport).toBe(false);
  });

  it('constructs independent apps without starting process services', async () => {
    const listen = vi
      .spyOn(Server.prototype, 'listen')
      .mockImplementation(() => {
        throw new Error('unexpected listener');
      });
    const first = createTestApp();
    const second = createTestApp();
    expect(first).not.toBe(second);
    expect(listen).not.toHaveBeenCalled();
    for (const sideEffect of [...startupEffects, checkAuthSchema]) {
      expect(sideEffect).not.toHaveBeenCalled();
    }
    listen.mockRestore();

    // Supertest now opens its own short-lived listener for each request.
    first.set('test marker', true);
    expect(second.get('test marker')).toBeUndefined();
    for (const app of [first, second]) {
      await request(app).get('/api/ping').expect(200);
      await request(app).get('/api/foods').expect(401);
    }
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it('waits for trusted provider sync to finish before scheduling jobs or listening', async () => {
    const listen = mockSuccessfulListen();
    let finishSync!: () => void;
    syncTrustedProviders.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSync = () => resolve([]);
      })
    );

    const startup = startServer();
    try {
      await vi.waitFor(() =>
        expect(syncTrustedProviders).toHaveBeenCalledOnce()
      );
      expect(jobs).not.toHaveBeenCalled();
      expect(listen).not.toHaveBeenCalled();
    } finally {
      finishSync();
      await startup;
    }
    expect(jobs).toHaveBeenCalledOnce();
    expect(listen).toHaveBeenCalledOnce();
  });

  it('installs shutdown and schema monitoring on successful bind', async () => {
    mockSuccessfulListen();
    const server = await startServer();
    for (const sideEffect of startupEffects) {
      expect(sideEffect).toHaveBeenCalledOnce();
    }
    expect(upsert).toHaveBeenCalledBefore(syncTrustedProviders);
    expect(install).toHaveBeenCalledWith(server);
    expect(server.keepAliveTimeout).toBe(181000);
    expect(server.headersTimeout).toBe(182000);
    expect(server.listenerCount('error')).toBe(0);
    const [probe, onStuck] = watch.mock.calls[0];
    expect(checkAuthSchema).not.toHaveBeenCalled();
    const mismatch = new Error('schema mismatch');
    checkAuthSchema.mockRejectedValueOnce(mismatch);
    await expect(probe()).rejects.toBe(mismatch);
    expect(checkAuthSchema).toHaveBeenCalledOnce();
    expect(shutdown).not.toHaveBeenCalled();
    onStuck();
    expect(shutdown).toHaveBeenCalledOnce();
    expect(shutdown).toHaveBeenCalledWith('Database schema mismatch');
  });

  it('propagates listener errors without installing shutdown handlers or timers', async () => {
    const failure = Object.assign(new Error('port in use'), {
      code: 'EADDRINUSE',
    });
    vi.spyOn(Server.prototype, 'listen').mockImplementation(function (
      this: Server
    ) {
      queueMicrotask(() => this.emit('error', failure));
      return this;
    });
    await expect(startServer()).rejects.toBe(failure);
    expect(install).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });
});
