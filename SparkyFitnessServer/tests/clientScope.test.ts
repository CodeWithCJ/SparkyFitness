import { describe, expect, it, vi } from 'vitest';
import { withClient, withTransaction } from '../db/clientScope.js';
import { getClient } from '../db/poolManager.js';
import { runWithAbortSignal } from '../utils/abortScope.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const context = { targetUserId: 'owner', actorUserId: 'delegate' };

function checkout(failingStatement?: string) {
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql === failingStatement) throw new Error(sql);
      return { command: sql };
    }),
    release: vi.fn(),
  };
  vi.mocked(getClient).mockResolvedValueOnce(client);
  return client;
}

describe('scoped app connections', () => {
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

  it('discards after failed rollback without replacing the work error', async () => {
    const client = checkout('ROLLBACK');
    const failure = new Error('work');
    await expect(
      withTransaction(context, async () => {
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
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
