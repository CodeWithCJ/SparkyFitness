import { describe, expect, it } from 'vitest';
import {
  countJsonValues,
  packSeries,
  packWorkoutSeries,
  unpackSeries,
  unpackWorkoutSeries,
  unreadablePackedField,
} from '@workspace/shared';

const COLUMNS = {
  t: 'time',
  value: 'number',
  other: 'number',
  name: 'text',
} as const;
const T = '2026-10-16T09:00:00.123Z';

describe('packed series', () => {
  it('returns the same rows, with missing cells left out', () => {
    const rows = [
      { t: T, value: -0.1278123456789, name: 'com.a,b;c' },
      { t: T, value: 1e-7, other: 0 },
      { t: T },
    ];
    const packed = packSeries(rows, COLUMNS);
    expect(packed).not.toBeNull();
    expect(unpackSeries(packed, COLUMNS, 3)).toEqual(rows);
  });

  it('keeps a list of one single-column row and an empty list', () => {
    for (const rows of [[{ t: T }], []]) {
      expect(unpackSeries(packSeries(rows, COLUMNS), COLUMNS, 5)).toEqual(rows);
    }
  });

  it('does not pack what it cannot carry', () => {
    expect(packSeries([{ t: T, unknown: 1 }], COLUMNS)).toBeNull();
    expect(packSeries([{ t: 'yesterday' }], COLUMNS)).toBeNull();
    expect(packSeries([{ t: T, value: NaN }], COLUMNS)).toBeNull();
    expect(packSeries([{ t: T, name: '' }], COLUMNS)).toBeNull();
    expect(packSeries([null], COLUMNS)).toBeNull();
  });

  it.each([
    ['another version', 'v2;t;1'],
    ['an unknown column', 'v1;t,nope;1,2'],
    ['an inherited column', 'v1;constructor;1'],
    ['a repeated column', 'v1;t,t;1,1'],
    ['too few cells', 'v1;t,value;1'],
    ['too many cells', 'v1;t,value;1,2,3'],
    ['a bad number', 'v1;value;0x10'],
    ['a number out of range', 'v1;value;1e999'],
    ['a bad time', 'v1;t;2026-10-16'],
    ['a time out of range', 'v1;t;99999999999999999'],
    ['bad text', 'v1;name;%E0%A4%A'],
    ['more rows than allowed', 'v1;t;1;2;3;4'],
    ['no header', 'v1'],
    ['not text', 7],
  ])('refuses %s', (_name, packed) => {
    expect(unpackSeries(packed, COLUMNS, 3)).toBeNull();
  });

  it('counts values the way a firewall does', () => {
    expect(countJsonValues([{ a: 1, b: null, c: [], d: { e: 'x' } }])).toBe(4);
  });

  it('returns a workout with a large raw session unchanged', () => {
    const workout = {
      type: 'ExerciseSession',
      gps_points: [{ t: T, lat: 1, lon: 2 }],
      raw_data: {
        exerciseRoute: {
          route: Array.from({ length: 500 }, (_, i) => ({
            time: T,
            latitude: i,
            altitude: { inMeters: i },
          })),
        },
      },
    };
    const packed = packWorkoutSeries(workout);
    expect(countJsonValues(packed)).toBe(3);
    expect(unpackWorkoutSeries(packed)).toEqual(workout);
    expect(workout.gps_points).toHaveLength(1);
  });

  it('names a packed field it could not read', () => {
    const record = unpackWorkoutSeries({ raw_data_packed: '{' });
    expect(unreadablePackedField(record)).toBe('raw_data_packed');
    expect(unreadablePackedField({ gps_points: [] })).toBeNull();
  });
});
