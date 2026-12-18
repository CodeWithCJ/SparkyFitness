import { describe, expect, test } from 'vitest';
import {
  buildDailyExerciseCalorieSplitRows,
  applyExerciseCalorieBurnDedup,
  extractExerciseStats,
  resolveCalorieBurnDedupMode,
} from '../services/calorieBalanceService.js';
import type {
  CalorieBurnDedupEntry,
  ExerciseSessionResponse,
} from '@workspace/shared';
import { deduplicateExerciseCalorieBurn } from '@workspace/shared';

const entry = (
  overrides: Partial<CalorieBurnDedupEntry> & { id: string }
): CalorieBurnDedupEntry => ({
  entryDate: '2026-12-16',
  startTime: '10:00',
  durationMinutes: 30,
  caloriesBurned: 200,
  source: 'manual',
  name: 'Run',
  ...overrides,
});

const entries = () => [
  entry({
    id: 'sparky',
    startTime: '10:00',
    durationMinutes: 30,
    source: 'manual',
  }),
  entry({
    id: 'garmin',
    startTime: '10:10',
    durationMinutes: 30,
    caloriesBurned: 240,
    source: 'garmin',
  }),
];

describe('deduplicateExerciseCalorieBurn', () => {
  test('off counts every entry unchanged', () => {
    const result = deduplicateExerciseCalorieBurn(entries(), { mode: 'off' });
    expect(result.totalBurnedCalories).toBe(440);
    expect(
      result.entriesWithStatus.map((status) => [
        status.entry.id,
        status.caloriesCounted,
        status.calorieCounted,
        status.deduplicatedBy,
      ])
    ).toEqual([
      ['sparky', 200, true, null],
      ['garmin', 240, true, null],
    ]);
  });

  test('prefer_wearable keeps the synced workout and suppresses the app-logged one', () => {
    const result = deduplicateExerciseCalorieBurn(entries(), {
      mode: 'prefer_wearable',
    });
    expect(result.totalBurnedCalories).toBe(240);
    const sparky = result.entriesWithStatus.find(
      (status) => status.entry.id === 'sparky'
    );
    const garmin = result.entriesWithStatus.find(
      (status) => status.entry.id === 'garmin'
    );
    expect(sparky).toMatchObject({
      caloriesCounted: 0,
      calorieCounted: false,
      deduplicatedBy: 'garmin',
    });
    expect(garmin).toMatchObject({
      caloriesCounted: 240,
      calorieCounted: true,
      deduplicatedBy: null,
    });
  });

  test('prefer_sparky keeps the app-logged workout and suppresses the synced one', () => {
    const result = deduplicateExerciseCalorieBurn(entries(), {
      mode: 'prefer_sparky',
    });
    expect(result.totalBurnedCalories).toBe(200);
    expect(
      result.entriesWithStatus.map((status) => status.calorieCounted)
    ).toEqual([true, false]);
    expect(result.entriesWithStatus[1].deduplicatedBy).toBe('sparky');
  });

  test('non-overlapping workouts on the same day both count', () => {
    const result = deduplicateExerciseCalorieBurn(
      [
        entry({ id: 'sparky', startTime: '07:00', durationMinutes: 30 }),
        entry({
          id: 'garmin',
          startTime: '18:00',
          durationMinutes: 30,
          caloriesBurned: 240,
          source: 'garmin',
        }),
      ],
      { mode: 'prefer_wearable' }
    );
    expect(result.totalBurnedCalories).toBe(440);
    expect(
      result.entriesWithStatus.every((status) => status.calorieCounted)
    ).toBe(true);
  });

  test('treats workouts within the 15 minute window as overlapping', () => {
    const result = deduplicateExerciseCalorieBurn(
      [
        entry({ id: 'sparky', startTime: '10:00', durationMinutes: 20 }),
        entry({
          id: 'garmin',
          startTime: '10:32',
          durationMinutes: 20,
          caloriesBurned: 240,
          source: 'garmin',
        }),
      ],
      { mode: 'prefer_wearable' }
    );
    expect(result.totalBurnedCalories).toBe(240);
    expect(result.entriesWithStatus[0].calorieCounted).toBe(false);
    expect(result.entriesWithStatus[0].deduplicatedBy).toBe('garmin');
  });

  test('falls back to same day + matching activity + similar duration when times are missing', () => {
    const result = deduplicateExerciseCalorieBurn(
      [
        entry({ id: 'sparky', startTime: null, durationMinutes: 45 }),
        entry({
          id: 'garmin',
          startTime: null,
          durationMinutes: 50,
          source: 'garmin',
        }),
        entry({
          id: 'garmin-bike',
          startTime: null,
          durationMinutes: 50,
          source: 'garmin',
          name: 'Cycling',
          category: 'cycling',
        }),
      ],
      { mode: 'prefer_wearable' }
    );
    expect(result.totalBurnedCalories).toBe(400);
    expect(result.entriesWithStatus[0].calorieCounted).toBe(false);
    expect(result.entriesWithStatus[2].calorieCounted).toBe(true);
  });

  test('does not deduplicate matching activities on different days', () => {
    const result = deduplicateExerciseCalorieBurn(
      [
        entry({ id: 'sparky', startTime: null }),
        entry({
          id: 'garmin',
          startTime: null,
          source: 'garmin',
          entryDate: '2026-12-15',
        }),
      ],
      { mode: 'prefer_wearable' }
    );
    expect(result.totalBurnedCalories).toBe(400);
  });

  test('sweep picks the earliest overlapping preferred entry and ignores non-overlapping ones', () => {
    const result = deduplicateExerciseCalorieBurn(
      [
        entry({
          id: 'garmin-early',
          startTime: '08:00',
          durationMinutes: 20,
          caloriesBurned: 100,
          source: 'garmin',
        }),
        entry({
          id: 'garmin-main',
          startTime: '10:00',
          durationMinutes: 30,
          caloriesBurned: 200,
          source: 'garmin',
        }),
        entry({
          id: 'garmin-later',
          startTime: '10:05',
          durationMinutes: 30,
          caloriesBurned: 300,
          source: 'garmin',
        }),
        entry({
          id: 'manual-overlap',
          startTime: '10:10',
          durationMinutes: 30,
          caloriesBurned: 400,
          source: 'manual',
        }),
        entry({
          id: 'manual-evening',
          startTime: '19:00',
          durationMinutes: 30,
          caloriesBurned: 500,
          source: 'manual',
        }),
      ],
      { mode: 'prefer_wearable' }
    );

    expect(result.totalBurnedCalories).toBe(1100);
    const manualOverlap = result.entriesWithStatus.find(
      (status) => status.entry.id === 'manual-overlap'
    );
    expect(manualOverlap).toMatchObject({
      calorieCounted: false,
      deduplicatedBy: 'garmin-main',
    });
    const manualEvening = result.entriesWithStatus.find(
      (status) => status.entry.id === 'manual-evening'
    );
    expect(manualEvening).toMatchObject({ calorieCounted: true });
  });

  test('falls back to activity and duration when only one entry has a clock time', () => {
    const pair = () => [
      entry({
        id: 'sparky',
        startTime: '10:00',
        durationMinutes: 30,
        caloriesBurned: 200,
        source: 'manual',
      }),
      entry({
        id: 'garmin',
        startTime: null,
        durationMinutes: 32,
        caloriesBurned: 240,
        source: 'garmin',
      }),
    ];

    const wearableWins = deduplicateExerciseCalorieBurn(pair(), {
      mode: 'prefer_wearable',
    });
    expect(wearableWins.totalBurnedCalories).toBe(240);
    expect(wearableWins.entriesWithStatus[0]).toMatchObject({
      calorieCounted: false,
      deduplicatedBy: 'garmin',
    });

    const sparkyWins = deduplicateExerciseCalorieBurn(pair(), {
      mode: 'prefer_sparky',
    });
    expect(sparkyWins.totalBurnedCalories).toBe(200);
    expect(sparkyWins.entriesWithStatus[1]).toMatchObject({
      calorieCounted: false,
      deduplicatedBy: 'sparky',
    });
  });

  test('handles thousands of same-day entries without pairwise scans', () => {
    const large = Array.from({ length: 12000 }, (_, index) =>
      entry({
        id: `entry-${index}`,
        startTime: index % 2 === 0 ? '10:00' : '10:05',
        durationMinutes: 30,
        caloriesBurned: 100,
        source: index % 2 === 0 ? 'garmin' : 'manual',
      })
    );

    const result = deduplicateExerciseCalorieBurn(large, {
      mode: 'prefer_wearable',
    });

    expect(result.totalBurnedCalories).toBe(6000 * 100);
    expect(
      result.entriesWithStatus.filter((status) => !status.calorieCounted)
    ).toHaveLength(6000);
  });

  test('uses calories_applied from a manual link as the effective value', () => {
    const result = deduplicateExerciseCalorieBurn(
      [
        entry({ id: 'sparky', caloriesBurned: 200, caloriesApplied: 0 }),
        entry({
          id: 'garmin',
          startTime: '10:05',
          source: 'garmin',
          caloriesBurned: 240,
        }),
      ],
      { mode: 'prefer_sparky' }
    );
    // The linked Sparky entry contributes 0 and is not treated as a positive
    // candidate, so the synced entry still counts.
    expect(result.totalBurnedCalories).toBe(240);
    expect(result.entriesWithStatus[1].calorieCounted).toBe(true);
  });
});

