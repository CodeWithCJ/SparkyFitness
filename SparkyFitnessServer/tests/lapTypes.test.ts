import { describe, expect, it } from 'vitest';
import { runningPartOfLaps } from '@workspace/shared';

const lap = (
  lap_type: string | null,
  distance_meters: number | string | null,
  duration_seconds: number
) => ({ lap_type, distance_meters, duration_seconds });

describe('runningPartOfLaps', () => {
  it('adds up the active laps only', () => {
    expect(
      runningPartOfLaps([
        lap('warmup', 300, 300),
        lap('active', 1600, 600),
        lap('recovery', 100, 90),
        lap('active', '400', 150),
        lap('cooldown', 280, 300),
      ])
    ).toEqual({
      distanceMeters: 2000,
      seconds: 750,
      avgHeartRate: null,
      leavesOutLaps: true,
    });
  });

  it('says when nothing was left out', () => {
    expect(runningPartOfLaps([lap('active', 1000, 360)])?.leavesOutLaps).toBe(
      false
    );
  });

  it('is null when a lap has no kind or there is no running distance', () => {
    expect(
      runningPartOfLaps([lap('active', 1000, 360), lap(null, 500, 200)])
    ).toBeNull();
    expect(runningPartOfLaps([])).toBeNull();
    expect(
      runningPartOfLaps([lap('warmup', 300, 300), lap('active', null, 600)])
    ).toBeNull();
  });

  it('averages the heart rate of the active laps by time', () => {
    const withHr = (type: string, seconds: number, avg_heart_rate: number) => ({
      ...lap(type, 1000, seconds),
      avg_heart_rate,
    });
    const laps = [
      withHr('warmup', 300, 100),
      withHr('active', 300, 130),
      withHr('active', 900, 150),
    ];
    expect(runningPartOfLaps(laps)?.avgHeartRate).toBe(145);
    // One lap without a heart rate would skew the average.
    expect(
      runningPartOfLaps([...laps, lap('active', 1000, 300)])?.avgHeartRate
    ).toBeNull();
  });
});
