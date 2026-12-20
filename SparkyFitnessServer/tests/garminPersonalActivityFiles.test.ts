import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  ORIGINAL_FILE_FIELD,
  exerciseSetsFromFitGroups,
  expandPersonalApiActivities,
  expandPersonalApiActivity,
} from '../integrations/garminconnect/garminPersonalActivityFiles.js';

const FIT = readFileSync(
  new URL('./fixtures/tennis-activity.fit', import.meta.url)
);

/** A ZIP holding the given files uncompressed (method 0), as Garmin serves one. */
function storedZip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralDirectory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDirectory, end]);
}

function withFile(zip: Buffer | string, activity: Record<string, unknown>) {
  return {
    activity,
    [ORIGINAL_FILE_FIELD]:
      typeof zip === 'string' ? zip : zip.toString('base64'),
  };
}

const SUMMARY = {
  activityId: 4242,
  activityName: 'Evening tennis',
  calories: 321,
  distance: null,
  active_calories: 250,
};

describe('expandPersonalApiActivity', () => {
  it('adds the samples, laps and zones of the FIT file and keeps the summary values', () => {
    const zip = storedZip([{ name: '4242_ACTIVITY.fit', data: FIT }]);
    const result = expandPersonalApiActivity(
      withFile(zip, SUMMARY),
      'user-1'
    ) as Record<string, unknown>;

    expect(result).not.toHaveProperty(ORIGINAL_FILE_FIELD);
    const activity = result.activity as Record<string, unknown>;
    expect(activity.activityId).toBe(4242);
    expect(activity.activityName).toBe('Evening tennis');
    expect(activity.calories).toBe(321);
    expect(activity.active_calories).toBe(250);
    // A null summary value never blanks what the file holds.
    expect(activity).toHaveProperty('distance');
    expect(activity.distance).not.toBeNull();

    const details = result.details as Record<string, unknown[]>;
    expect(details.activityDetailMetrics.length).toBeGreaterThan(0);
    expect(details.metricDescriptors.length).toBeGreaterThan(0);
    expect(
      (result.splits as { lapDTOs: unknown[] }).lapDTOs.length
    ).toBeGreaterThan(0);
    expect(Array.isArray(result.hr_in_timezones)).toBe(true);
    expect(result).not.toHaveProperty('exercise_sets');
  });

  it('finds the FIT file among other entries, whatever its case', () => {
    const zip = storedZip([
      { name: 'readme.txt', data: Buffer.from('hello') },
      { name: 'ACTIVITY.FIT', data: FIT },
    ]);
    const result = expandPersonalApiActivity(
      withFile(zip, SUMMARY),
      'user-1'
    ) as Record<string, unknown>;
    expect(result).toHaveProperty('details');
  });

  it('keeps the summary alone when the ZIP has no FIT file', () => {
    const zip = storedZip([{ name: 'readme.txt', data: Buffer.from('x') }]);
    expect(expandPersonalApiActivity(withFile(zip, SUMMARY), 'user-1')).toEqual(
      { activity: SUMMARY }
    );
  });

  it('keeps the summary alone when the file is not a ZIP', () => {
    expect(
      expandPersonalApiActivity(
        withFile(Buffer.from('not a zip at all'), SUMMARY),
        'user-1'
      )
    ).toEqual({ activity: SUMMARY });
  });

  it('keeps the summary alone when the FIT file cannot be read', () => {
    const zip = storedZip([
      { name: 'a.fit', data: Buffer.from('garbage that is not FIT') },
    ]);
    expect(expandPersonalApiActivity(withFile(zip, SUMMARY), 'user-1')).toEqual(
      { activity: SUMMARY }
    );
  });

  it('ignores an empty or oversized original file', () => {
    expect(expandPersonalApiActivity(withFile('', SUMMARY), 'user-1')).toEqual({
      activity: SUMMARY,
    });
    const huge = 'A'.repeat(12 * 1024 * 1024);
    expect(
      expandPersonalApiActivity(withFile(huge, SUMMARY), 'user-1')
    ).toEqual({ activity: SUMMARY });
  });

  it('passes an activity with no original file through untouched', () => {
    const item = { activity: SUMMARY };
    expect(expandPersonalApiActivity(item, 'user-1')).toBe(item);
    expect(expandPersonalApiActivities([item, null], 'user-1')).toEqual([
      item,
      null,
    ]);
  });
});

describe('exerciseSetsFromFitGroups', () => {
  it('turns FIT groups into Garmin sets with grams, rests and running start times', () => {
    const start = Date.UTC(2026, 11, 1, 18, 0, 0);
    const sets = exerciseSetsFromFitGroups([
      {
        name: 'Bench Press',
        category: 'bench_press',
        startTime: start,
        endTime: null,
        totalDuration: 0,
        activeDuration: 0,
        sets: [
          {
            set_number: 1,
            set_type: 'Warmup',
            reps: 10,
            weight: 40,
            duration: 30,
            rest_time: 60,
            notes: '',
          },
          {
            set_number: 2,
            set_type: 'Working Set',
            reps: 5,
            weight: 82.5,
            duration: 20,
            rest_time: 0,
            notes: '',
          },
        ],
      },
    ]);

    expect(sets).toEqual([
      {
        setType: 'WARM_UP',
        duration: 30,
        repetitionCount: 10,
        weight: 40000,
        startTime: '2026-12-01T18:00:00.000Z',
        exercises: [{ name: 'BENCH_PRESS', category: 'BENCH_PRESS' }],
      },
      {
        setType: 'REST',
        duration: 60,
        startTime: '2026-12-01T18:00:30.000Z',
      },
      {
        setType: 'ACTIVE',
        duration: 20,
        repetitionCount: 5,
        weight: 82500,
        startTime: '2026-12-01T18:01:30.000Z',
        exercises: [{ name: 'BENCH_PRESS', category: 'BENCH_PRESS' }],
      },
    ]);
  });

  it('leaves start times out when the group has none', () => {
    const [set] = exerciseSetsFromFitGroups([
      {
        name: 'Plank',
        category: 'core',
        startTime: null,
        endTime: null,
        totalDuration: 0,
        activeDuration: 0,
        sets: [
          {
            set_number: 1,
            set_type: 'Working Set',
            reps: 0,
            weight: 0,
            duration: 60,
            rest_time: 0,
            notes: '',
          },
        ],
      },
    ]);
    expect(set).not.toHaveProperty('startTime');
    expect(set.exercises).toEqual([{ name: 'PLANK', category: 'CORE' }]);
  });
});
