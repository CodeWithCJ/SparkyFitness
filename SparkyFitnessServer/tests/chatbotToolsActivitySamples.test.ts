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
  source: 'garmin',
  duration_minutes: 20,
});

const entryById = vi.mocked(getExerciseEntryById);
const details = vi.mocked(getActivityDetailsForOwnedEntry);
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

beforeEach(() => {
  vi.resetAllMocks();
  details.mockResolvedValue([]);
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
