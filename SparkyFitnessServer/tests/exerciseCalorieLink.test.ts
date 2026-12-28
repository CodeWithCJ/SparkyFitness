import { vi, beforeEach, describe, expect, it } from 'vitest';
import {
  CALORIE_LINK_MATCH_SLACK_MS,
  calorieLinkSideOf,
  isSyncedLinkableSource,
  distributeCountedCalories,
  isAppLoggedWorkoutSource,
  isCalorieLinkWorkoutSource,
  matchCalorieLink,
  resolveLinkedCalories,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  clearCalorieLink,
  clearCalorieLinkOfEntryWithClient,
  setCalorieLinkWithClient,
  clearCalorieLinksOfEntriesWithClient,
  restoreSessionCalorieLinkWithClient,
  getCalorieLinkSuggestions,
  reapplyCalorieLinkWithClient,
  setCalorieLink,
} from '../services/exerciseCalorieLinkService.js';

vi.mock('../db/poolManager', () => ({ getClient: vi.fn() }));
vi.mock('../utils/timezoneLoader', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));

describe('resolveLinkedCalories', () => {
  const base = { manualTotal: 475, syncedTotal: 425 };

  it('counts one side and zeroes the other', () => {
    expect(
      resolveLinkedCalories({ ...base, resolution: 'sparkyfitness' })
    ).toEqual({
      manualCounted: null,
      syncedCounted: 0,
    });
    expect(resolveLinkedCalories({ ...base, resolution: 'synced' })).toEqual({
      manualCounted: 0,
      syncedCounted: null,
    });
  });

  it('picks the higher or lower estimate', () => {
    expect(resolveLinkedCalories({ ...base, resolution: 'higher' })).toEqual({
      manualCounted: null,
      syncedCounted: 0,
    });
    expect(resolveLinkedCalories({ ...base, resolution: 'lower' })).toEqual({
      manualCounted: 0,
      syncedCounted: null,
    });
  });

  it('averages and accepts a custom total on the SparkyFitness side', () => {
    expect(resolveLinkedCalories({ ...base, resolution: 'average' })).toEqual({
      manualCounted: 450,
      syncedCounted: 0,
    });
    expect(
      resolveLinkedCalories({
        ...base,
        resolution: 'custom',
        customCalories: 430.26,
      })
    ).toEqual({ manualCounted: 430.3, syncedCounted: 0 });
  });
});

describe('calorieLinkSideOf', () => {
  it('reads the side from the source when the link has no role', () => {
    expect(calorieLinkSideOf({ source: 'manual' })).toBe('manual');
    expect(calorieLinkSideOf({ source: 'Hevy' })).toBe('manual');
    expect(calorieLinkSideOf({ source: 'Garmin' })).toBe('synced');
  });

  it('reads the side from the role for two synced workouts', () => {
    expect(
      calorieLinkSideOf({ source: 'HealthKit', calorie_link_role: 'primary' })
    ).toBe('manual');
    expect(
      calorieLinkSideOf({ source: 'Garmin', calorie_link_role: 'secondary' })
    ).toBe('synced');
  });

  it('offers linking only on a synced source', () => {
    expect(isSyncedLinkableSource('Garmin')).toBe(true);
    expect(isSyncedLinkableSource('HealthKit')).toBe(true);
    expect(isSyncedLinkableSource('manual')).toBe(false);
    expect(isSyncedLinkableSource('Hevy')).toBe(false);
    expect(isSyncedLinkableSource(null)).toBe(false);
    expect(isSyncedLinkableSource('Workout Preset')).toBe(false);
    expect(isSyncedLinkableSource('Workout Plan')).toBe(false);
    expect(isSyncedLinkableSource(' workout plan ')).toBe(false);
  });
});

describe('distributeCountedCalories', () => {
  it('splits in proportion to the estimates and adds back up', () => {
    const parts = distributeCountedCalories([300, 100, 100], 450);
    expect(parts).toEqual([270, 90, 90]);
    expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(450, 5);
  });

  it('settles rounding on the largest share', () => {
    const parts = distributeCountedCalories([1, 1, 1], 100);
    expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 5);
  });

  it('splits equally when every estimate is 0, and gives 0 for 0', () => {
    expect(distributeCountedCalories([0, 0], 10)).toEqual([5, 5]);
    expect(distributeCountedCalories([300, 100], 0)).toEqual([0, 0]);
  });
});

