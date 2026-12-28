import { describe, expect, it } from 'vitest';
import {
  bodyBatteryLevel,
  bodyBatteryStressPaths,
  buildBodyBatteryStressDay,
  dayFraction,
  dayToUtcRange,
  stressBand,
  type BodyBatterySleep,
  type DailyHealthMetrics,
  type ExerciseSessionResponse,
  type HealthMetricSamples,
} from '@workspace/shared';

const DAY = '2026-12-25';
const windowOf = (day: string, tz = 'America/New_York') => {
  const { start, end } = dayToUtcRange(day, tz);
  return { day, startMs: start.getTime(), endMs: end.getTime() };
};
const WINDOW = windowOf(DAY);
const at = (minutes: number) =>
  new Date(WINDOW.startMs + minutes * 60_000).toISOString();

const row = (
  metric: 'body_battery' | 'stress',
  samples: [number, number][],
  source = 'garmin',
  day = DAY
) =>
  ({
    metric,
    entry_date: day,
    source_provider: source,
    samples: samples.map(([minutes, level]) => ({ t: at(minutes), level })),
  }) as unknown as HealthMetricSamples;

const daily = (values: Partial<DailyHealthMetrics>) =>
  ({
    entry_date: DAY,
    source_provider: 'garmin',
    ...values,
  }) as unknown as DailyHealthMetrics;

describe('levels and bands', () => {
  it('puts each edge in the lower group', () => {
    expect([0, 25, 26, 50, 51, 75, 76, 100].map(bodyBatteryLevel)).toEqual([
      'low',
      'low',
      'moderate',
      'moderate',
      'good',
      'good',
      'excellent',
      'excellent',
    ]);
    expect([25, 26, 50, 51, 75, 76].map(stressBand)).toEqual([
      'rest',
      'low',
      'low',
      'medium',
      'medium',
      'high',
    ]);
  });
});

describe('buildBodyBatteryStressDay', () => {
  it('is null without either measure, on another day, or for an empty shell', () => {
    const none = { bodyBatteryRows: [], stressRows: undefined, metrics: [] };
    expect(buildBodyBatteryStressDay(none, WINDOW)).toBeNull();
    expect(
      buildBodyBatteryStressDay(
        {
          ...none,
          stressRows: [row('stress', [[0, 20]], 'garmin', '2026-12-24')],
          metrics: [daily({ body_battery_highest: null })],
        },
        WINDOW
      )
    ).toBeNull();
  });

  it('reads the latest level and prefers the device totals', () => {
    const result = buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [
          row('body_battery', [
            [600, 30],
            [0, 10],
            [5, 20],
          ]),
        ],
        stressRows: [row('stress', [[0, 40]])],
        metrics: [
          daily({
            body_battery_highest: 39,
            body_battery_lowest: 5,
            body_battery_charged: 34,
            body_battery_drained: 26,
            avg_stress_level: 46,
            max_stress_level: 95,
          }),
        ],
      },
      WINDOW
    );
    expect(result?.bodyBattery).toEqual({
      source: 'garmin',
      latest: { value: 30, atMs: WINDOW.startMs + 600 * 60_000 },
      highest: 39,
      lowest: 5,
      charged: 34,
      drained: 26,
    });
    expect(result?.stress).toMatchObject({ average: 46, highest: 95 });
    expect(result?.points).toHaveLength(288);
    expect(result?.points[0]).toEqual({
      startMs: WINDOW.startMs,
      bodyBattery: 10,
      stress: 40,
    });
    expect(result?.points[1]).toMatchObject({ bodyBattery: 20, stress: null });
    expect(result?.points[2]?.bodyBattery).toBeNull();
  });

  it('keeps a real zero and works from the totals alone', () => {
    const result = buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [],
        stressRows: [],
        metrics: [daily({ avg_stress_level: 0 })],
      },
      WINDOW
    );
    expect(result?.stress?.average).toBe(0);
    expect(result?.stress?.bandSeconds).toBeNull();
    expect(result?.bodyBattery).toBeNull();
    expect(result?.points).toEqual([]);
  });

  it('adds up bands without counting a gap in the readings', () => {
    const result = buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [],
        // Every 3 minutes, then two hours off the wrist.
        stressRows: [
          row('stress', [
            [0, 10],
            [3, 30],
            [6, 60],
            [9, 90],
            [129, 10],
            [132, 10],
          ]),
        ],
        metrics: [],
      },
      WINDOW
    );
    expect(result?.stress?.bandSeconds).toEqual({
      rest: 540,
      low: 180,
      medium: 180,
      high: 180,
    });
    expect(result?.stress?.average).toBe(35);
  });

  it('counts the last reading only up to midnight', () => {
    const result = buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [],
        // 23:57 stands for 2 minutes, 23:59 for the 1 minute left in the day.
        stressRows: [
          row('stress', [
            [1437, 10],
            [1439, 90],
          ]),
        ],
        metrics: [],
      },
      WINDOW
    );
    expect(result?.stress?.bandSeconds).toEqual({
      rest: 120,
      low: 0,
      medium: 0,
      high: 60,
    });
  });

  it('never mixes two devices', () => {
    const result = buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [],
        stressRows: [
          row('stress', [[0, 90]], 'zepp'),
          row('stress', [
            [0, 20],
            [3, 20],
          ]),
        ],
        metrics: [
          daily({ source_provider: 'zepp', avg_stress_level: 90 }),
          daily({ avg_stress_level: 20 }),
        ],
      },
      WINDOW
    );
    expect(result?.stress).toMatchObject({ source: 'garmin', average: 20 });
  });

  it('charts a 25-hour day in full', () => {
    const fall = windowOf('2026-11-01');
    const result = buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [],
        stressRows: [
          {
            ...row('stress', [], 'garmin', '2026-11-01'),
            samples: [
              { t: new Date(fall.endMs - 1000).toISOString(), level: 5 },
            ],
          } as unknown as HealthMetricSamples,
        ],
        metrics: [],
      },
      fall
    );
    expect(result?.points).toHaveLength(300);
    expect(result?.points[299]?.stress).toBe(5);
  });

  it('draws sparse readings without holes between them', () => {
    const result = buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [],
        stressRows: [
          row('stress', [
            [0, 10],
            [30, 40],
            [60, 40],
          ]),
        ],
        metrics: [],
      },
      WINDOW
    );
    const stress = result?.points.slice(0, 13).map((point) => point.stress);
    expect(stress).toEqual([
      10, 10, 10, 10, 10, 10, 40, 40, 40, 40, 40, 40, 40,
    ]);
  });
});

