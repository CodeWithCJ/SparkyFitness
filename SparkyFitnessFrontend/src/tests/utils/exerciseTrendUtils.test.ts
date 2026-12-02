import {
  calculateEstimated1RMTrendData,
  calculateMaxWeightTrendData,
  calculateVolumeTrendData,
  extractTelemetryActivityEntries,
} from '@/utils/exerciseTrendUtils';
import { providerLabel } from '@/utils/activityReportUtil';
import type { ExerciseProgressResponse } from '@workspace/shared';
import { format } from 'date-fns';

const parseISO = (dateString: string) => new Date(`${dateString}T00:00:00Z`);
const formatDate = (date: Date) => date.toISOString().slice(0, 10);

const makeEntry = (
  overrides: Partial<ExerciseProgressResponse>
): ExerciseProgressResponse => ({
  exercise_entry_id: 'entry-1',
  entry_date: '2026-06-01',
  duration_minutes: 60,
  calories_burned: 500,
  notes: null,
  image_url: null,
  distance: null,
  avg_heart_rate: null,
  provider_name: 'garmin',
  sets: [],
  ...overrides,
});

describe('weekly bucketing keeps years apart', () => {
  // The weekly label was 'MMM dd', so the week of Jan 06 2025 and the week of
  // Jan 05 2026 produced the same key and collapsed into a single bucket. This
  // uses a formatter that actually honours the format string — the plain
  // `formatDate` stub above always yields YYYY-MM-DD and so cannot see the bug.
  const formatWithPattern = (date: Date, formatStr: string) =>
    format(date, formatStr);

  it('does not merge the same week from different years', () => {
    const data: Record<string, ExerciseProgressResponse[]> = {
      Squat: [
        makeEntry({
          exercise_entry_id: 'e-2025',
          entry_date: '2025-01-06',
          sets: [{ set_number: 1, reps: 5, weight: 100 }],
        }),
        makeEntry({
          exercise_entry_id: 'e-2026',
          entry_date: '2026-01-05',
          sets: [{ set_number: 1, reps: 5, weight: 200 }],
        }),
      ] as ExerciseProgressResponse[],
    };

    const trend = calculateMaxWeightTrendData(
      data,
      {},
      formatWithPattern,
      parseISO,
      'weekly'
    );

    expect(trend).toHaveLength(2);
    expect(new Set(trend.map((t) => t.date)).size).toBe(2);
    trend.forEach((t) => expect(t.date).toMatch(/\d{4}/));
  });

  // Mid-week dates on purpose: parseISO here builds UTC midnight, which lands
  // on the previous local day, so a Monday date would snap to the prior week.
  it('still merges two entries from the same week', () => {
    const data: Record<string, ExerciseProgressResponse[]> = {
      Squat: [
        makeEntry({
          entry_date: '2026-01-07',
          sets: [{ set_number: 1, reps: 5, weight: 100 }],
        }),
        makeEntry({
          entry_date: '2026-01-09',
          sets: [{ set_number: 1, reps: 5, weight: 120 }],
        }),
      ] as ExerciseProgressResponse[],
    };

    const trend = calculateMaxWeightTrendData(
      data,
      {},
      formatWithPattern,
      parseISO,
      'weekly'
    );

    expect(trend).toHaveLength(1);
    expect(trend[0]?.maxWeight).toBe(120);
  });
});

describe('calculateMaxWeightTrendData', () => {
  it('draws no point (never -Infinity) for an entry with no sets', () => {
    const data: Record<string, ExerciseProgressResponse[]> = {
      Plank: [makeEntry({ sets: [] })],
    };

    const trend = calculateMaxWeightTrendData(data, {}, formatDate, parseISO);

    expect(trend).toEqual([]);
  });

  it('ignores null weights on timed sets', () => {
    const data: Record<string, ExerciseProgressResponse[]> = {
      Plank: [
        makeEntry({
          sets: [
            { set_number: 1, reps: null, weight: null, duration: 45 },
            { set_number: 2, reps: 5, weight: 20 },
          ],
        }),
      ],
    };

    const trend = calculateMaxWeightTrendData(data, {}, formatDate, parseISO);

    expect(trend[0]?.maxWeight).toBe(20);
  });
});