describe('matchCalorieLink', () => {
  const synced = { startMs: 1_000_000_000, endMs: 1_000_000_000 + 3_600_000 };
  const inside = synced.startMs + 600_000;

  it('matches when every set time falls in the window, with slack', () => {
    expect(
      matchCalorieLink(
        { setTimesMs: [inside, inside + 60_000], window: null },
        synced
      )
    ).toBe('sets_within');
    expect(
      matchCalorieLink(
        {
          setTimesMs: [synced.startMs - CALORIE_LINK_MATCH_SLACK_MS],
          window: null,
        },
        synced
      )
    ).toBe('sets_within');
  });

  it('does not match when a set time is outside, whatever the entry window says', () => {
    expect(
      matchCalorieLink(
        { setTimesMs: [inside, synced.endMs + 3_600_000], window: synced },
        synced
      )
    ).toBeNull();
  });

  it('falls back to window overlap when there are no set times', () => {
    expect(
      matchCalorieLink(
        { setTimesMs: [], window: { startMs: inside, endMs: inside + 1000 } },
        synced
      )
    ).toBe('overlap');
    expect(
      matchCalorieLink(
        {
          setTimesMs: [],
          window: {
            startMs: synced.endMs + 7_200_000,
            endMs: synced.endMs + 8_000_000,
          },
        },
        synced
      )
    ).toBeNull();
  });

  it('has no opinion without a synced window or any times', () => {
    expect(
      matchCalorieLink({ setTimesMs: [inside], window: null }, null)
    ).toBeNull();
    expect(
      matchCalorieLink({ setTimesMs: [], window: null }, synced)
    ).toBeNull();
  });
});

type Row = Record<string, unknown>;
const manualRow = (over: Row = {}): Row => ({
  id: 'm1',
  entry_date: '2026-10-23',
  entry_time: '10:00:00',
  record_timezone: null,
  duration_minutes: 50,
  elapsed_time_seconds: null,
  calories_burned: 475,
  calorie_link_id: null,
  calorie_link_resolution: null,
  calorie_link_role: null,
  source: 'manual',
  exercise_name: 'Bench Press',
  ...over,
});
const syncedRow = (over: Row = {}): Row => ({
  ...manualRow(),
  id: 's1',
  entry_time: '09:55:00',
  duration_minutes: 60,
  calories_burned: 425,
  source: 'Garmin',
  source_id: 'g-1',
  exercise_preset_entry_id: null,
  exercise_name: 'Other workout',
  ...over,
});

const client = { query: vi.fn(), release: vi.fn() };
const answer = (rules: Array<[RegExp, Row[]]>) =>
  client.query.mockImplementation(async (sql: string) => {
    const hit = rules.find(([re]) => re.test(String(sql)));
    return { rows: hit ? hit[1] : [] };
  });
const updates = () =>
  client.query.mock.calls.filter(([sql]) =>
    /^\s*UPDATE exercise_entries/.test(String(sql))
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue(client as never);
});

