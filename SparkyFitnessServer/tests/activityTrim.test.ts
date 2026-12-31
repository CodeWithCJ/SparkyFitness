import { describe, expect, it } from 'vitest';
import {
  suggestTrimEnd,
  trackTotals,
  type GpsTrackPoint,
} from '@workspace/shared';
import {
  trimActivity,
  type ActivityParts,
} from '../services/activityTrimCompute.js';

const START = Date.parse('2026-09-10T23:30:00Z');
const METRES_PER_DEGREE = 111_195;

/** One point a second heading north at each leg's speed. */
function track(legs: { seconds: number; mps: number; hr: number }[]) {
  const points: GpsTrackPoint[] = [];
  let metres = 0;
  let second = 0;
  for (const leg of legs) {
    for (let i = 0; i < leg.seconds; i++) {
      points.push({
        t: new Date(START + second * 1000).toISOString(),
        lat: 51 + metres / METRES_PER_DEGREE,
        lon: 0,
        hr: leg.hr,
      });
      metres += leg.mps;
      second++;
    }
  }
  return points;
}

// 5 km at 3 m/s, then 4 km in a car.
const RUN_SECONDS = 1667;
const points = track([
  { seconds: RUN_SECONDS, mps: 3, hr: 160 },
  { seconds: 267, mps: 15, hr: 90 },
]);

const parts: ActivityParts = {
  entry: {
    distance: 9,
    duration_minutes: 32.23,
    calories_burned: 500,
    entry_time: '23:30:00',
    avg_heart_rate: 150,
    vo2_max_estimate: 60,
  },
  points,
  laps: [],
  zones: [
    {
      entry_date: '2026-09-10',
      zone_index: 1,
      zone_lower_bpm: 80,
      zone_upper_bpm: 149,
      seconds_in_zone: 266,
      zone_method: 'percent_max',
    },
    {
      entry_date: '2026-09-10',
      zone_index: 2,
      zone_lower_bpm: 150,
      zone_upper_bpm: null,
      seconds_in_zone: RUN_SECONDS,
      zone_method: 'percent_max',
    },
  ],
  sets: [{ id: 'set', duration: 1934, distance: 9 }],
};

describe('trimming a recorded activity', () => {
  const suggestion = suggestTrimEnd(points, true)!;
  const window = { keep_from: points[0]!.t, keep_to: suggestion.at };

  it('suggests the end of the run, not the end of the drive', () => {
    expect(suggestion.reason).toBe('too_fast');
    const kept = trackTotals(points, window).meters;
    expect(Math.abs(kept - 5000)).toBeLessThan(100);
  });

  it('does not suggest a drive-speed cut for a ride', () => {
    expect(suggestTrimEnd(points, false)).toBeNull();
  });

  it('suggests cutting a long stop at the end', () => {
    const stopped = track([
      { seconds: 600, mps: 3, hr: 150 },
      { seconds: 400, mps: 0, hr: 90 },
    ]);
    expect(suggestTrimEnd(stopped, true)?.reason).toBe('stopped');
  });

  it('does not read samples without a position as a stop', () => {
    const moving = track([{ seconds: 600, mps: 1, hr: 150 }]);
    const sparse = moving.map((point, i) =>
      i > 200 && i < moving.length - 1
        ? { ...point, lat: undefined, lon: undefined }
        : point
    );
    // A ride: the drive-speed rule is for runs and would answer here instead.
    expect(suggestTrimEnd(sparse, false)).toBeNull();
  });

  it('does not cut a stop that the person moved on from without a position', () => {
    const resumed = track([
      { seconds: 600, mps: 3, hr: 150 },
      { seconds: 400, mps: 0, hr: 90 },
      { seconds: 600, mps: 3, hr: 150 },
    ]);
    const sensorOnly = resumed.map((point, i) =>
      i > 1000
        ? { ...point, lat: undefined, lon: undefined, speed: 3 }
        : point
    );
    expect(suggestTrimEnd(sensorOnly, false)).toBeNull();
  });

  it('makes distance, time, heart rate and zones follow the cut', () => {
    const trimmed = trimActivity(parts, window);
    expect(Number(trimmed.entry.distance)).toBeCloseTo(5, 0);
    expect(Number(trimmed.entry.duration_minutes)).toBeCloseTo(27.8, 0);
    expect(Number(trimmed.entry.calories_burned)).toBeLessThan(500);
    expect(trimmed.entry.avg_heart_rate).toBe(160);
    expect(trimmed.entry.vo2_max_estimate).toBeNull();
    expect(trimmed.entry.entry_time).toBe('23:30:00');
    expect(trimmed.zones.map((z) => z.zone_index)).toEqual([2]);
    expect(trimmed.sets[0]!.duration).toBeLessThan(1700);
    // The recording itself is untouched, so undo can put it back.
    expect(parts.points).toHaveLength(points.length);
    expect(parts.entry.distance).toBe(9);
  });

  it('moves the start time without leaving the day', () => {
    const late = trimActivity(parts, {
      keep_from: points[600]!.t,
      keep_to: suggestion.at,
    });
    expect(late.entry.entry_time).toBe('23:40:00');
    const acrossMidnight = trimActivity(
      { ...parts, entry: { ...parts.entry, entry_time: '23:55:00' } },
      { keep_from: points[600]!.t, keep_to: suggestion.at }
    );
    expect(acrossMidnight.entry.entry_time).toBe('23:55:00');
  });
});
