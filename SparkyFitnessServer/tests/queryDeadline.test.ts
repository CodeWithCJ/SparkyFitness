import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isQueryDeadlineError,
  QueryDeadlineError,
  runReadOnlyWithDeadline,
} from '../db/queryDeadline.js';

describe('runReadOnlyWithDeadline', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs direct queries with no transaction wrapper when no options are supplied', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ ok: 1 }] });
    const release = vi.fn();

    const result = await runReadOnlyWithDeadline(
      { query, release },
      undefined,
      async (run) => {
        const res = await run('SELECT 1', ['a']);
        return res.rows[0];
      }
    );

    expect(result).toEqual({ ok: 1 });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('SELECT 1', ['a']);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith();
  });

  it('bounds statements with BEGIN READ ONLY and shrinking SET LOCAL statement_timeout', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    const calls: string[] = [];
    const query = vi.fn().mockImplementation(async (sql: string) => {
      calls.push(sql);
      if (sql === 'SELECT first') {
        vi.advanceTimersByTime(1_500);
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const deadlineMs = Date.now() + 5_000;

    await runReadOnlyWithDeadline(
      { query, release },
      { deadlineMs },
      async (run) => {
        await run('SELECT first');
        await run('SELECT second', ['p']);
      }
    );

    expect(calls).toEqual([
      'BEGIN READ ONLY',
      "SET LOCAL statement_timeout = '5000ms'",
      'SELECT first',
      "SET LOCAL statement_timeout = '3500ms'",
      'SELECT second',
      'COMMIT',
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith();
  });

  it('rolls back and releases the client when PostgreSQL cancels a statement (57014)', async () => {
    const calls: string[] = [];
    const timeoutErr = Object.assign(
      new Error('canceling statement due to statement timeout'),
      { code: '57014' }
    );
    const query = vi.fn().mockImplementation(async (sql: string) => {
      calls.push(sql);
      if (sql === 'SELECT slow') {
        throw timeoutErr;
      }
      return { rows: [] };
    });
    const release = vi.fn();

    await expect(
      runReadOnlyWithDeadline(
        { query, release },
        { deadlineMs: Date.now() + 2_000 },
        async (run) => run('SELECT slow')
      )
    ).rejects.toThrow('canceling statement due to statement timeout');

    expect(isQueryDeadlineError(timeoutErr)).toBe(true);
    expect(calls).toEqual([
      'BEGIN READ ONLY',
      expect.stringMatching(/^SET LOCAL statement_timeout = '\d+ms'$/),
      'SELECT slow',
      'ROLLBACK',
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith();
  });

  it('destroys the pooled client when ROLLBACK also fails', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql === 'SELECT broken' || sql === 'ROLLBACK') {
        throw new Error('socket closed');
      }
      return { rows: [] };
    });
    const release = vi.fn();

    await expect(
      runReadOnlyWithDeadline(
        { query, release },
        { deadlineMs: Date.now() + 2_000 },
        async (run) => run('SELECT broken')
      )
    ).rejects.toThrow('socket closed');

    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('rejects immediately and releases without running SQL when already aborted or expired', async () => {
    const query = vi.fn();
    const release = vi.fn();
    const controller = new AbortController();
    controller.abort();

    await expect(
      runReadOnlyWithDeadline(
        { query, release },
        { deadlineMs: Date.now() + 5_000, signal: controller.signal },
        async (run) => run('SELECT never')
      )
    ).rejects.toBeInstanceOf(QueryDeadlineError);

    expect(query).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith();
  });

  it('aborts before submitting the read and destroys the client if the deadline expires right after SET LOCAL completes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    const calls: string[] = [];
    const query = vi.fn().mockImplementation((sql: string) => {
      calls.push(sql);
      if (sql.startsWith('SET LOCAL statement_timeout')) {
        return Promise.resolve({ rows: [] }).then((res) => {
          vi.setSystemTime(new Date('2026-12-23T14:00:01.000Z'));
          return res;
        });
      }
      return Promise.resolve({ rows: [] });
    });
    const release = vi.fn();

    await expect(
      runReadOnlyWithDeadline(
        { query, release },
        { deadlineMs: Date.now() + 500 },
        async (run) => run('SELECT too_late')
      )
    ).rejects.toBeInstanceOf(QueryDeadlineError);

    expect(calls).toEqual([
      'BEGIN READ ONLY',
      "SET LOCAL statement_timeout = '500ms'",
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('destroys the pooled client when BEGIN READ ONLY stalls past the deadline', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    const calls: string[] = [];
    const query = vi.fn().mockImplementation((sql: string) => {
      calls.push(sql);
      return new Promise(() => undefined);
    });
    const release = vi.fn();

    const pending = runReadOnlyWithDeadline(
      { query, release },
      { deadlineMs: Date.now() + 200 },
      async (run) => run('SELECT never')
    );
    const assertion =
      expect(pending).rejects.toBeInstanceOf(QueryDeadlineError);
    await vi.advanceTimersByTimeAsync(200);
    await assertion;

    expect(calls).toEqual(['BEGIN READ ONLY']);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('destroys the pooled client without queuing ROLLBACK when SET LOCAL stalls past the deadline', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    const calls: string[] = [];
    const query = vi.fn().mockImplementation((sql: string) => {
      calls.push(sql);
      if (sql.startsWith('SET LOCAL statement_timeout')) {
        return new Promise(() => undefined);
      }
      return Promise.resolve({ rows: [] });
    });
    const release = vi.fn();

    const pending = runReadOnlyWithDeadline(
      { query, release },
      { deadlineMs: Date.now() + 100 },
      async (run) => run('SELECT never')
    );
    const assertion =
      expect(pending).rejects.toBeInstanceOf(QueryDeadlineError);
    await vi.advanceTimersByTimeAsync(100);
    await assertion;

    expect(calls).toEqual([
      'BEGIN READ ONLY',
      "SET LOCAL statement_timeout = '100ms'",
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('skips COMMIT and destroys the client when the deadline expires after work finishes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    const calls: string[] = [];
    const query = vi.fn().mockImplementation((sql: string) => {
      calls.push(sql);
      return Promise.resolve({ rows: [{ ok: 1 }] });
    });
    const release = vi.fn();

    await expect(
      runReadOnlyWithDeadline(
        { query, release },
        { deadlineMs: Date.now() + 200 },
        async (run) => {
          const res = await run('SELECT 1');
          vi.setSystemTime(new Date('2026-12-23T14:00:01.000Z'));
          return res;
        }
      )
    ).rejects.toBeInstanceOf(QueryDeadlineError);

    expect(calls).toEqual([
      'BEGIN READ ONLY',
      "SET LOCAL statement_timeout = '200ms'",
      'SELECT 1',
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('destroys the client if ROLLBACK stalls after a 57014 statement timeout', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    const timeoutErr = Object.assign(
      new Error('canceling statement due to statement timeout'),
      { code: '57014' }
    );
    let rejectRollback!: (err: Error) => void;
    const calls: string[] = [];
    const query = vi.fn().mockImplementation((sql: string) => {
      calls.push(sql);
      if (sql === 'SELECT slow') {
        return Promise.reject(timeoutErr);
      }
      if (sql === 'ROLLBACK') {
        return new Promise((_resolve, reject) => {
          rejectRollback = reject;
        });
      }
      return Promise.resolve({ rows: [] });
    });
    const release = vi.fn().mockImplementation((destroy?: boolean) => {
      if (destroy) {
        rejectRollback(new Error('Connection terminated unexpectedly'));
      }
    });

    const pending = runReadOnlyWithDeadline(
      { query, release },
      { deadlineMs: Date.now() + 200 },
      async (run) => run('SELECT slow')
    );
    const assertion = expect(pending).rejects.toThrow(
      'canceling statement due to statement timeout'
    );
    await vi.advanceTimersByTimeAsync(200);
    await assertion;

    expect(calls).toEqual([
      'BEGIN READ ONLY',
      "SET LOCAL statement_timeout = '200ms'",
      'SELECT slow',
      'ROLLBACK',
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('absorbs late rejection from a stalled query when client destruction closes the socket', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    let rejectStalled!: (err: Error) => void;
    const query = vi.fn().mockImplementation((sql: string) => {
      if (sql === 'SELECT stalled') {
        return new Promise((_resolve, reject) => {
          rejectStalled = reject;
        });
      }
      return Promise.resolve({ rows: [] });
    });
    const release = vi.fn().mockImplementation((destroy?: boolean) => {
      if (destroy) {
        rejectStalled(new Error('Connection terminated unexpectedly'));
      }
    });

    const pending = runReadOnlyWithDeadline(
      { query, release },
      { deadlineMs: Date.now() + 100 },
      async (run) => run('SELECT stalled')
    );
    const assertion =
      expect(pending).rejects.toBeInstanceOf(QueryDeadlineError);
    await vi.advanceTimersByTimeAsync(100);
    await assertion;

    expect(release).toHaveBeenCalledWith(true);
  });
});
