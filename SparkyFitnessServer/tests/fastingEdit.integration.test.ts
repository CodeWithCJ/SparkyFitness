/**
 * update_fasting and the app's edit read a fast, work out its duration and
 * write it back. Two edits at once must not leave a duration that differs from the saved times,
 * and no edit may put a fast on top of another.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import express from 'express';
import type pg from 'pg';
// @ts-expect-error TS(7016): supertest ships no types.
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { buildCheckinTools } from '../ai/tools/checkinTools.js';
import { endPool } from '../db/poolManager.js';
import fastingRepository from '../models/fastingRepository.js';
import fastingRoutes from '../routes/fastingRoutes.js';
import { hasTestDatabase, ownerClient } from './helpers/singleClientPool.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = req.get('x-test-user')!;
    next();
  },
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default:
    () =>
    (
      _req: express.Request,
      _res: express.Response,
      next: express.NextFunction
    ) =>
      next(),
}));

describe.runIf(hasTestDatabase())('update_fasting on a real database', () => {
  let db: pg.Client;
  const userId = randomUUID();
  const run = (input: Record<string, unknown>) =>
    buildCheckinTools(userId, 'UTC').sparky_manage_checkin.execute!(
      input as never,
      toolOpts
    );
  const log = async (start_time: string, end_time?: string) => {
    expect(
      await run({ action: 'log_fasting', start_time, end_time })
    ).toContain('Fasting window logged');
    const { rows } = await db.query(
      'SELECT id FROM public.fasting_logs WHERE user_id = $1 AND start_time = $2',
      [userId, start_time]
    );
    return rows[0].id as string;
  };

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `fasting-edit-${userId}@example.test`]
    );
  });

  beforeEach(async () => {
    await db.query('DELETE FROM public.fasting_logs WHERE user_id = $1', [
      userId,
    ]);
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  const app = express().use(express.json()).use('/fasting', fastingRoutes);
  const asUser = (call: request.Test) => call.set('x-test-user', userId);

  // Resolves once a session is stuck waiting for the per-user fasting lock.
  const waitForBlockedEdit = async () => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const waiting = await db.query(
        "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted"
      );
      if (waiting.rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The second edit never waited for the lock.');
  };

  it.each([
    {
      first: 'an MCP edit',
      savedEnd: '2026-06-02T12:00:00Z',
      pausedWrite: 'updateFast' as const,
      write: (fast_id: string) =>
        run({
          action: 'update_fasting',
          fast_id,
          start_time: '2026-06-01T19:00:00Z',
        }),
      then: { end_time: '2026-06-02T13:00:00Z' },
      end: '2026-06-02T13:00:00Z',
      minutes: 18 * 60,
    },
    {
      first: "the app's edit",
      savedEnd: '2026-06-02T12:00:00Z',
      pausedWrite: 'updateFast' as const,
      write: async (fast_id: string) => {
        await asUser(request(app).put(`/fasting/${fast_id}`))
          .send({ start_time: '2026-06-01T19:00:00Z' })
          .expect(200);
      },
      then: { end_time: '2026-06-02T13:00:00Z' },
      end: '2026-06-02T13:00:00Z',
      minutes: 18 * 60,
    },
    {
      first: "the app's end of a running fast",
      savedEnd: undefined,
      pausedWrite: 'endFast' as const,
      write: async (fast_id: string) => {
        await asUser(request(app).post('/fasting/end'))
          .send({ id: fast_id, end_time: '2026-06-02T12:00:00Z' })
          .expect(200);
      },
      then: { start_time: '2026-06-01T19:00:00Z' },
      end: '2026-06-02T12:00:00Z',
      minutes: 17 * 60,
    },
  ])(
    'makes an MCP edit wait for $first that has read but not written',
    async ({ savedEnd, pausedWrite, write, then, end, minutes }) => {
      const fast_id = await log('2026-06-01T20:00:00Z', savedEnd);
      const original = fastingRepository[pausedWrite] as (
        ...args: unknown[]
      ) => Promise<unknown>;
      let markPaused!: () => void;
      let resume!: () => void;
      const paused = new Promise<void>((resolve) => (markPaused = resolve));
      const resumed = new Promise<void>((resolve) => (resume = resolve));
      const spy = vi
        .spyOn(fastingRepository, pausedWrite)
        .mockImplementationOnce(async (...args: unknown[]) => {
          markPaused();
          await resumed;
          return original(...args);
        });

      const first = Promise.resolve(write(fast_id));
      let second: Promise<unknown> | undefined;
      try {
        await Promise.race([paused, first]);
        expect(spy).toHaveBeenCalledTimes(1);
        second = Promise.resolve(
          run({ action: 'update_fasting', fast_id, ...then })
        );
        await waitForBlockedEdit();
      } finally {
        resume();
        await Promise.allSettled([first, second]);
        spy.mockRestore();
      }
      await first;
      expect(await second).toContain('Fast updated');

      const { rows } = await db.query(
        `SELECT start_time, end_time, duration_minutes, status
         FROM public.fasting_logs WHERE id = $1`,
        [fast_id]
      );
      expect(rows[0]).toEqual({
        start_time: new Date('2026-06-01T19:00:00Z'),
        end_time: new Date(end),
        duration_minutes: minutes,
        status: 'COMPLETED',
      });
    }
  );

  it('leaves no running fast behind when logging a cancelled one fails', async () => {
    const spy = vi
      .spyOn(fastingRepository, 'updateFast')
      .mockRejectedValueOnce(new Error('connection lost'));
    try {
      expect(
        await run({
          action: 'log_fasting',
          start_time: '2026-06-01T20:00:00Z',
          fasting_status: 'CANCELLED',
        })
      ).toContain('DB_ERROR');
    } finally {
      spy.mockRestore();
    }
    const { rows } = await db.query(
      'SELECT id FROM public.fasting_logs WHERE user_id = $1',
      [userId]
    );
    expect(rows).toEqual([]);
  });

  it('refuses an edit that reaches another fast, but not one that keeps its own time', async () => {
    const fast_id = await log('2026-06-01T20:00:00Z', '2026-06-02T12:00:00Z');
    await log('2026-06-02T20:00:00Z', '2026-06-03T12:00:00Z');

    expect(
      await run({
        action: 'update_fasting',
        fast_id,
        end_time: '2026-06-02T22:00:00Z',
      })
    ).toContain('overlap another fast');
    expect(
      await run({
        action: 'update_fasting',
        fast_id,
        end_time: '2026-06-02T14:00:00Z',
      })
    ).toContain('18h 0m');
  });
});
