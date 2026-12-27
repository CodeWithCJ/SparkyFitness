import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Pool construction reads the environment at import time. Better Auth checks
// the schema at import time and caches a mismatch until restart (#2469, #2470).
// Record module evaluation separately from calling the exported functions.
describe('index.ts boot sequence', () => {
  const events: string[] = [];
  const migrate = vi.fn(async () => {
    await Promise.resolve();
    events.push('migrated');
  });
  const start = vi.fn();
  const endPool = vi.fn(async () => {
    await Promise.resolve();
    events.push('drained');
  });

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    events.length = 0;
    vi.doMock('dotenv', () => ({
      default: { config: () => events.push('env') },
    }));
    vi.doMock('../utils/secretLoader.js', () => ({
      loadSecrets: () => events.push('secrets'),
    }));
    vi.doMock('../utils/outboundHttp.js', () => ({
      configureOutboundHttp: vi.fn(),
    }));
    vi.doMock('../utils/outboundProxy.js', () => ({
      configureOutboundProxy: vi.fn(),
    }));
    vi.doMock('../utils/preflightChecks.js', () => ({
      runPreflightChecks: () => events.push('preflight'),
    }));
    vi.doMock('../utils/initializeDatabase.js', () => {
      events.push('load initializer');
      return { initializeDatabase: migrate };
    });
    vi.doMock('../startServer.js', () => {
      events.push('load server');
      return { startServer: start };
    });
    vi.doMock('../db/poolManager.js', () => {
      events.push('load pools');
      return { endPool };
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      events.push('exit');
      throw new Error('exit ' + code);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('finishes setup and migrations before loading the server', async () => {
    await import('../index.js');
    expect(events).toEqual([
      'env',
      'secrets',
      'preflight',
      'load initializer',
      'migrated',
      'load server',
    ]);
    expect(migrate).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('does not import the server if migration fails', async () => {
    migrate.mockRejectedValueOnce(new Error('migration failed'));
    await expect(import('../index.js')).rejects.toThrow('exit 1');
    expect(events).not.toContain('load server');
    expect(start).not.toHaveBeenCalled();
  });

  it('drains pools before exiting on startup failure', async () => {
    const error = new Error('listen failed');
    start.mockRejectedValueOnce(error);
    await expect(import('../index.js')).rejects.toThrow('exit 1');
    expect(console.error).toHaveBeenCalledWith(
      'Failed to start server:',
      error
    );
    expect(events.slice(-2)).toEqual(['drained', 'exit']);
  });

  it('still exits if cleanup fails', async () => {
    start.mockRejectedValueOnce(new Error('startup failed'));
    endPool.mockRejectedValueOnce(new Error('cleanup failed'));
    await expect(import('../index.js')).rejects.toThrow('exit 1');
    expect(endPool).toHaveBeenCalledOnce();
  });
});