describe('counted sets', () => {
  it('leaves warm-ups out of max weight, estimated 1RM and volume', () => {
    const data: Record<string, ExerciseProgressResponse[]> = {
      Curl: [
        makeEntry({
          sets: [
            { set_number: 1, set_type: 'warmup', reps: 2, weight: 40 },
            { set_number: 2, reps: 10, weight: 15 },
          ],
        }),
      ] as ExerciseProgressResponse[],
    };
    expect(
      calculateMaxWeightTrendData(data, {}, formatDate, parseISO)[0]?.maxWeight
    ).toBe(15);
    expect(
      calculateEstimated1RMTrendData(data, {}, formatDate, parseISO)[0]
        ?.estimated1RM
    ).toBeCloseTo(20, 5);
    expect(
      calculateVolumeTrendData(data, {}, formatDate, parseISO)[0]?.volume
    ).toBe(150);
  });

  it('draws no point for a workout plan row that was never started', () => {
    const data: Record<string, ExerciseProgressResponse[]> = {
      Curl: [
        makeEntry({
          provider_name: 'Workout Plan',
          edited: false,
          session: null,
          sets: [{ set_number: 1, reps: 10, weight: 50 }],
        }),
      ] as ExerciseProgressResponse[],
    };
    expect(calculateMaxWeightTrendData(data, {}, formatDate, parseISO)).toEqual(
      []
    );
  });
});

describe('bodyweight exercises', () => {
  // Dips at 80 kg body weight: +20 kg on the belt moves 100 kg, −30 kg of
  // band assistance moves 50 kg.
  const dips = (overrides: Partial<ExerciseProgressResponse> = {}) => ({
    Dips: [
      makeEntry({
        category: 'strength',
        modality: 'bodyweight_reps',
        body_weight_kg: 80,
        sets: [
          { set_number: 1, reps: 8, weight: 20 },
          { set_number: 2, reps: 10, weight: -30 },
        ],
        ...overrides,
      }),
    ],
  });

  it('counts body weight plus the added or assisting weight', () => {
    const volume = calculateVolumeTrendData(dips(), {}, formatDate, parseISO);
    expect(volume[0]?.volume).toBe(100 * 8 + 50 * 10);

    const max = calculateMaxWeightTrendData(dips(), {}, formatDate, parseISO);
    expect(max[0]?.maxWeight).toBe(100);

    const oneRm = calculateEstimated1RMTrendData(
      dips(),
      {},
      formatDate,
      parseISO
    );
    expect(oneRm[0]?.estimated1RM).toBeCloseTo(100 * (1 + 8 / 30));
  });

  it('falls back to the added weight when body weight is unknown', () => {
    const max = calculateMaxWeightTrendData(
      dips({ body_weight_kg: null }),
      {},
      formatDate,
      parseISO
    );
    expect(max[0]?.maxWeight).toBe(20);

    const volume = calculateVolumeTrendData(
      dips({ body_weight_kg: null }),
      {},
      formatDate,
      parseISO
    );
    // The assisted set moves nothing we can measure, rather than negative.
    expect(volume[0]?.volume).toBe(20 * 8);
  });
});

