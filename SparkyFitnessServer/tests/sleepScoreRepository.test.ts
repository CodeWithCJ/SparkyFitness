import { vi, beforeEach, describe, expect, it } from 'vitest';

const m = vi.hoisted(() => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../db/poolManager.js', () => ({
  getClient: m.getClient,
  getSystemClient: m.getSystemClient,
}));

import {
  backfillSleepScores,
  rescoreSleepEntry,
} from '../models/sleepScoreRepository.js';

type Call = { sql: string; params: unknown[] };

/** A client that answers by what the SQL selects, and records every statement. */
function fakeClient(
  rows: {
    entry?: Record<string, unknown> | null;
    previous?: Record<string, unknown>[];
    need?: number | null;
  },
  calls: Call[]
) {
  return {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (/UPDATE sleep_entries SET sparky_sleep_score/.test(sql)) {
        return { rows: [] };
      }
      if (/FROM profiles/.test(sql)) {
        return {
          rows: [{ baseline_sleep_need: rows.need ?? null }],
        };
      }
      if (/DISTINCT ON \(se\.entry_date\)/.test(sql)) {
        return { rows: rows.previous ?? [] };
      }
      if (/WHERE se\.id = \$1/.test(sql)) {
        return { rows: rows.entry ? [rows.entry] : [] };
      }
      return { rows: [] };
    }),
  };
}

const night = (overrides: Record<string, unknown> = {}) => ({
  id: 'e1',
  entry_date: '2026-11-02',
  bedtime: new Date('2026-11-01T23:00:00Z'),
  wake_time: new Date('2026-11-02T07:00:00Z'),
  duration_in_seconds: 8 * 3600,
  time_asleep_in_seconds: 7.5 * 3600,
  deep_sleep_seconds: 5400,
  light_sleep_seconds: 18000,
  rem_sleep_seconds: 5400,
  awake_sleep_seconds: 1800,
  awake_count: 1,
  record_timezone: null,
  record_utc_offset_minutes: null,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('rescoreSleepEntry', () => {
  it('scores the saved night and stores it without touching the device score', async () => {
    const calls: Call[] = [];
    m.getClient.mockResolvedValue(
      fakeClient({ entry: night(), need: 8 }, calls)
    );
    const score = await rescoreSleepEntry('u1', 'e1');
    expect(score).toBeGreaterThan(60);
    const update = calls.find((c) => /SET sparky_sleep_score/.test(c.sql));
    expect(update?.sql).not.toMatch(/sleep_score\s*=\s*\$/i.source);
    expect(update?.params).toEqual(['e1', 'u1', score]);
  });

  it('reads regularity from the previous nights, in the zone each was recorded in', async () => {
    const calls: Call[] = [];
    // Mid-sleep at 03:00 UTC on every night, recorded at +02:00 (05:00 local).
    const previous = [1, 2, 3].map((d) =>
      night({
        id: `p${d}`,
        bedtime: new Date(`2026-10-${27 + d - 1}T23:00:00Z`),
        wake_time: new Date(`2026-10-${27 + d}T07:00:00Z`),
        record_utc_offset_minutes: 120,
      })
    );
    m.getClient.mockResolvedValue(
      fakeClient(
        { entry: night({ record_utc_offset_minutes: 120 }), previous },
        calls
      )
    );
    const sameZoneScore = await rescoreSleepEntry('u1', 'e1');
    const lookback = calls.find((c) =>
      /DISTINCT ON \(se\.entry_date\)/.test(c.sql)
    );
    // The lookback excludes naps and looks only before this night.
    expect(lookback?.params).toEqual(['u1', '2026-11-02', 7, 10800]);

    // If the night was recorded at -04:00 instead of +02:00, its local
    // mid-sleep shifts by 6 hours from the +02:00 history, lowering regularity.
    m.getClient.mockResolvedValue(
      fakeClient(
        { entry: night({ record_utc_offset_minutes: -240 }), previous },
        calls
      )
    );
    const shiftedZoneScore = await rescoreSleepEntry('u1', 'e1');
    expect(sameZoneScore).not.toBeNull();
    expect(shiftedZoneScore).not.toBeNull();
    expect(sameZoneScore!).toBeGreaterThan(shiftedZoneScore!);
  });

  it('never throws: a failed score returns null so a sync is not failed', async () => {
    m.getClient.mockRejectedValue(new Error('pool exhausted'));
    await expect(rescoreSleepEntry('u1', 'e1')).resolves.toBeNull();
  });

  it('gives no score for an entry that does not exist', async () => {
    const calls: Call[] = [];
    m.getClient.mockResolvedValue(fakeClient({ entry: null }, calls));
    await expect(rescoreSleepEntry('u1', 'gone')).resolves.toBeNull();
    expect(calls.some((c) => /SET sparky_sleep_score/.test(c.sql))).toBe(false);
  });
});

describe('backfillSleepScores', () => {
  it('skips nights that keep failing, so they cannot block the rest of the history', async () => {
    const selectCalls: Call[] = [];
    m.getSystemClient.mockImplementation(async () => ({
      release: vi.fn(),
      query: vi.fn(async (sql: string, params: unknown[]) => {
        selectCalls.push({ sql, params });
        const skip = (params[1] as string[]) ?? [];
        const all = [
          { id: 'bad', user_id: 'u-bad' },
          { id: 'good', user_id: 'u-good' },
        ];
        return { rows: all.filter((r) => !skip.includes(r.id)) };
      }),
    }));
    m.getClient.mockImplementation(async (userId: string) => {
      if (userId === 'u-bad') throw new Error('boom');
      return fakeClient({ entry: night({ id: 'good' }) }, []);
    });

    expect(await backfillSleepScores()).toBe(1);
    // The next tick no longer selects the night that failed.
    expect(await backfillSleepScores()).toBe(1);
    expect(selectCalls[1]?.params[1]).toEqual(['bad']);
  });
});
