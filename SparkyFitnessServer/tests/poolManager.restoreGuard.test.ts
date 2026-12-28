/**
 * A held client's COMMIT refused because a restore runs ends its transaction:
 * rolled back, or, when the rollback fails, the client is ended so the pool
 * drops it on release.
 */
import { describe, expect, it, vi } from 'vitest';

const { pools } = vi.hoisted(() => ({
  pools: [] as Array<{ on: ReturnType<typeof vi.fn> }>,
}));

vi.mock('pg', () => {
  class Pool {
    connect = vi.fn();
    on = vi.fn();
    constructor() {
      pools.push(this as never);
    }
  }
  const types = {
    setTypeParser: vi.fn(),
    builtins: { NUMERIC: 1700, DATE: 1082 },
  };
  return { default: { Pool, types } };
});
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/restoreLock.js', () => ({
  restoreInProgress: vi.fn(async () => true),
  isWriteRequest: vi.fn(() => true),
  restoredSinceAdmitted: vi.fn(() => false),
}));

const poolManager = await import('../db/poolManager.js');
poolManager.getRawAppPool();
// Mock call history is cleared between tests, so keep what the pool registered.
const connectHandlers = (
  pools.at(-1)!.on.mock.calls as Array<[string, (client: unknown) => void]>
)
  .filter(([event]) => event === 'connect')
  .map(([, handler]) => handler);

/** A client as the pool hands it out, its query wrapped by the guard. */
function connectedClient(rollback: () => Promise<unknown>) {
  const raw = vi.fn(async (text: string) =>
    text === 'ROLLBACK' ? rollback() : { rows: [] }
  );
  const client = { query: raw, on: vi.fn(), end: vi.fn(async () => {}) };
  for (const handler of connectHandlers) handler(client);
  return { client, raw };
}

describe('a COMMIT refused during a restore', () => {
  it('rolls the transaction back', async () => {
    const { client, raw } = connectedClient(async () => ({ rows: [] }));

    await expect(client.query('COMMIT')).rejects.toThrow(/restored/);

    expect(raw.mock.calls.map(([text]) => text)).toContain('ROLLBACK');
    expect(client.end).not.toHaveBeenCalled();
  });

  it('ends the client when the rollback fails', async () => {
    const { client } = connectedClient(async () => {
      throw new Error('connection lost');
    });

    await expect(client.query('COMMIT')).rejects.toThrow(/restored/);

    expect(client.end).toHaveBeenCalledOnce();
  });
});