describe('extractTelemetryActivityEntries', () => {
  const ids = (entries: ExerciseProgressResponse[]) =>
    entries.map((e) => e.exercise_entry_id);

  const progressData: Record<string, ExerciseProgressResponse[]> = {
    Tennis: [
      makeEntry({
        exercise_entry_id: 'connect-1',
        provider_name: 'garmin',
        entry_date: '2026-06-01',
        has_telemetry: true,
      }),
      makeEntry({
        exercise_entry_id: 'fit-1',
        provider_name: 'garmin_fit',
        entry_date: '2026-06-05',
        has_telemetry: true,
      }),
      makeEntry({
        exercise_entry_id: 'typed-hr-1',
        provider_name: 'Manual',
        entry_date: '2026-06-03',
        has_telemetry: false,
      }),
    ],
    Running: [
      makeEntry({
        exercise_entry_id: 'fit-2',
        provider_name: 'garmin_fit',
        entry_date: '2026-06-10',
        has_telemetry: true,
      }),
    ],
  };

  it('returns entries with telemetry across all exercises, newest first', () => {
    expect(
      ids(extractTelemetryActivityEntries(progressData, 'All', parseISO))
    ).toEqual(['fit-2', 'fit-1', 'connect-1']);
  });

  it('limits the list to the selected exercise', () => {
    expect(
      ids(extractTelemetryActivityEntries(progressData, 'Tennis', parseISO))
    ).toEqual(['fit-1', 'connect-1']);
  });

  it.each([
    ['a provider no list knows', 'Polar'],
    ['a lowercase provider tag', 'suunto'],
    ['ZeppBridge', 'ZeppBridge'],
    ['Apple Health', 'HealthKit'],
    ['a run recorded in the app', 'Manual'],
    ['no source at all', null],
  ])('keeps %s when it has telemetry', (_label, providerName) => {
    const data = {
      Running: [
        makeEntry({
          provider_name: providerName,
          exercise_entry_id: 'run-1',
          has_telemetry: true,
        }),
      ],
    };
    expect(ids(extractTelemetryActivityEntries(data, 'All', parseISO))).toEqual(
      ['run-1']
    );
  });

  it.each([
    ['false', false],
    ['null', null],
    ['absent (server predates the flag)', undefined],
  ])(
    'drops entries whose telemetry flag is %s, Garmin included',
    (_label, hasTelemetry) => {
      const data = {
        Walking: [
          makeEntry({
            provider_name: 'garmin',
            exercise_entry_id: 'garmin-empty',
            has_telemetry: hasTelemetry,
          }),
          makeEntry({
            provider_name: 'HealthKit',
            exercise_entry_id: 'hk-empty',
            has_telemetry: hasTelemetry,
          }),
        ],
      };
      expect(extractTelemetryActivityEntries(data, 'All', parseISO)).toEqual(
        []
      );
    }
  );

  it('drops entries without an id even when they have telemetry', () => {
    const data = {
      Tennis: [
        makeEntry({
          provider_name: 'garmin_fit',
          exercise_entry_id: '',
          has_telemetry: true,
        }),
      ],
    };
    expect(extractTelemetryActivityEntries(data, 'All', parseISO)).toEqual([]);
  });

  it('shows one card per grouped workout', () => {
    const data = {
      Squat: [
        makeEntry({
          exercise_entry_id: 'squat-1',
          exercise_preset_entry_id: 'session-1',
          has_telemetry: true,
        }),
      ],
      Bench: [
        makeEntry({
          exercise_entry_id: 'bench-1',
          exercise_preset_entry_id: 'session-1',
          has_telemetry: true,
        }),
      ],
    };
    expect(ids(extractTelemetryActivityEntries(data, 'All', parseISO))).toEqual(
      ['squat-1']
    );
  });
});

describe('providerLabel', () => {
  it('routes the one real brand-name mismatch (Apple Health) through a translation key', () => {
    expect(providerLabel('HealthKit')).toEqual({
      label: 'reports.activityReport.provider.appleHealth',
      isTranslationKey: true,
      fallback: 'Apple Health',
    });
  });

  it.each([
    ['garmin_fit', 'Garmin'],
    ['ZeppBridge', 'Zepp'],
    ['coros_mcp', 'COROS'],
    ['garmin', 'Garmin'],
    ['strava', 'Strava'],
    ['Health Connect', 'Health Connect'],
    ['Intervals.icu', 'Intervals.icu'],
    ['Whoop', 'Whoop'],
    ['suunto', 'Suunto'],
    ['Manual', 'Sparky'],
    ['Workout Preset', 'Sparky'],
  ])("labels '%s' as '%s' with no translation entry", (source, expected) => {
    expect(providerLabel(source)).toEqual({
      label: expected,
      isTranslationKey: false,
      fallback: expected,
    });
  });

  it('returns null when there is no provider', () => {
    expect(providerLabel(null)).toBeNull();
    expect(providerLabel(undefined)).toBeNull();
    expect(providerLabel('')).toBeNull();
  });
});
