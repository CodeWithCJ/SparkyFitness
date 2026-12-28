import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('../db/poolManager.js', () => ({
  getRawOwnerPool: () => ({ query }),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
// The reopen a 55000 starts must not reach a real database.
vi.mock('pg', () => ({
  default: {
    Client: vi.fn(() => ({
      on: vi.fn(),
      connect: vi.fn(async () => {
        throw new Error('no database in unit tests');
      }),
      end: vi.fn(async () => {}),
    })),
  },
}));

const finishInterruptedRestore = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../services/backupService.js', () => ({
  finishInterruptedRestore,
}));

import {
  isRestoreRunning,
  isWriteRequest,
  markRestoreRunning,
  outsideWriteRequest,
  resetRestoreCheckForTests,
  restoredSinceAdmitted,
  restoreInProgress,
  runAsWriteRequest,
  unfinishedRestoreComment,
  unfinishedRestoreOf,
} from '../services/restoreLock.js';

const withCode = (message: string, code: string) =>
  Object.assign(new Error(message), { code });

describe('restoreInProgress', () => {
  beforeEach(() => {
    query.mockReset();
    resetRestoreCheckForTests();
  });

  it('reports the lock when the check succeeds', async () => {
    query.mockResolvedValueOnce({ rows: [{ active: true, database_id: '1' }] });
    expect(await restoreInProgress()).toBe(true);
  });

  it('reports no restore while the database is unreachable, so the connect retry waits it out', async () => {
    for (const error of [
      withCode('connect ECONNREFUSED 127.0.0.1:5432', 'ECONNREFUSED'),
      withCode('the database system is starting up', '57P03'),
      withCode('terminating connection due to administrator command', '57P01'),
      new Error('Connection terminated unexpectedly'),
    ]) {
      query.mockRejectedValueOnce(error);
      expect(await restoreInProgress()).toBe(false);
    }
  });

  it('reports a restore when the database is closed to connections', async () => {
    query.mockRejectedValueOnce(
      withCode('database "app" is not currently accepting connections', '55000')
    );
    expect(await restoreInProgress()).toBe(true);
  });

  it('reports a restore left unfinished, and has it finished, once no restore holds the lock', async () => {
    finishInterruptedRestore.mockClear();
    const comment = unfinishedRestoreComment(
      '0123456789abcdef',
      'restored-20261227_101500'
    );
    query.mockResolvedValueOnce({
      rows: [{ active: false, database_id: '1', comment }],
    });
    expect(await restoreInProgress()).toBe(true);
    await vi.waitFor(() =>
      expect(finishInterruptedRestore).toHaveBeenCalledTimes(1)
    );
  });

  it('looks again on its own while the restore stays unfinished', async () => {
    vi.useFakeTimers();
    try {
      finishInterruptedRestore.mockClear();
      const comment = unfinishedRestoreComment(
        '0123456789abcdef',
        'restored-20261227_101500'
      );
      query.mockResolvedValue({
        rows: [{ active: false, database_id: '1', comment }],
      });
      await restoreInProgress();
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() =>
        expect(finishInterruptedRestore).toHaveBeenCalledTimes(2)
      );
      // A check that fails does not stop the looking.
      query.mockRejectedValueOnce(new Error('permission denied'));
      await vi.advanceTimersByTimeAsync(30_000);
      const beforeRetry = query.mock.calls.length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(query.mock.calls.length).toBeGreaterThan(beforeRetry);
      // Once the mark is gone, it stops looking.
      query.mockResolvedValue({ rows: [{ active: false, database_id: '1' }] });
      await vi.advanceTimersByTimeAsync(30_000);
      const calls = query.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(query.mock.calls.length).toBe(calls);
    } finally {
      query.mockReset();
      resetRestoreCheckForTests();
      vi.useRealTimers();
    }
  });

  it('leaves an unfinished restore alone while a restore holds the lock', async () => {
    finishInterruptedRestore.mockClear();
    query.mockResolvedValueOnce({
      rows: [
        {
          active: true,
          database_id: '1',
          comment: unfinishedRestoreComment(
            '0123456789abcdef',
            'restored-20261227_101500'
          ),
        },
      ],
    });
    expect(await restoreInProgress()).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(finishInterruptedRestore).not.toHaveBeenCalled();
  });

  it('reports a restore when the check fails any other way', async () => {
    query.mockRejectedValueOnce(
      withCode('permission denied for view pg_locks', '42501')
    );
    expect(await restoreInProgress()).toBe(true);
  });
});

describe('unfinishedRestoreOf', () => {
  it('reads back what unfinishedRestoreComment wrote', () => {
    expect(
      unfinishedRestoreOf(
        unfinishedRestoreComment('0123456789abcdef', 'restored-20261227_101500')
      )
    ).toEqual({
      generation: '0123456789abcdef',
      stagedUploads: 'restored-20261227_101500',
    });
  });

  it('takes a finished restore, a comment of its own or a folder outside staging for none', () => {
    for (const comment of [
      null,
      'SparkyFitness restore 0123456789abcdef',
      'Our production database',
      'SparkyFitness restore 0123456789abcdef, unfinished: uploads in ../../etc',
      'SparkyFitness restore 0123456789abcdef, unfinished: uploads in restored-20261227_101500/../x',
    ]) {
      expect(unfinishedRestoreOf(comment)).toBeNull();
    }
  });
});

describe('restoredSinceAdmitted', () => {
  const lookAt = async (databaseId: string) => {
    resetRestoreCheckForTests();
    query.mockResolvedValueOnce({
      rows: [{ active: false, database_id: databaseId }],
    });
    await restoreInProgress();
  };

  beforeEach(() => {
    query.mockReset();
    resetRestoreCheckForTests();
  });

  it('reports a swap after the database admitted on', async () => {
    await lookAt('1');
    await runAsWriteRequest(async () => {
      await lookAt('1');
      expect(restoredSinceAdmitted()).toBe(false);
      await lookAt('2');
      expect(restoredSinceAdmitted()).toBe(true);
    });
  });

  it('reports a swap for work admitted while the check failed', async () => {
    query.mockRejectedValueOnce(withCode('connect failed', 'ECONNREFUSED'));
    await restoreInProgress();
    await runAsWriteRequest(async () => {
      await lookAt('1');
      expect(restoredSinceAdmitted()).toBe(false);
      await lookAt('2');
      expect(restoredSinceAdmitted()).toBe(true);
    });
  });
});

describe('outsideWriteRequest', () => {
  it('leaves the write request, for timers that outlive it', () => {
    runAsWriteRequest(() => {
      expect(isWriteRequest()).toBe(true);
      expect(outsideWriteRequest(isWriteRequest)).toBe(false);
    });
  });
});

describe('markRestoreRunning', () => {
  it('stays running until every overlapping restore has ended', () => {
    expect(isRestoreRunning()).toBe(false);
    const endFirst = markRestoreRunning();
    const endSecond = markRestoreRunning();

    endFirst();
    endFirst();
    expect(isRestoreRunning()).toBe(true);

    endSecond();
    expect(isRestoreRunning()).toBe(false);
  });
});