describe('sleep and workouts', () => {
  const sleep = (
    id: string,
    from: number,
    to: number,
    values: Partial<BodyBatterySleep> = {}
  ): BodyBatterySleep => ({
    id,
    bedtime: at(from),
    wake_time: at(to),
    duration_in_seconds: (to - from) * 60,
    source: 'garmin',
    ...values,
  });
  const workout = (values: Record<string, unknown>) =>
    ({
      type: 'individual',
      source: 'garmin',
      name: 'Run',
      record_timezone: null,
      ...values,
    }) as unknown as ExerciseSessionResponse;
  const build = (
    nights: BodyBatterySleep[],
    sessions: ExerciseSessionResponse[]
  ) =>
    buildBodyBatteryStressDay(
      {
        bodyBatteryRows: [
          row('body_battery', [
            [570, 85],
            [573, 84],
            [612, 73],
            [615, 73],
          ]),
        ],
        stressRows: [],
        metrics: [],
        sleep: nights,
        sessions,
      },
      { ...WINDOW, timeZone: 'America/New_York' }
    )?.events ?? [];

  it("reads a workout's drain off the curve", () => {
    const events = build(
      [],
      [
        workout({ id: 'run', entry_time: '09:31:00', duration_minutes: 43.2 }),
        workout({ id: 'daily', entry_time: null, duration_minutes: 0 }),
        workout({ id: 'late', entry_time: '20:00:00', duration_minutes: 30 }),
      ]
    );
    expect(events.map((e) => [e.id, e.kind, e.change])).toEqual([
      ['run', 'workout', -12],
      ['late', 'workout', null],
    ]);
    expect(events[0]?.startMs).toBe(WINDOW.startMs + 571 * 60_000);
  });

  it('tells the night, a nap and the coming night apart', () => {
    const events = build(
      [
        sleep('night', -42, 485, { body_battery_change: 76 }),
        sleep('nap', 460, 492),
        sleep('tonight', 1400, 1900),
        sleep('phone', 0, 480, { source: 'healthkit' }),
        sleep('yesterday', -900, -60),
      ],
      []
    );
    expect(events.map((e) => [e.id, e.kind, e.change])).toEqual([
      ['night', 'sleep', 76],
      ['nap', 'nap', null],
      ['tonight', 'sleep', null],
    ]);
    expect(events.map((e) => e.endsLater)).toEqual([false, false, true]);
  });

  it("keeps the watch's copy of a workout two apps recorded", () => {
    const run = { entry_time: '09:31:00', duration_minutes: 40 };
    const events = build(
      [],
      [
        workout({ ...run, id: 'phone', source: 'healthkit' }),
        workout({ ...run, id: 'watch' }),
        workout({
          ...run,
          id: 'lift',
          source: 'sparky',
          entry_time: '18:00:00',
        }),
      ]
    );
    expect(events.map((e) => e.id)).toEqual(['watch', 'lift']);
  });
});

describe('bodyBatteryStressPaths', () => {
  const points = [
    { startMs: 0, bodyBattery: 0, stress: 20 },
    { startMs: 300_000, bodyBattery: null, stress: null },
    { startMs: 600_000, bodyBattery: 100, stress: 80 },
    { startMs: 900_000, bodyBattery: 50, stress: 0 },
  ];

  it('draws the curve across a gap and one shape per band', () => {
    const paths = bodyBatteryStressPaths(points, 40, 100);
    expect(paths.line).toBe('M5 100L25 0L35 50');
    expect(paths.area).toBe('M5 100L25 0L35 50L35 100L5 100Z');
    expect(paths.bands).toEqual({
      rest: 'M0 100V80H10V100ZM30 100V99H40V100Z',
      low: '',
      medium: '',
      high: 'M20 100V20H30V100Z',
    });
  });

  it('places a moment across the day and keeps it inside', () => {
    expect(
      [-1, 600_000, 9_999_999].map((ms) => dayFraction(ms, points))
    ).toEqual([0, 0.5, 1]);
  });
});
