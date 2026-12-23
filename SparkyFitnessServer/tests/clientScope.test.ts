import { setImmediate } from 'node:timers/promises';
import type { Client, Pool, TransactionStatus } from 'pg';
import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { log } from '../config/logging.js';
import {
  type DatabaseClient,
  type TransactionClient,
  withClient,
  withTransaction,
} from '../db/clientScope.js';
import { getClient } from '../db/poolManager.js';
import { runWithAbortSignal } from '../utils/abortScope.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const context = { targetUserId: 'owner', actorUserId: 'delegate' };

function checkout(failingStatement?: string) {
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql === failingStatement) throw new Error(sql);
      return { command: sql };
    }),
    getTransactionStatus: vi.fn<() => TransactionStatus>(() => 'I'),
    release: vi.fn(),
  };
  vi.mocked(getClient).mockResolvedValueOnce(client);
  return client;
}

function pauseQuery() {
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return {
    resume,
    async query(command: string) {
      await gate;
      return { command };
    },
  };
}

describe('scoped app connections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('waits for the callback including an early return', async () => {
    const client = checkout();
    const result = await withClient(context, async (db) => {
      await db.query('SELECT 1');
      expect(client.release).not.toHaveBeenCalled();
      return 42;
    });
    expect(getClient).toHaveBeenCalledWith('owner', 'delegate');
    expect(result).toBe(42);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('releases after a failed read', async () => {
    const client = checkout('read');
    await expect(withClient(context, (db) => db.query('read'))).rejects.toThrow(
      'read'
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('keeps pool and ordinary callback clients out of transaction-only helpers', () => {
    expectTypeOf<Pool>().not.toExtend<TransactionClient>();
    expectTypeOf<DatabaseClient>().not.toExtend<TransactionClient>();
    expectTypeOf<Client>().toExtend<TransactionClient>();
    expectTypeOf<TransactionClient>().toExtend<DatabaseClient>();
  });

  it('only exposes live transaction status while the callback owns the checkout', async () => {
    const client = checkout();
    const status = await withTransaction(context, async (db) => {
      client.getTransactionStatus.mockReturnValue('T');
      expect(db.getTransactionStatus()).toBe('T');
      return db.getTransactionStatus;
    });
    client.getTransactionStatus.mockClear();
    expect(status).toThrow('closed');
    expect(client.getTransactionStatus).not.toHaveBeenCalled();
  });

  it('skips the callback if cancelled while awaiting checkout', async () => {
    const client = checkout();
    const stop = new AbortController();
    const reason = new Error('cancelled during checkout');
    const work = vi.fn();
    const result = runWithAbortSignal(stop.signal, () =>
      withClient(context, work)
    );
    stop.abort(reason);
    await expect(result).rejects.toBe(reason);
    expect(work).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each(['T', 'E', null] as const)(
    'discards a client left non-idle (status %s) and rejects apparent success',
    async (status) => {
      const client = checkout();
      await expect(
        withClient(context, async () => {
          client.getTransactionStatus.mockReturnValue(status);
          return 42;
        })
      ).rejects.toThrow('idle');
      expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        'error',
        expect.stringContaining('Discarding')
      );
    }
  );

  it('preserves the work error when discarding an open transaction', async () => {
    const client = checkout();
    const failure = new Error('private work details');
    await expect(
      withClient(context, async () => {
        client.getTransactionStatus.mockReturnValue('T');
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'error',
      expect.not.stringContaining(failure.message)
    );
  });

  it('refuses callback and streaming queries before forwarding them to pg', async () => {
    const client = checkout();
    await withClient(context, async (db) => {
      // Exercise untyped callers as well as the TypeScript boundary.
      // @ts-expect-error Callbacks could outlive the scope.
      await expect(db.query('SELECT 1', vi.fn())).rejects.toThrow('SQL text');
      // @ts-expect-error The third pg argument is a callback too.
      await expect(db.query('SELECT 1', [], vi.fn())).rejects.toThrow(
        'SQL text'
      );
      // @ts-expect-error A pg Submittable can deliver results after release.
      await expect(db.query({ submit: vi.fn() })).rejects.toThrow('SQL text');
    });
    expect(client.query).not.toHaveBeenCalled();
  });

  for (const scope of [withClient, withTransaction]) {
    it.each(['T', 'E', null] as const)(
      `${scope.name} discards a non-idle checkout (status %s) before any work`,
      async (status) => {
        const client = checkout();
        client.getTransactionStatus.mockReturnValue(status);
        const work = vi.fn();
        await expect(scope(context, work)).rejects.toThrow('idle');
        expect(work).not.toHaveBeenCalled();
        expect(client.query).not.toHaveBeenCalled();
        expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
        expect(log).toHaveBeenCalledExactlyOnceWith(
          'error',
          expect.stringContaining('Discarding')
        );
      }
    );

    it(`${scope.name} refuses new SQL after cancellation inside the callback`, async () => {
      const client = checkout();
      const stop = new AbortController();
      const reason = new Error('cancelled between statements');
      await expect(
        runWithAbortSignal(stop.signal, () =>
          scope(context, async (db: DatabaseClient) => {
            await db.query('read');
            stop.abort(reason);
            await db.query('write');
          })
        )
      ).rejects.toBe(reason);
      expect(client.query.mock.calls.flat()).toEqual(
        scope === withTransaction ? ['BEGIN', 'read', 'ROLLBACK'] : ['read']
      );
      expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
    });

    it(`${scope.name} expires even a captured query function on return`, async () => {
      const client = checkout();
      const query = await scope(context, async (db: DatabaseClient) => {
        expect(db).not.toHaveProperty('release');
        return db.query;
      });
      await expect(query('late')).rejects.toThrow('closed');
      expect(client.query).not.toHaveBeenCalledWith('late');
    });

    it(`${scope.name} drains pending SQL and fails a premature return`, async () => {
      const client = checkout();
      const paused = pauseQuery();
      const result = scope(context, async (db: DatabaseClient) => {
        client.query.mockImplementationOnce(paused.query);
        void db.query('pending');
        return 42;
      });
      await setImmediate();
      expect(client.release).not.toHaveBeenCalled();
      expect(client.query).toHaveBeenLastCalledWith('pending');
      paused.resume();
      await expect(result).rejects.toThrow('pending');
      expect(client.query).not.toHaveBeenCalledWith('COMMIT');
      if (scope === withTransaction)
        expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
      expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
    });
  }

  it('closes before draining a failed Promise.all so a sibling cannot write after rollback', async () => {
    const client = checkout();
    const failure = new Error('validation failed');
    const paused = pauseQuery();
    let sibling!: Promise<void>;
    const result = withTransaction(context, async (db) => {
      client.query.mockImplementationOnce(paused.query);
      sibling = (async () => {
        await db.query('read');
        await db.query('late write');
      })();
      await Promise.all([sibling, Promise.reject(failure)]);
    });
    await setImmediate();
    expect(client.query.mock.calls.flat()).toEqual(['BEGIN', 'read']);
    expect(client.release).not.toHaveBeenCalled();
    paused.resume();
    await expect(result).rejects.toBe(failure);
    await expect(sibling).rejects.toThrow('closed');
    expect(client.query.mock.calls.flat()).toEqual([
      'BEGIN',
      'read',
      'ROLLBACK',
    ]);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('rejects overlapping queries and preserves that error when the pending one fails', async () => {
    const client = checkout();
    await expect(
      withTransaction(context, async (db) => {
        client.query.mockImplementationOnce(async () => {
          await setImmediate();
          throw new Error('first query failed');
        });
        await Promise.all([db.query('first'), db.query('second')]);
      })
    ).rejects.toThrow('one query');
    expect(client.query.mock.calls.flat()).toEqual([
      'BEGIN',
      'first',
      'ROLLBACK',
    ]);
  });

  it('never starts work if acquisition fails', async () => {
    vi.mocked(getClient).mockRejectedValueOnce(new Error('acquire'));
    const work = vi.fn();
    await expect(withTransaction(context, work)).rejects.toThrow('acquire');
    expect(work).not.toHaveBeenCalled();
  });

  it.each([
    ['BEGIN', ['BEGIN'], true],
    ['write', ['BEGIN', 'write', 'ROLLBACK'], false],
    ['COMMIT', ['BEGIN', 'write', 'COMMIT'], true],
  ] as const)(
    'does not replay after a failed %s',
    async (failure, sql, discard) => {
      const client = checkout(failure);
      await expect(
        withTransaction(context, (db) => db.query('write'))
      ).rejects.toThrow(failure);
      expect(client.query.mock.calls.flat()).toEqual(sql);
      expect(client.release).toHaveBeenCalledExactlyOnceWith(discard);
    }
  );

  it('logs a sanitized rollback failure and preserves the work error', async () => {
    const client = checkout();
    client.query
      .mockResolvedValueOnce({ command: 'BEGIN' })
      .mockRejectedValueOnce(new Error('private rollback details'));
    const failure = new Error('private work details');
    await expect(
      withTransaction(context, async () => {
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(client.query.mock.calls.flat()).toEqual(['BEGIN', 'ROLLBACK']);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'error',
      'Database ROLLBACK failed. Discarding the connection because the transaction state is unknown.'
    );
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('skips the callback and rolls back if cancelled during BEGIN', async () => {
    const client = checkout();
    const stop = new AbortController();
    const reason = new Error('cancelled during BEGIN');
    client.query.mockImplementationOnce(async (sql) => {
      stop.abort(reason);
      return { command: sql };
    });
    const work = vi.fn();
    await expect(
      runWithAbortSignal(stop.signal, () => withTransaction(context, work))
    ).rejects.toBe(reason);
    expect(work).not.toHaveBeenCalled();
    expect(client.query.mock.calls.flat()).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
    expect(log).not.toHaveBeenCalled();
  });

  it('rolls back work cancelled before commit', async () => {
    const client = checkout();
    const stop = new AbortController();
    await expect(
      runWithAbortSignal(stop.signal, () =>
        withTransaction(context, async () => {
          stop.abort(new Error('cancelled'));
        })
      )
    ).rejects.toThrow('cancelled');
    expect(client.query.mock.calls.flat()).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('rejects a COMMIT that PostgreSQL reports as a rollback', async () => {
    const client = checkout();
    client.query
      .mockResolvedValueOnce({ command: 'BEGIN' })
      .mockResolvedValueOnce({ command: 'ROLLBACK' });
    await expect(withTransaction(context, async () => 1)).rejects.toThrow(
      'rolled back'
    );
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('uses independent transactions even for the same actor and target', async () => {
    const first = checkout();
    const second = checkout();
    const writes = ['one', 'two'].map((value) =>
      withTransaction(context, async (db) => {
        await db.query(value);
        return value;
      })
    );
    expect(await Promise.all(writes)).toEqual(['one', 'two']);
    for (const [client, value] of [
      [first, 'one'],
      [second, 'two'],
    ] as const) {
      expect(client.query.mock.calls.flat()).toEqual([
        'BEGIN',
        value,
        'COMMIT',
      ]);
      expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
    }
  });
});
