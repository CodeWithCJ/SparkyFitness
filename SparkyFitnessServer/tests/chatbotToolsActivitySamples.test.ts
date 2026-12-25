import { vi, beforeEach, describe, expect, it } from 'vitest';
import {
  bucketSamples,
  samplesFromTrackPoints,
  summarizeSamples,
} from '../services/activitySamplesService.js';
import { buildActivitySamplesTools } from '../ai/tools/activitySamplesTools.js';
import { CHARACTER_LIMIT } from '../ai/tools/truncation.js';
import { MCP_TOOL_READ_ACCESS } from '../ai/mcp/toolAccess.js';
import { getExerciseEntryById } from '../models/exerciseEntry.js';
import { getActivityDetailsForOwnedEntry } from '../models/activityDetailsRepository.js';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
import {
  getExerciseEntryHeadersByDate,
  getGpsPointsForExerciseEntry,
} from '../models/workoutTelemetryRepository.js';
import preferenceService from '../services/preferenceService.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

vi.mock('../models/exerciseEntry.js', () => ({
  getExerciseEntryById: vi.fn(),
  default: {},
}));
vi.mock('../models/activityDetailsRepository.js', () => ({
  getActivityDetailsForOwnedEntry: vi.fn(),
  default: {},
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  getHealthMetricSamples: vi.fn(),
}));
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  getExerciseEntryHeadersByDate: vi.fn(),
  getGpsPointsForExerciseEntry: vi.fn(),
}));
vi.mock('../services/preferenceService.js', () => ({
  default: { getUserPreferences: vi.fn() },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const USER = 'user-1';
const ENTRY_A = '00000000-0000-4000-8000-00000000000a';
const ENTRY_B = '00000000-0000-4000-8000-00000000000b';
const DAY = '2030-01-15';
const T0 = Date.parse('2030-01-15T15:00:00.000Z');
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
// 2.5 m/s is 9.0 km/h, or 5.6 mph.
const SPEED = 2.5;

const point = (sec: number, hr?: number, speed?: number) => ({
  t: at(sec),
  lat: 1,
  lon: 1,
  hr,
  speed,
});

const header = (id: string, name: string) => ({
  id,
  exercise_name: name,
  entry_date: DAY,
  entry_time: '10:00:00',
  record_timezone: null,
  source: 'garmin',
  duration_minutes: 20,
});

const entryById = vi.mocked(getExerciseEntryById);
const details = vi.mocked(getActivityDetailsForOwnedEntry);
const healthSamples = vi.mocked(getHealthMetricSamples);
const headersByDate = vi.mocked(getExerciseEntryHeadersByDate);
const gpsRow = vi.mocked(getGpsPointsForExerciseEntry);
const preferences = vi.mocked(preferenceService.getUserPreferences);

const run = async (args: Record<string, unknown>) =>
  String(
    await buildActivitySamplesTools(USER, 'America/New_York')
      .sparky_get_activity_samples.execute!(args as never, toolOpts)
  );

const track = (points: ReturnType<typeof point>[]) =>
  ({ points }) as Awaited<ReturnType<typeof getGpsPointsForExerciseEntry>>;

const activityFile = (rows: number[][]) =>
  [
    {
      detail_data: {
        details: {
          metricDescriptors: [
            { key: 'directTimestamp', metricsIndex: 0 },
            { key: 'directHeartRate', metricsIndex: 1 },
            { key: 'directSpeed', metricsIndex: 2 },
          ],
          activityDetailMetrics: rows.map((metrics) => ({ metrics })),
        },
      },
    },
  ] as unknown as Awaited<ReturnType<typeof getActivityDetailsForOwnedEntry>>;

// One day's background heart rate, as health_metric_samples stores it.
const background = (samples: { t: string; bpm: number; ex?: string }[]) =>
  [
    {
      id: 'hms-1',
      user_id: USER,
      metric: 'heart_rate',
      entry_date: DAY,
      source_provider: 'test',
      device_name: null,
      samples,
    },
  ] as unknown as Awaited<ReturnType<typeof getHealthMetricSamples>>;

beforeEach(() => {
  vi.resetAllMocks();
  details.mockResolvedValue([]);
  healthSamples.mockResolvedValue([]);
  preferences.mockResolvedValue({
    default_distance_unit: 'km',
  } as Awaited<ReturnType<typeof preferenceService.getUserPreferences>>);
});

describe('activity sample bucketing', () => {
  it('buckets by elapsed minutes and leaves missing readings out', () => {
    const samples = samplesFromTrackPoints([
      point(185, 120),
      point(0, 100, 1),
      point(30, 110, 2),
      point(60, 0, 3),
      point(90),
      { t: 'not-a-time', lat: 1, lon: 1, hr: 200, speed: 9 },
    ]);

    // The point with no readings and the one with no time are dropped.
    expect(samples).toHaveLength(4);
    expect(summarizeSamples(samples)).toEqual({
      sample_count: 4,
      avg_hr: 110,
      max_hr: 120,
      avg_speed_mps: 2,
      max_speed_mps: 3,
    });
    expect(bucketSamples(samples, 1)).toEqual([
      {
        start_minute: 0,
        sample_count: 2,
        avg_hr: 105,
        max_hr: 110,
        avg_speed_mps: 1.5,
      },
      // Heart rate 0 is no reading, not a zero.
      {
        start_minute: 1,
        sample_count: 1,
        avg_hr: null,
        max_hr: null,
        avg_speed_mps: 3,
      },
      // Minute 2 had no samples, so it has no row.
      {
        start_minute: 3,
        sample_count: 1,
        avg_hr: 120,
        max_hr: 120,
        avg_speed_mps: null,
      },
    ]);
    expect(bucketSamples(samples, 5)).toHaveLength(1);
  });
});

describe('sparky_get_activity_samples', () => {
  beforeEach(() => {
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'Running'),
      user_id: USER,
    });
  });

  it('is classified read-only for MCP', () => {
    expect(MCP_TOOL_READ_ACCESS.sparky_get_activity_samples).toBe('read');
  });

  it('reports stored trackpoints in local time and km/h', async () => {
    gpsRow.mockResolvedValue(
      track([point(0, 120, SPEED), point(1, 122, SPEED)])
    );

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain('# Activity samples: Running (2030-01-15)');
    expect(out).toContain('(stored trackpoints)');
    expect(out).toContain(
      '- First sample: 2030-01-15 10:00 (America/New_York)'
    );
    expect(out).toContain('- Heart rate: avg 121, max 122 bpm');
    expect(out).toContain('- Speed: avg 9.0, max 9.0 km/h');
    expect(out).toContain('0 | 121 | 122 | 9.0 | 2');
    expect(details).not.toHaveBeenCalled();
  });

  it("uses mph when the user's distance unit is miles", async () => {
    preferences.mockResolvedValue({
      default_distance_unit: 'miles',
    } as Awaited<ReturnType<typeof preferenceService.getUserPreferences>>);
    gpsRow.mockResolvedValue(track([point(0, 120, SPEED)]));

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain('- Speed: avg 5.6, max 5.6 mph');
  });

  it('reads the activity file when no trackpoints are stored', async () => {
    // An indoor activity: the stored row holds an empty track.
    gpsRow.mockResolvedValue(track([]));
    details.mockResolvedValue(
      activityFile([
        [T0, 130, SPEED],
        [T0 + 1000, 132, SPEED],
      ])
    );

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain('(synced activity file)');
    expect(out).toContain('0 | 131 | 132 | 9.0 | 2');
    // Looked up by the entry's owner, so a file a diary delegate imported
    // is found too, and by detail type, so other detail rows are not read.
    expect(details).toHaveBeenCalledWith(USER, ENTRY_A, 'full_activity_data');
  });

  it('takes speed from the activity file when the trackpoints have heart rate only', async () => {
    gpsRow.mockResolvedValue(track([point(0, 120), point(1, 122)]));
    details.mockResolvedValue(
      activityFile([
        [T0, 130, SPEED],
        [T0 + 1000, 132, SPEED],
      ])
    );

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain(
      '(heart rate from stored trackpoints; speed from synced activity file)'
    );
    // One sample per instant, not one per source.
    expect(out).toContain('2 samples');
    expect(out).toContain('0 | 121 | 122 | 9.0 | 2');
    // Heart rate stays the trackpoints' own.
    expect(out).toContain('- Heart rate: avg 121, max 122 bpm');
    expect(out).toContain('- Speed: avg 9.0, max 9.0 km/h');
  });

  it("ignores another provider's activity data", async () => {
    gpsRow.mockResolvedValue(null);
    details.mockResolvedValue([
      { detail_data: { workout: {} } },
    ] as unknown as Awaited<
      ReturnType<typeof getActivityDetailsForOwnedEntry>
    >);

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toBe('Running has no heart rate or speed samples.');
  });

  it('widens the rows of a long activity to fit the response limit', async () => {
    // Ten hours at one sample a minute.
    gpsRow.mockResolvedValue(
      track(Array.from({ length: 600 }, (_, i) => point(i * 60, 120, SPEED)))
    );

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out.length).toBeLessThanOrEqual(CHARACTER_LIMIT);
    expect(out).toContain('Rows widened from 1 to 5 minutes');
    // The last row is still there: nothing is cut off.
    expect(out).toContain('595 | 120 | 120 | 9.0 | 5');
  });

  it('shortens a very long entry name and keeps every row', async () => {
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'R'.repeat(9_000)),
      user_id: USER,
    });
    gpsRow.mockResolvedValue(
      track([point(0, 120, SPEED), point(60, 122, SPEED)])
    );

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out.length).toBeLessThanOrEqual(CHARACTER_LIMIT);
    expect(out).toContain('… (truncated)');
    expect(out).not.toContain('Rows widened');
    expect(out).toContain('1 | 122 | 122 | 9.0 | 1');
  });

  it('cuts trailing rows that do not fit even at the widest interval', async () => {
    // One sample an hour for 400 hours: 400 rows at any interval.
    gpsRow.mockResolvedValue(
      track(Array.from({ length: 400 }, (_, i) => point(i * 3600, 120, SPEED)))
    );

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out.length).toBeLessThanOrEqual(CHARACTER_LIMIT);
    expect(out).toContain('Rows widened from 1 to 60 minutes');
    expect(out).toContain('0 | 120 | 120 | 9.0 | 1');
    expect(out).not.toContain('23940 | 120');
    expect(out).toContain('Later rows were left out');
  });

  it("refuses another user's entry", async () => {
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'Running'),
      user_id: 'someone-else',
    });

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain('Error [NOT_FOUND]');
    expect(gpsRow).not.toHaveBeenCalled();
    expect(details).not.toHaveBeenCalled();
  });

  it('lists the choices when several activities that day have samples', async () => {
    headersByDate.mockResolvedValue([
      header(ENTRY_A, 'Walking'),
      header(ENTRY_B, 'Running'),
    ]);
    gpsRow.mockResolvedValue(track([point(0, 100, 1)]));

    const out = await run({ date: DAY });

    expect(headersByDate).toHaveBeenCalledWith(USER, DAY);
    expect(out).toContain(ENTRY_A);
    expect(out).toContain(ENTRY_B);
  });

  it('keeps every choice id when the activity names are very long', async () => {
    headersByDate.mockResolvedValue([
      header(ENTRY_A, 'A'.repeat(9000)),
      header(ENTRY_B, 'B'.repeat(9000)),
    ]);
    gpsRow.mockResolvedValue(track([point(0, 100, 1)]));

    const out = await run({ date: DAY });

    expect(out).toContain(`ID: ${ENTRY_A}`);
    expect(out).toContain(`ID: ${ENTRY_B}`);
    expect(out).toContain('(truncated)');
  });

  it('skips entries without samples and applies the name filter', async () => {
    headersByDate.mockResolvedValue([
      header(ENTRY_A, 'Bench Press'),
      header(ENTRY_B, 'Running'),
    ]);
    gpsRow.mockImplementation(async (id) =>
      id === ENTRY_B ? track([point(0, 140, SPEED)]) : null
    );

    expect(await run({ date: DAY })).toContain(`- Entry ID: ${ENTRY_B}`);
    expect(await run({ date: DAY, exercise_name: 'bench' })).toContain(
      'Error [NOT_FOUND]'
    );
  });

  it('requires an entry id or a date', async () => {
    const out = await run({ exercise_name: 'run' });

    expect(out).toContain('Error [VALIDATION]');
    expect(out).toContain('exercise_entry_id');
  });

  it('rejects an entry id that is not a UUID', async () => {
    const out = await run({ exercise_entry_id: 'abc' });

    expect(out).toContain('Error [VALIDATION]');
    expect(entryById).not.toHaveBeenCalled();
  });
});