describe('extractExerciseStats with dedup modes', () => {
  const sessions = [
    {
      type: 'individual',
      id: 'sparky',
      name: 'Run',
      entry_date: '2026-12-16',
      entry_time: '10:00',
      duration_minutes: 30,
      calories_burned: 200,
      steps: 100,
    },
    {
      type: 'individual',
      id: 'garmin',
      name: 'Run',
      entry_date: '2026-12-16',
      entry_time: '10:10',
      duration_minutes: 30,
      calories_burned: 240,
      source: 'garmin',
      steps: 200,
    },
    {
      type: 'individual',
      id: 'active',
      name: 'Active Calories',
      entry_date: '2026-12-16',
      calories_burned: 500,
      source: 'garmin',
      steps: 0,
    },
  ] as unknown as ExerciseSessionResponse[];

  test('defaults to off so existing totals are unchanged', () => {
    expect(extractExerciseStats(sessions)).toEqual({
      activeCalories: 500,
      otherCalories: 440,
      activitySteps: 300,
    });
  });

  test('prefer_wearable suppresses overlapping logged workout and annotates it', () => {
    expect(extractExerciseStats(sessions, 'prefer_wearable')).toEqual({
      activeCalories: 500,
      otherCalories: 240,
      activitySteps: 300,
    });
    const annotated = applyExerciseCalorieBurnDedup(
      sessions,
      'prefer_wearable'
    );
    const logged = annotated.sessions[0];
    expect(logged.type).toBe('individual');
    if (logged.type === 'individual') {
      expect(logged.calorie_counted).toBe(false);
      expect(logged.deduplicated_by).toBe('garmin');
    }
    const synced = annotated.sessions[1];
    if (synced.type === 'individual') {
      expect(synced.calorie_counted).toBe(true);
      expect(synced.deduplicated_by).toBeNull();
    }
    // The device summary is never suppressed by the overlap check.
    const active = annotated.sessions[2];
    if (active.type === 'individual') {
      expect(active.calorie_counted).toBeUndefined();
    }
  });

  test('prefer_sparky keeps the logged workout', () => {
    expect(extractExerciseStats(sessions, 'prefer_sparky')).toEqual({
      activeCalories: 500,
      otherCalories: 200,
      activitySteps: 300,
    });
  });

  test('deduplicates preset child entries too', () => {
    const presetSessions = [
      {
        type: 'preset',
        id: 'preset-1',
        name: 'Run',
        entry_date: '2026-12-16',
        exercises: [
          {
            id: 'child',
            calories_burned: 150,
            entry_time: '09:00',
            duration_minutes: 30,
            source: 'manual',
            steps: 0,
            exercise_snapshot: { name: 'Running', category: 'cardio' },
          },
        ],
      },
      {
        type: 'individual',
        id: 'garmin-run',
        name: 'Running',
        entry_date: '2026-12-16',
        entry_time: '09:05',
        duration_minutes: 30,
        calories_burned: 180,
        source: 'garmin',
        steps: 0,
      },
    ] as unknown as ExerciseSessionResponse[];
    const annotated = applyExerciseCalorieBurnDedup(
      presetSessions,
      'prefer_wearable'
    );
    expect(annotated.stats).toEqual({
      activeCalories: 0,
      otherCalories: 180,
      activitySteps: 0,
    });
    const preset = annotated.sessions[0];
    if (preset.type === 'preset') {
      expect(preset.exercises[0].calorie_counted).toBe(false);
      expect(preset.exercises[0].deduplicated_by).toBe('garmin-run');
    }
  });
});