describe('getCalorieLinkSuggestions', () => {
  it('ranks a candidate whose window holds every set time first', async () => {
    const at = new Date('2026-10-23T10:20:00Z');
    answer([
      [/FROM exercise_entry_sets/, [{ completed_at: at }]],
      [
        /NOT IN \('manual', 'sparky'\)/,
        [
          syncedRow({
            id: 's-early',
            entry_time: '06:00:00',
            duration_minutes: 30,
          }),
          syncedRow({ id: 's-match' }),
        ],
      ],
      [/WHERE user_id = \$2/, [manualRow()]],
    ]);

    const result = await getCalorieLinkSuggestions('u1', 'u1', 'm1');

    expect(result.manual_total_calories).toBe(475);
    expect(result.link).toBeNull();
    expect(result.candidates.map((c) => [c.id, c.match])).toEqual([
      ['s-match', 'sets_within'],
      ['s-early', null],
    ]);
    expect(result.candidates[0]).toMatchObject({
      start_time: '09:55',
      source: 'Garmin',
    });
  });

  it('offers a synced strength session once, summed over its exercises', async () => {
    answer([
      [/FROM exercise_entry_sets/, []],
      [
        /NOT IN \('manual', 'sparky'\)/,
        [
          syncedRow({
            id: 'g-a',
            exercise_preset_entry_id: 'pe-1',
            preset_name: 'Strength',
            entry_time: '09:55:00',
            duration_minutes: 20,
            calories_burned: 200,
          }),
          syncedRow({
            id: 'g-b',
            exercise_preset_entry_id: 'pe-1',
            preset_name: 'Strength',
            entry_time: '10:15:00',
            duration_minutes: 40,
            calories_burned: 273,
          }),
          syncedRow({ id: 'cardio', entry_time: '06:00:00' }),
        ],
      ],
      [/WHERE user_id = \$2/, [manualRow()]],
    ]);

    const result = await getCalorieLinkSuggestions('u1', 'u1', 'm1');

    expect(result.candidates).toHaveLength(2);
    const session = result.candidates.find((c) => c.id === 'g-a');
    expect(session).toMatchObject({
      name: 'Strength',
      start_time: '09:55',
      duration_minutes: 60,
      calories_burned: 473,
      match: 'overlap',
    });
    expect(result.candidates.some((c) => c.id === 'g-b')).toBe(false);
  });

  it('reports a linked session by the id the sheet offers', async () => {
    answer([
      [/FROM exercise_entry_sets/, []],
      [
        /NOT IN \('manual', 'sparky'\)/,
        [
          syncedRow({
            id: 'g-a',
            exercise_preset_entry_id: 'pe-1',
            calorie_link_id: 'link-1',
          }),
          syncedRow({
            id: 'g-b',
            exercise_preset_entry_id: 'pe-1',
            calorie_link_id: 'link-1',
          }),
        ],
      ],
      [
        /WHERE user_id = \$2/,
        [
          manualRow({
            calorie_link_id: 'link-1',
            calorie_link_resolution: 'average',
          }),
        ],
      ],
    ]);

    const result = await getCalorieLinkSuggestions('u1', 'u1', 'm1');

    expect(result.link).toEqual({
      resolution: 'average',
      synced_entry_id: 'g-a',
      supplies: { exercises: 'this', route: 'other', heart_rate: 'other' },
    });
  });

  it('refuses a synced entry with no source id or Active Calories as the anchor', async () => {
    for (const over of [
      { source_id: null },
      { exercise_name: 'Active Calories' },
    ]) {
      answer([[/WHERE user_id = \$2/, [syncedRow(over)]]]);
      await expect(
        getCalorieLinkSuggestions('u1', 'u1', 's1')
      ).rejects.toMatchObject({ status: 400 });
    }
  });

  it('takes a single synced entry as the anchor and offers other sources only', async () => {
    answer([
      [/WHERE user_id = \$2/, [syncedRow({ id: 'hk', source: 'HealthKit' })]],
      [
        /NOT IN \('manual', 'sparky'\)/,
        [syncedRow({ id: 'g1', entry_time: '10:02:00', duration_minutes: 30 })],
      ],
    ]);

    const result = await getCalorieLinkSuggestions('u1', 'u1', 'hk');

    expect(result.anchor_synced).toBe(true);
    expect(result.candidates.map((c) => [c.id, c.match])).toEqual([
      ['g1', 'overlap'],
    ]);
  });

  it('offers a same-source copy only when the two overlap', async () => {
    answer([
      [
        /WHERE user_id = \$2/,
        [syncedRow({ id: 'hc', source: 'Health Connect', source_id: 'a' })],
      ],
      [
        /NOT IN \('manual', 'sparky'\)/,
        [
          syncedRow({ id: 'near', source: 'Health Connect', source_id: 'b' }),
          syncedRow({
            id: 'later',
            source: 'Health Connect',
            source_id: 'c',
            entry_time: '18:00:00',
          }),
        ],
      ],
    ]);

    const result = await getCalorieLinkSuggestions('u1', 'u1', 'hc');

    expect(result.candidates.map((c) => c.id)).toEqual(['near']);
  });

  it('refuses a synced anchor already linked from a logged workout', async () => {
    answer([
      [/WHERE user_id = \$2/, [syncedRow({ calorie_link_id: 'link-1' })]],
      [/calorie_link_id = \$2::uuid AND id <> /, [{ source: 'manual' }]],
    ]);
    await expect(
      getCalorieLinkSuggestions('u1', 'u1', 's1')
    ).rejects.toMatchObject({ status: 409 });
  });

  it('shows a link from the other side of a pair', async () => {
    answer([
      [
        /WHERE user_id = \$2/,
        [
          syncedRow({
            id: 'g1',
            calorie_link_id: 'link-1',
            calorie_link_resolution: 'sparkyfitness',
            calorie_link_role: 'secondary',
          }),
        ],
      ],
      [/calorie_link_id = \$2::uuid AND id <> /, [{ source: 'HealthKit' }]],
      [
        /NOT IN \('manual', 'sparky'\)/,
        [
          syncedRow({
            id: 'hk',
            source: 'HealthKit',
            calorie_link_id: 'link-1',
            calorie_link_resolution: 'sparkyfitness',
            calorie_link_role: 'primary',
          }),
        ],
      ],
    ]);

    const result = await getCalorieLinkSuggestions('u1', 'u1', 'g1');

    // The other entry counts, which from this side is the synced one. With no
    // stored choice it reads as the Diary merges it.
    expect(result.link).toEqual({
      resolution: 'synced',
      synced_entry_id: 'hk',
      supplies: { exercises: 'other', route: 'this', heart_rate: 'this' },
    });
  });

  it('is a 404 for an entry that is not there', async () => {
    answer([]);
    await expect(
      getCalorieLinkSuggestions('u1', 'u1', 'nope')
    ).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('setCalorieLink', () => {
  const body = (resolution: string, extra: Row = {}) =>
    ({ synced_entry_id: 's1', resolution, ...extra }) as never;

  it.each(['Health Connect', 'HealthKit'])(
    'links a zero-calorie Hevy strength session to %s without losing its measured calories',
    async (source) => {
      answer([
        [/id = \$1 AND user_id = \$2 FOR UPDATE/, [syncedRow({ source })]],
        [
          /WHERE user_id = \$2/,
          [
            manualRow({
              id: 'h1',
              source: 'Hevy',
              source_id: 'workout_0',
              calories_burned: 0,
            }),
            manualRow({
              id: 'h2',
              source: 'Hevy',
              source_id: 'workout_1',
              calories_burned: 0,
            }),
          ],
        ],
      ]);

      const result = await setCalorieLink('u1', 'u1', 'h1', body('synced'));

      expect(result.applied).toEqual([
        { entry_id: 'h1', calories_applied: 0 },
        { entry_id: 'h2', calories_applied: 0 },
      ]);
      expect(updates().map((call) => [call[1][0], call[1][2]])).toEqual([
        ['h1', 0],
        ['h2', 0],
        ['s1', null],
      ]);
    }
  );

  it('counts the SparkyFitness estimate and zeroes the synced side', async () => {
    answer([
      [/id = \$1 AND user_id = \$2 FOR UPDATE/, [syncedRow()]],
      [/WHERE user_id = \$2/, [manualRow()]],
    ]);

    const result = await setCalorieLink(
      'u1',
      'u1',
      'm1',
      body('sparkyfitness')
    );
    expect(result).toEqual({
      applied: [{ entry_id: 'm1', calories_applied: null }],
    });

    const calls = updates();
    expect(calls).toHaveLength(2);
    // [entry id, user, applied, link id, resolution]
    expect(calls[0]![1]).toEqual([
      'm1',
      'u1',
      null,
      expect.any(String),
      'sparkyfitness',
      null,
      ['exercises'],
    ]);
    expect(calls[1]![1]).toEqual([
      's1',
      'u1',
      0,
      calls[0]![1][3],
      'sparkyfitness',
      null,
      ['route', 'heart_rate'],
    ]);
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('links two synced workouts, the one opened counting as primary', async () => {
    answer([
      [
        /id = \$1 AND user_id = \$2 FOR UPDATE/,
        [syncedRow({ id: 'g1', calories_burned: 425 })],
      ],
      [
        /WHERE user_id = \$2/,
        [
          syncedRow({
            id: 'hk',
            source: 'HealthKit',
            source_id: 'hk-1',
            calories_burned: 485,
          }),
        ],
      ],
    ]);

    const result = await setCalorieLink(
      'u1',
      'u1',
      'hk',
      body('higher', { synced_entry_id: 'g1' })
    );

    expect(result).toEqual({
      applied: [{ entry_id: 'hk', calories_applied: null }],
    });
    const calls = updates();
    expect(calls.map((c) => [c[1][0], c[1][2], c[1][5]])).toEqual([
      ['hk', null, 'primary'],
      ['g1', 0, 'secondary'],
    ]);
  });

  it('refuses two workouts from the same source that do not overlap', async () => {
    answer([
      [
        /id = \$1 AND user_id = \$2 FOR UPDATE/,
        [syncedRow({ source: 'HealthKit', entry_time: '18:00:00' })],
      ],
      [
        /WHERE user_id = \$2/,
        [syncedRow({ id: 'hk', source: 'HealthKit', source_id: 'hk-1' })],
      ],
    ]);
    await expect(
      setCalorieLink('u1', 'u1', 'hk', body('higher'))
    ).rejects.toMatchObject({ status: 400 });
  });

  it('spreads an averaged total over a strength session', async () => {
    answer([
      [/id = \$1 AND user_id = \$2 FOR UPDATE/, [syncedRow()]],
      [
        /WHERE user_id = \$2/,
        [
          manualRow({ id: 'a', calories_burned: 300 }),
          manualRow({ id: 'b', calories_burned: 175 }),
        ],
      ],
    ]);

    await setCalorieLink('u1', 'u1', 'a', body('average'));

    const calls = updates();
    expect(calls.map((c) => [c[1][0], c[1][2]])).toEqual([
      ['a', 284.2],
      ['b', 165.8],
      ['s1', 0],
    ]);
  });

  it('links every exercise of a synced strength session', async () => {
    answer([
      [
        /id = \$1 AND user_id = \$2 FOR UPDATE/,
        [syncedRow({ id: 'g-a', exercise_preset_entry_id: 'pe-1' })],
      ],
      [
        /exercise_preset_entry_id = \$2\s+ORDER BY/,
        [
          syncedRow({
            id: 'g-a',
            exercise_preset_entry_id: 'pe-1',
            calories_burned: 200,
          }),
          syncedRow({
            id: 'g-b',
            exercise_preset_entry_id: 'pe-1',
            calories_burned: 273,
          }),
        ],
      ],
      [/WHERE user_id = \$2/, [manualRow()]],
    ]);

    await setCalorieLink(
      'u1',
      'u1',
      'm1',
      body('sparkyfitness', { synced_entry_id: 'g-a' })
    );

    const calls = updates();
    expect(calls.map((c) => [c[1][0], c[1][2]])).toEqual([
      ['m1', null],
      ['g-a', 0],
      ['g-b', 0],
    ]);
    expect(calls[1]![1][3]).toBe(calls[0]![1][3]);
    expect(calls[2]![1][3]).toBe(calls[0]![1][3]);
  });

  it.each([
    // Summed synced side is 575, above the 475 logged: only the whole-session
    // total makes `higher` keep the synced side (the picked row alone, 300,
    // would not), and `average` is (475 + 575) / 2.
    [
      'higher',
      [
        ['m1', 0],
        ['g-a', null],
        ['g-b', null],
      ],
    ],
    [
      'average',
      [
        ['m1', 525],
        ['g-a', 0],
        ['g-b', 0],
      ],
    ],
  ] as const)(
    'resolves %s from the summed calories of a synced session',
    async (resolution, expected) => {
      answer([
        [
          /id = \$1 AND user_id = \$2 FOR UPDATE/,
          [syncedRow({ id: 'g-a', exercise_preset_entry_id: 'pe-1' })],
        ],
        [
          /exercise_preset_entry_id = \$2\s+ORDER BY/,
          [
            syncedRow({
              id: 'g-a',
              exercise_preset_entry_id: 'pe-1',
              calories_burned: 300,
            }),
            syncedRow({
              id: 'g-b',
              exercise_preset_entry_id: 'pe-1',
              calories_burned: 275,
            }),
          ],
        ],
        [/WHERE user_id = \$2/, [manualRow()]],
      ]);

      await setCalorieLink(
        'u1',
        'u1',
        'm1',
        body(resolution, { synced_entry_id: 'g-a' })
      );

      expect(updates().map((c) => [c[1][0], c[1][2]])).toEqual(expected);
    }
  );

  it('refuses a session when one of its exercises is linked elsewhere', async () => {
    answer([
      [
        /id = \$1 AND user_id = \$2 FOR UPDATE/,
        [syncedRow({ id: 'g-a', exercise_preset_entry_id: 'pe-1' })],
      ],
      [
        /exercise_preset_entry_id = \$2\s+ORDER BY/,
        [
          syncedRow({ id: 'g-a', exercise_preset_entry_id: 'pe-1' }),
          syncedRow({
            id: 'g-b',
            exercise_preset_entry_id: 'pe-1',
            calorie_link_id: 'other',
          }),
        ],
      ],
      [/WHERE user_id = \$2/, [manualRow()]],
    ]);

    await expect(
      setCalorieLink(
        'u1',
        'u1',
        'm1',
        body('synced', { synced_entry_id: 'g-a' })
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(updates()).toHaveLength(0);
  });

  it('clears the earlier link of the workout before relinking', async () => {
    answer([
      [/id = \$1 AND user_id = \$2 FOR UPDATE/, [syncedRow()]],
      [
        /WHERE user_id = \$2/,
        [
          manualRow({
            calorie_link_id: 'old',
            calorie_link_resolution: 'synced',
          }),
        ],
      ],
    ]);

    await setCalorieLink('u1', 'u1', 'm1', body('lower'));

    expect(updates()[0]![1]).toEqual(['u1', 'old']);
  });

  it.each([
    ['a manual entry', syncedRow({ source: 'manual' }), 400],
    ['a Hevy workout on the device side', syncedRow({ source: 'Hevy' }), 400],
    [
      'a daily Active Calories total',
      syncedRow({ exercise_name: 'Active Calories' }),
      400,
    ],
    ['an entry with no source_id', syncedRow({ source_id: null }), 400],
    [
      'one linked to another workout',
      syncedRow({ calorie_link_id: 'other' }),
      409,
    ],
  ])('refuses %s and rolls back', async (_name, row, status) => {
    answer([
      [/id = \$1 AND user_id = \$2 FOR UPDATE/, [row as Row]],
      [/WHERE user_id = \$2/, [manualRow()]],
    ]);

    await expect(
      setCalorieLink('u1', 'u1', 'm1', body('synced'))
    ).rejects.toMatchObject({
      status,
    });
    expect(updates()).toHaveLength(0);
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
  });
});

describe('clearCalorieLink', () => {
  it('unlinks a Hevy workout and restores both sides through the shared link', async () => {
    answer([
      [
        /WHERE user_id = \$2/,
        [
          manualRow({
            source: 'Hevy',
            source_id: 'workout_0',
            calorie_link_id: 'hevy-link',
            calorie_link_resolution: 'synced',
          }),
        ],
      ],
    ]);

    await clearCalorieLink('u1', 'u1', 'm1');

    expect(updates()[0]![1]).toEqual(['u1', 'hevy-link']);
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });
  it('resets both sides through the shared link id', async () => {
    answer([
      [
        /WHERE user_id = \$2/,
        [
          manualRow({
            calorie_link_id: 'link-1',
            calorie_link_resolution: 'higher',
          }),
        ],
      ],
    ]);

    await clearCalorieLink('u1', 'u1', 'm1');

    const calls = updates();
    expect(calls).toHaveLength(1);
    expect(String(calls[0]![0])).toContain('calories_applied = NULL');
    expect(calls[0]![1]).toEqual(['u1', 'link-1']);
  });

  it('is a 404 when the workout is not linked', async () => {
    answer([[/WHERE user_id = \$2/, [manualRow()]]]);
    await expect(clearCalorieLink('u1', 'u1', 'm1')).rejects.toMatchObject({
      status: 404,
    });
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  });
});

describe('reapplyCalorieLinkWithClient', () => {
  const fakeClient = (rows: Row[]) => {
    const calls: unknown[][] = [];
    return {
      calls,
      client: {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          calls.push([String(sql), params]);
          return String(sql).includes('SELECT') ? { rows } : { rows: [] };
        }),
      },
    };
  };

  it('reads the sides of a link between two synced workouts from their roles', async () => {
    const { client: fake, calls } = fakeClient([
      {
        id: 'g1',
        source: 'Garmin',
        calories_burned: 400,
        calories_applied: 0,
        calorie_link_resolution: 'sparkyfitness',
        calorie_link_role: 'secondary',
      },
      {
        id: 'hk',
        source: 'HealthKit',
        calories_burned: 500,
        calories_applied: null,
        calorie_link_resolution: 'sparkyfitness',
        calorie_link_role: 'primary',
      },
    ]);

    await reapplyCalorieLinkWithClient(fake as never, 'u1', 'pair-link');

    expect(
      calls
        .filter(([sql]) => String(sql).trimStart().startsWith('UPDATE'))
        .map((call) => call[1])
    ).toEqual([
      ['hk', 'u1', null],
      ['g1', 'u1', 0],
    ]);
  });

  it('keeps Hevy on the workout side when the measured health-session calories change', async () => {
    const { client: fake, calls } = fakeClient([
      {
        id: 'h1',
        source: 'Hevy',
        calories_burned: 0,
        calories_applied: 100,
        calorie_link_resolution: 'average',
      },
      {
        id: 'h2',
        source: 'Hevy',
        calories_burned: 0,
        calories_applied: 100,
        calorie_link_resolution: 'average',
      },
      {
        id: 's1',
        source: 'Health Connect',
        calories_burned: 500,
        calories_applied: 0,
        calorie_link_resolution: 'average',
      },
    ]);

    await reapplyCalorieLinkWithClient(fake as never, 'u1', 'hevy-link');

    expect(
      calls
        .filter(([sql]) => String(sql).trimStart().startsWith('UPDATE'))
        .map((call) => call[1])
    ).toEqual([
      ['h1', 'u1', 125],
      ['h2', 'u1', 125],
      ['s1', 'u1', 0],
    ]);
  });

  it('recomputes both sides from the stored resolution after estimates change', async () => {
    const { client: fake, calls } = fakeClient([
      {
        id: 'a',
        source: 'manual',
        calories_burned: 200,
        calories_applied: 100,
        calorie_link_resolution: 'average',
      },
      {
        id: 'b',
        source: 'manual',
        calories_burned: 200,
        calories_applied: 100,
        calorie_link_resolution: 'average',
      },
      {
        id: 's1',
        source: 'Garmin',
        calories_burned: 500,
        calories_applied: 0,
        calorie_link_resolution: 'average',
      },
    ]);

    await reapplyCalorieLinkWithClient(fake as never, 'u1', 'link-1');

    const writes = calls.filter(([sql]) =>
      String(sql).trimStart().startsWith('UPDATE')
    );
    expect(writes.map((call) => call[1])).toEqual([
      ['a', 'u1', 225],
      ['b', 'u1', 225],
      ['s1', 'u1', 0],
    ]);
  });

  it('keeps a custom total and redistributes it across the new estimates', async () => {
    const { client: fake, calls } = fakeClient([
      {
        id: 'a',
        source: 'manual',
        calories_burned: 100,
        calories_applied: 90,
        calorie_link_resolution: 'custom',
      },
      {
        id: 'b',
        source: 'manual',
        calories_burned: 100,
        calories_applied: 30,
        calorie_link_resolution: 'custom',
      },
      {
        id: 's1',
        source: 'Garmin',
        calories_burned: 400,
        calories_applied: 0,
        calorie_link_resolution: 'custom',
      },
    ]);

    await reapplyCalorieLinkWithClient(fake as never, 'u1', 'link-1');

    const writes = calls.filter(([sql]) =>
      String(sql).trimStart().startsWith('UPDATE')
    );
    expect(writes.map((call) => call[1])).toEqual([
      ['a', 'u1', 60],
      ['b', 'u1', 60],
      ['s1', 'u1', 0],
    ]);
  });
});

describe('clearCalorieLinksOfEntriesWithClient', () => {
  const member = (id: string, source: string, applied: number | null) => ({
    id,
    source,
    calorie_link_id: 'link-1',
    calorie_link_resolution: 'synced',
    calorie_link_role: null,
    calories_applied: applied,
    calories_burned: 100,
  });
  const fakeClient = (rows: ReturnType<typeof member>[]) =>
    vi.fn(async (sql: string, _params?: unknown[]) => ({
      rows: sql.includes('FOR UPDATE') ? rows : [],
    }));
  const clearedIds = (query: ReturnType<typeof fakeClient>) =>
    query.mock.calls.find(([sql]) =>
      String(sql).includes('calorie_link_id = NULL')
    )?.[1]?.[1];

  it('clears the whole link when a side would be left empty', async () => {
    const query = fakeClient([
      member('m1', 'manual', 0),
      member('s1', 'garmin', 300),
    ]);
    await clearCalorieLinkOfEntryWithClient({ query } as never, 'u1', 'm1');
    expect(clearedIds(query)).toEqual(['m1', 's1']);
  });

  it('takes only the removed entry out while both sides keep one', async () => {
    const rows = [
      member('m1', 'manual', 0),
      member('m2', 'manual', 0),
      member('s1', 'garmin', 300),
    ];
    const query = vi.fn(async (sql: string, _params?: unknown[]) => ({
      rows: sql.includes('ORDER BY sort_order')
        ? rows.slice(1)
        : sql.includes('FOR UPDATE')
          ? rows
          : [],
    }));
    await clearCalorieLinksOfEntriesWithClient({ query } as never, 'u1', [
      'm1',
    ]);
    expect(
      query.mock.calls.find(([sql]) =>
        String(sql).includes('calorie_link_id = NULL')
      )?.[1]?.[1]
    ).toEqual(['m1']);
    const applied = query.mock.calls
      .filter(([sql]) => String(sql).includes('SET calories_applied = $3'))
      .map(([, params]) => params);
    expect(applied).toEqual([
      ['m2', 'u1', 0],
      ['s1', 'u1', null],
    ]);
  });

  it('does nothing for entries that are not linked', async () => {
    const query = fakeClient([]);
    await clearCalorieLinksOfEntriesWithClient({ query } as never, 'u1', ['a']);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('isAppLoggedWorkoutSource', () => {
  it('treats manual and in-app workout flow entries as app-logged', () => {
    expect(isAppLoggedWorkoutSource('manual')).toBe(true);
    expect(isAppLoggedWorkoutSource('Sparky')).toBe(true);
    expect(isAppLoggedWorkoutSource(null)).toBe(true);
    expect(isAppLoggedWorkoutSource('')).toBe(true);
  });

  it('rejects provider-synced sources', () => {
    expect(isAppLoggedWorkoutSource('Hevy')).toBe(false);
    expect(isAppLoggedWorkoutSource('HealthKit')).toBe(false);
    expect(isAppLoggedWorkoutSource('garmin')).toBe(false);
  });
});

describe('isCalorieLinkWorkoutSource', () => {
  it('allows Hevy as a workout without classifying health imports as workouts', () => {
    expect(isCalorieLinkWorkoutSource('Hevy')).toBe(true);
    expect(isCalorieLinkWorkoutSource(' hevy ')).toBe(true);
    expect(isCalorieLinkWorkoutSource('manual')).toBe(true);
    expect(isCalorieLinkWorkoutSource('Sparky')).toBe(true);
    expect(isCalorieLinkWorkoutSource(null)).toBe(true);
    expect(isCalorieLinkWorkoutSource('Health Connect')).toBe(false);
    expect(isCalorieLinkWorkoutSource('HealthKit')).toBe(false);
    expect(isCalorieLinkWorkoutSource('Garmin')).toBe(false);
    expect(isCalorieLinkWorkoutSource('Liftosaur')).toBe(false);
  });
});

describe('restoreSessionCalorieLinkWithClient', () => {
  const link = {
    linkId: 'link-1',
    resolution: 'synced' as const,
    role: null,
    supplies: null,
    partners: [{ id: 's1', role: null, supplies: null }],
    customTotal: 0,
  };

  it('rejoins every entry of the edited session and its partner', async () => {
    const query = vi.fn(async (sql: string, _params?: unknown[]) => ({
      rows: sql.includes('RETURNING id') ? [{ id: 'm1' }, { id: 'm2' }] : [],
    }));
    await restoreSessionCalorieLinkWithClient(
      { query } as never,
      'u1',
      'preset-1',
      link
    );
    expect(query.mock.calls[0]![1]).toEqual([
      'u1',
      'preset-1',
      'link-1',
      'synced',
      null,
      null,
    ]);
    expect(query.mock.calls[1]![1]).toEqual([
      'u1',
      's1',
      'link-1',
      'synced',
      null,
      null,
    ]);
  });

  it('leaves the partner alone when the session has no entries left', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({
      rows: [],
    }));
    await restoreSessionCalorieLinkWithClient(
      { query } as never,
      'u1',
      'preset-1',
      link
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('setCalorieLinkWithClient from a synced workout', () => {
  const row = (
    id: string,
    source: string,
    calories: number,
    linkId: string | null = null
  ) => ({
    id,
    source,
    source_id: source === 'manual' ? null : `${id}-source`,
    entry_date: '2026-10-23',
    entry_time: '10:00:00',
    record_timezone: 'UTC',
    duration_minutes: 30,
    calories_burned: calories,
    calories_applied: null,
    calorie_link_id: linkId,
    link_supplies: null,
    exercise_preset_entry_id: null,
    exercise_name: 'Walking',
    set_count: 0,
  });
  const queryOver = (rows: ReturnType<typeof row>[]) =>
    vi.fn(async (sql: string, params?: unknown[]) => ({
      rows:
        String(sql).includes('FROM exercise_entries') &&
        String(sql).includes('exercise_name')
          ? rows.filter((item) => item.id === params?.[0])
          : [],
    }));
  const writes = (query: ReturnType<typeof queryOver>) =>
    query.mock.calls
      .filter(([sql]) => String(sql).includes('calorie_link_id = $4::uuid'))
      .map(([, params]) => [params?.[0], params?.[2], params?.[4]]);

  it('stores a picked logged workout as the logged side', async () => {
    const query = queryOver([
      row('watch', 'Garmin', 300),
      row('mine', 'manual', 280),
    ]);

    // "this" is the watch the link screen was opened from.
    await setCalorieLinkWithClient({ query } as never, 'u1', 'UTC', 'watch', {
      synced_entry_id: 'mine',
      resolution: 'sparkyfitness',
    });

    expect(writes(query)).toEqual([
      ['mine', 0, 'synced'],
      ['watch', null, 'synced'],
    ]);
  });

  it('refuses a logged workout that was linked elsewhere meanwhile', async () => {
    const query = queryOver([
      row('watch', 'Garmin', 300),
      row('mine', 'manual', 280, 'other-link'),
    ]);
    await expect(
      setCalorieLinkWithClient({ query } as never, 'u1', 'UTC', 'watch', {
        synced_entry_id: 'mine',
        resolution: 'synced',
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(writes(query)).toEqual([]);
  });

  it.each([
    [300, 'synced', 0, null],
    [0, 'sparkyfitness', null, 0],
  ])(
    'without a choice, a synced copy of %i kcal counts %s',
    async (calories, resolution, mine, watch) => {
      const query = queryOver([
        row('watch', 'Garmin', calories),
        row('mine', 'manual', 280),
      ]);
      await setCalorieLinkWithClient({ query } as never, 'u1', 'UTC', 'mine', {
        synced_entry_id: 'watch',
      });
      expect(writes(query)).toEqual([
        ['mine', mine, resolution],
        ['watch', watch, resolution],
      ]);
    }
  );
});
