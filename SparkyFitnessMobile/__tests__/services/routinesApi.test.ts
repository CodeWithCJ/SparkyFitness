import type { RoutineItem, RoutinesResponse } from '@workspace/shared';
import {
  fetchRoutinesForDay,
  setRoutineDone,
} from '../../src/services/api/routinesApi';
import { apiFetch } from '../../src/services/api/apiClient';
import { getCacheRow, putCacheRows } from '../../src/offline/cacheStore';
import { CACHE_COLLECTIONS } from '../../src/offline/collections';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { __setOfflineDbForTests } from '../../src/offline/db';
import { getActiveServerConfigId } from '../../src/services/storage';
import type { OfflineDb } from '../../src/offline/types';
import type { ServerConfig } from '../../src/services/storage';
import { createTestDb } from '../helpers/offlineTestDb';

jest.mock('../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 'server-1'),
}));

const mockApiFetch = jest.mocked(apiFetch);
const server = { id: 'server-1' } as unknown as ServerConfig;
const date = '2026-12-20';

const routine = (id: string, over: Partial<RoutineItem> = {}): RoutineItem => ({
  id,
  name: `Routine ${id}`,
  display_name: null,
  routine_group: null,
  notes: null,
  schedule_type: 'daily',
  schedule_days_of_week: null,
  schedule_interval_days: null,
  schedule_start_date: null,
  reminder_times: null,
  due: true,
  done: null,
  streak: 0,
  ...over,
});

const savedDay = async (
  db: OfflineDb
): Promise<RoutinesResponse | undefined> => {
  const row = await getCacheRow(
    db,
    server.id,
    CACHE_COLLECTIONS.routines,
    date
  );
  return row?.payload as RoutinesResponse | undefined;
};

describe('setRoutineDone saved copy', () => {
  let db: OfflineDb & { close(): void };

  beforeEach(async () => {
    jest.clearAllMocks();
    db = await createTestDb();
    __setOfflineDbForTests(db);
    await putCacheRows(db, server.id, CACHE_COLLECTIONS.routines, [
      {
        key: date,
        payload: { date, routines: [routine('r1'), routine('r2')] },
      },
    ]);
  });

  afterEach(() => {
    __setOfflineDbForTests(null);
    db.close();
  });

  it('saves both ticks when two run at once and stores the confirmed streaks', async () => {
    let active = 0;
    let maxActive = 0;
    const tracked: OfflineDb = {
      ...db,
      transaction: async (task) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return await db.transaction(task);
        } finally {
          active -= 1;
        }
      },
    };
    __setOfflineDbForTests(tracked);
    mockApiFetch.mockImplementation(async ({ endpoint, body }) => {
      const id = endpoint.endsWith('/r1/log') ? 'r1' : 'r2';
      const { done } = body as { done: boolean };
      return {
        id,
        date,
        done,
        routine: routine(id, { done: true, streak: 1 }),
      };
    });

    await Promise.all([
      setRoutineDone('r1', date, true, server),
      setRoutineDone('r2', date, true, server),
    ]);

    expect(maxActive).toBe(1);
    const saved = await savedDay(db);
    expect(
      saved?.routines.map((item) => [item.id, item.done, item.streak])
    ).toEqual([
      ['r1', true, 1],
      ['r2', true, 1],
    ]);
  });

  it('stores the confirmed routine with its recomputed streak', async () => {
    mockApiFetch.mockResolvedValue({
      id: 'r1',
      date,
      done: true,
      routine: routine('r1', { done: true, streak: 5 }),
    });

    await setRoutineDone('r1', date, true, server);

    const saved = await savedDay(db);
    expect(saved?.routines.find((item) => item.id === 'r1')).toEqual(
      routine('r1', { done: true, streak: 5 })
    );
    expect(saved?.routines.find((item) => item.id === 'r2')).toEqual(
      routine('r2')
    );
  });

  it('does not write the saved copy after an account change', async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    mockApiFetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }) as never
    );

    const pending = setRoutineDone('r1', date, true, server);
    bumpAccountGeneration();
    resolveFetch({
      id: 'r1',
      date,
      done: true,
      routine: routine('r1', { done: true, streak: 5 }),
    });
    await pending;

    const saved = await savedDay(db);
    expect(saved?.routines.find((item) => item.id === 'r1')).toEqual(
      routine('r1')
    );
  });

  it('invalidates later cached days when a tick changes an earlier day', async () => {
    const earlier = '2026-12-19';
    const later = '2026-12-21';
    await putCacheRows(db, server.id, CACHE_COLLECTIONS.routines, [
      {
        key: earlier,
        payload: {
          date: earlier,
          routines: [routine('r1', { done: true, streak: 1 })],
        },
      },
      {
        key: later,
        payload: {
          date: later,
          routines: [routine('r1', { done: true, streak: 3 })],
        },
      },
    ]);
    mockApiFetch.mockResolvedValue({
      id: 'r1',
      date,
      done: true,
      routine: routine('r1', { done: true, streak: 2 }),
    });

    await setRoutineDone('r1', date, true, server);

    expect(
      await getCacheRow(db, server.id, CACHE_COLLECTIONS.routines, earlier)
    ).not.toBeNull();
    expect(
      await getCacheRow(db, server.id, CACHE_COLLECTIONS.routines, later)
    ).toBeNull();
  });

  it('does not let an earlier GET overwrite a tick saved while it was in flight', async () => {
    jest.mocked(getActiveServerConfigId).mockResolvedValue('server-1');
    let resolveGet: (value: unknown) => void = () => {};
    mockApiFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve;
        }) as never
    );

    const pendingGet = fetchRoutinesForDay(date);
    mockApiFetch.mockResolvedValueOnce({
      id: 'r1',
      date,
      done: true,
      routine: routine('r1', { done: true, streak: 4 }),
    });
    await setRoutineDone('r1', date, true, server);

    resolveGet({ date, routines: [routine('r1', { done: null, streak: 0 })] });
    await pendingGet;

    const saved = await savedDay(db);
    expect(saved?.routines.find((item) => item.id === 'r1')).toEqual(
      routine('r1', { done: true, streak: 4 })
    );
  });

  it('does not let an in-flight GET for a later day restore a stale streak after an earlier day is ticked', async () => {
    jest.mocked(getActiveServerConfigId).mockResolvedValue('server-1');
    const later = '2026-12-21';
    let resolveGet: (value: unknown) => void = () => {};
    mockApiFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve;
        }) as never
    );

    const pendingGet = fetchRoutinesForDay(later);
    mockApiFetch.mockResolvedValueOnce({
      id: 'r1',
      date,
      done: false,
      routine: routine('r1', { done: false, streak: 0 }),
    });
    await setRoutineDone('r1', date, false, server);

    resolveGet({
      date: later,
      routines: [routine('r1', { done: true, streak: 2 })],
    });
    await pendingGet;

    expect(
      await getCacheRow(db, server.id, CACHE_COLLECTIONS.routines, later)
    ).toBeNull();
  });
});
