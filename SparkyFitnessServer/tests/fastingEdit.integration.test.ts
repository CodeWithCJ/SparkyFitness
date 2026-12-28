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
  const log = async (start_time: string, end_time: string) => {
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
  const editStart = {
    MCP: (fast_id: string, start_time: string) =>
      run({ action: 'update_fasting', fast_id, start_time }),
    'the app': async (fast_id: string, start_time: string) => {
      await request(app)
        .put(`/fasting/${fast_id}`)
        .set('x-test-user', userId)
        .send({ start_time })
        .expect(200);
    },
  };

  it.each(['MCP', 'the app'] as const)(
    'keeps the duration right when %s moves the start while MCP moves the end',
    async (editor) => {
      const fast_id = await log('2026-06-01T20:00:00Z', '2026-06-02T12:00:00Z');
      for (let round = 0; round < 10; round++) {
        const minute = String(round).padStart(2, '0');
        await Promise.all([
          editStart[editor](fast_id, `2026-06-01T19:${minute}:00Z`),
          run({
            action: 'update_fasting',
            fast_id,
            end_time: `2026-06-02T13:${minute}:00Z`,
          }),
        ]);
        const { rows } = await db.query(
          `SELECT start_time, end_time, duration_minutes
         FROM public.fasting_logs WHERE id = $1`,
          [fast_id]
        );
        expect(rows[0]).toEqual({
          start_time: new Date(`2026-06-01T19:${minute}:00Z`),
          end_time: new Date(`2026-06-02T13:${minute}:00Z`),
          duration_minutes: 18 * 60,
        });
      }
    }
  );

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