describe('buildDailyExerciseCalorieSplitRows', () => {
  const rows = [
    {
      id: 'sparky',
      entry_date: '2026-12-16',
      entry_time: '10:00',
      duration_minutes: 30,
      calories_burned: 200,
      calories_applied: null,
      source: 'manual',
      exercise_name: 'Run',
      category: 'cardio',
      exercise_preset_entry_id: null,
      steps: 100,
    },
    {
      id: 'garmin',
      entry_date: '2026-12-16',
      entry_time: '10:10',
      duration_minutes: 30,
      calories_burned: 240,
      calories_applied: null,
      source: 'garmin',
      exercise_name: 'Run',
      category: 'cardio',
      exercise_preset_entry_id: null,
      steps: 150,
    },
    {
      id: 'active',
      entry_date: '2026-12-16',
      entry_time: null,
      duration_minutes: null,
      calories_burned: 500,
      calories_applied: null,
      source: 'garmin',
      exercise_name: 'Active Calories',
      category: null,
      exercise_preset_entry_id: null,
      steps: 0,
    },
  ];

  test('keeps off-mode behaviour identical', () => {
    expect(buildDailyExerciseCalorieSplitRows(rows, 'off')).toEqual([
      {
        entry_date: '2026-12-16',
        active_calories: 500,
        other_calories: 440,
        activity_steps: 250,
      },
    ]);
  });

  test('applies the selected dedup mode to logged workouts', () => {
    expect(buildDailyExerciseCalorieSplitRows(rows, 'prefer_wearable')).toEqual(
      [
        {
          entry_date: '2026-12-16',
          active_calories: 500,
          other_calories: 240,
          activity_steps: 250,
        },
      ]
    );
    expect(
      buildDailyExerciseCalorieSplitRows(rows, 'prefer_sparky')[0]
    ).toMatchObject({
      other_calories: 200,
    });
  });
});

describe('resolveCalorieBurnDedupMode', () => {
  test('accepts known modes and falls back to off', () => {
    expect(resolveCalorieBurnDedupMode('prefer_wearable')).toBe(
      'prefer_wearable'
    );
    expect(resolveCalorieBurnDedupMode('prefer_sparky')).toBe('prefer_sparky');
    expect(resolveCalorieBurnDedupMode('off')).toBe('off');
    expect(resolveCalorieBurnDedupMode('bogus')).toBe('off');
    expect(resolveCalorieBurnDedupMode(undefined)).toBe('off');
  });
});