describe('sparky_get_activity_samples background heart rate', () => {
  // The entry runs 10:00 to 10:20 in America/New_York, which is T0 to
  // T0 + 20 min.
  const inWindow = [
    { t: at(-60), bpm: 90 }, // a minute before the start
    { t: at(60), bpm: 101 },
    { t: at(120), bpm: 103 },
    { t: at(30 * 60), bpm: 150 }, // ten minutes after the end
  ];

  beforeEach(() => {
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'Rowing'),
      user_id: USER,
    });
    gpsRow.mockResolvedValue(null);
  });

  it('reads samples inside the workout window when nothing else has heart rate', async () => {
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain(
      "- Source: garmin (background heart rate samples from the day, not the activity's own recording)"
    );
    // The samples before the start and after the end are left out.
    expect(out).toContain('2 samples');
    expect(out).toContain('- Heart rate: avg 102, max 103 bpm');
    expect(out).toContain(
      '- Speed: none (background samples carry heart rate only)'
    );
    expect(out).toContain('0 | 101 | 101 | - | 1');
    expect(out).toContain('1 | 103 | 103 | - | 1');
    // The day before the entry day through the day after.
    expect(healthSamples).toHaveBeenCalledWith(
      USER,
      USER,
      'heart_rate',
      '2030-01-14',
      '2030-01-16'
    );
  });

  it('prefers samples tagged with the workout over the window', async () => {
    healthSamples.mockResolvedValue(
      background([...inWindow, { t: at(45 * 60), bpm: 130, ex: ENTRY_A }])
    );

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain('- Heart rate: avg 130, max 130 bpm');
    expect(out).toContain('1 samples');
  });

  it('reads no more than a day of background samples for a huge duration', async () => {
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'Running'),
      user_id: USER,
      duration_minutes: 10_000_000,
    });
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(healthSamples.mock.calls[0]?.slice(3)).toEqual([
      '2030-01-14',
      '2030-01-16',
    ]);
    expect(out).toContain('the logged duration is over 24 hours');
  });

  it('says the read was capped when no sample falls inside it', async () => {
    const long = { ...header(ENTRY_A, 'Running'), duration_minutes: 3000 };
    const late = background([{ t: at(26 * 3600), bpm: 110 }]);
    entryById.mockResolvedValue({ ...long, user_id: USER });
    healthSamples.mockResolvedValue(late);

    const byId = await run({ exercise_entry_id: ENTRY_A });
    expect(byId).toContain('has no heart rate or speed samples');
    expect(byId).toContain('the logged duration is over 24 hours');

    headersByDate.mockResolvedValue([long]);
    const byDate = await run({ date: '2030-01-15' });
    expect(byDate).toContain('No activity with heart rate or speed samples');
    expect(byDate).toContain('the logged duration is over 24 hours');
  });

  it('does not read background samples when the trackpoints have heart rate', async () => {
    gpsRow.mockResolvedValue(track([point(0, 120, SPEED)]));
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain('(stored trackpoints)');
    expect(details).not.toHaveBeenCalled();
    expect(healthSamples).not.toHaveBeenCalled();
  });

  it('does not read background samples when the activity file has heart rate', async () => {
    details.mockResolvedValue(activityFile([[T0, 130, SPEED]]));
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain('(synced activity file)');
    expect(out).toContain('- Heart rate: avg 130, max 130 bpm');
    expect(healthSamples).not.toHaveBeenCalled();
  });

  it('adds background heart rate to trackpoints that only have speed', async () => {
    gpsRow.mockResolvedValue(
      track([point(60, undefined, SPEED), point(120, undefined, SPEED)])
    );
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ exercise_entry_id: ENTRY_A });

    expect(out).toContain(
      "(heart rate from background heart rate samples from the day, not the activity's own recording; speed from stored trackpoints)"
    );
    expect(out).toContain('- Heart rate: avg 102, max 103 bpm');
    expect(out).toContain('- Speed: avg 9.0, max 9.0 km/h');
  });

  it('uses only tagged samples for an entry without a start time', async () => {
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'Rowing'),
      entry_time: null,
      user_id: USER,
    });
    healthSamples.mockResolvedValue(background(inWindow));

    expect(await run({ exercise_entry_id: ENTRY_A })).toBe(
      'Rowing has no heart rate or speed samples. It has no start time or duration, so only background samples tagged with it could be used.'
    );

    healthSamples.mockResolvedValue(
      background([...inWindow, { t: at(60), bpm: 111, ex: ENTRY_A }])
    );
    expect(await run({ exercise_entry_id: ENTRY_A })).toContain(
      '- Heart rate: avg 111, max 111 bpm'
    );
  });

  it('uses only tagged samples for an entry without a duration', async () => {
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'Rowing'),
      duration_minutes: null,
      user_id: USER,
    });
    healthSamples.mockResolvedValue(
      background([...inWindow, { t: at(60), bpm: 112, ex: ENTRY_B }])
    );

    // Another workout's tagged sample is not this one's either.
    expect(await run({ exercise_entry_id: ENTRY_A })).toContain(
      'has no heart rate or speed samples'
    );
  });

  it("reads the window in the entry's recorded timezone", async () => {
    // 15:00 in UTC is T0; in the user's America/New_York it would be 20:00 UTC.
    entryById.mockResolvedValue({
      ...header(ENTRY_A, 'Rowing'),
      entry_time: '15:00:00',
      record_timezone: 'UTC',
      user_id: USER,
    });
    healthSamples.mockResolvedValue(background(inWindow));

    expect(await run({ exercise_entry_id: ENTRY_A })).toContain(
      '- Heart rate: avg 102, max 103 bpm'
    );
  });

  it('reads the day before when the workout started before midnight in the user timezone', async () => {
    // 00:30 in Berlin on the entry day is 18:30 the day before in New York,
    // so the samples sit on the previous day's row.
    const lateEntry = {
      ...header(ENTRY_A, 'Rowing'),
      entry_time: '00:30:00',
      record_timezone: 'Europe/Berlin',
    };
    entryById.mockResolvedValue({ ...lateEntry, user_id: USER });
    headersByDate.mockResolvedValue([lateEntry]);
    healthSamples.mockImplementation(async (_u, _a, _m, start, end) =>
      start <= '2030-01-14' && '2030-01-14' <= end
        ? background([
            { t: '2030-01-14T23:31:00.000Z', bpm: 101 },
            { t: '2030-01-14T23:32:00.000Z', bpm: 103 },
          ])
        : []
    );

    expect(await run({ exercise_entry_id: ENTRY_A })).toContain(
      '- Heart rate: avg 102, max 103 bpm'
    );
    expect(await run({ date: DAY })).toContain(
      '- Heart rate: avg 102, max 103 bpm'
    );
  });

  it('reads the days the workout window covers in the user timezone', async () => {
    // 00:05 on the entry day in Kiritimati (UTC+14) is 23:05 two days earlier
    // in Pago Pago (UTC-11), so the samples sit on that day's row.
    const farEntry = {
      ...header(ENTRY_A, 'Rowing'),
      entry_time: '00:05:00',
      record_timezone: 'Pacific/Kiritimati',
    };
    entryById.mockResolvedValue({ ...farEntry, user_id: USER });
    headersByDate.mockResolvedValue([farEntry]);
    healthSamples.mockImplementation(async (_u, _a, _m, start, end) =>
      start <= '2030-01-13' && '2030-01-13' <= end
        ? background([
            { t: '2030-01-14T10:06:00.000Z', bpm: 101 },
            { t: '2030-01-14T10:07:00.000Z', bpm: 103 },
          ])
        : []
    );
    const runIn = async (args: Record<string, unknown>) =>
      String(
        await buildActivitySamplesTools(USER, 'Pacific/Pago_Pago')
          .sparky_get_activity_samples.execute!(args as never, toolOpts)
      );

    expect(await runIn({ exercise_entry_id: ENTRY_A })).toContain(
      '- Heart rate: avg 102, max 103 bpm'
    );
    expect(await runIn({ date: DAY })).toContain(
      '- Heart rate: avg 102, max 103 bpm'
    );
  });

  it('prefers a recorded activity to one matched only by background samples on a date', async () => {
    headersByDate.mockResolvedValue([
      header(ENTRY_A, 'Yoga'),
      header(ENTRY_B, 'Running'),
    ]);
    gpsRow.mockImplementation(async (id) =>
      id === ENTRY_B ? track([point(0, 140, SPEED)]) : null
    );
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ date: DAY });

    expect(out).toContain(`- Entry ID: ${ENTRY_B}`);
    expect(out).toContain('(stored trackpoints)');
    expect(healthSamples).not.toHaveBeenCalled();
  });

  it('lists background-only matches on a date and reads the day once', async () => {
    headersByDate.mockResolvedValue([
      header(ENTRY_A, 'Yoga'),
      header(ENTRY_B, 'Stretching'),
      // A daily calorie total some providers log as an entry.
      header('00000000-0000-4000-8000-00000000000c', 'Active Calories'),
    ]);
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ date: DAY });

    expect(out).toContain(
      'Several activities have background heart rate samples in their time window'
    );
    expect(out).toContain(ENTRY_A);
    expect(out).toContain(ENTRY_B);
    expect(out).not.toContain('Active Calories');
    expect(healthSamples).toHaveBeenCalledTimes(1);
  });

  it('finds the one background-only match on a date', async () => {
    headersByDate.mockResolvedValue([
      header(ENTRY_A, 'Yoga'),
      { ...header(ENTRY_B, 'Stretching'), entry_time: null },
    ]);
    healthSamples.mockResolvedValue(background(inWindow));

    const out = await run({ date: DAY });

    expect(out).toContain(`- Entry ID: ${ENTRY_A}`);
    expect(out).toContain('background heart rate samples');
  });
});
