import { describe, expect, it } from 'vitest';
import {
  POWER_CURVE_DURATIONS,
  powerCurve,
  trackHasPower,
} from '@workspace/shared';

const START = Date.UTC(2026, 11, 1, 7, 0, 0);
const at = (second: number) => new Date(START + second * 1000).toISOString();
/** One reading a second from `from`, each from `watts(i)`. */
const steady = (from: number, seconds: number, watts: (i: number) => number) =>
  Array.from({ length: seconds }, (_, i) => ({
    t: at(from + i),
    power: watts(i),
  }));

describe('powerCurve', () => {
  it('finds the best average for each window', () => {
    // 10 minutes at 200 W with a 20 s sprint at 600 W in the middle.
    const track = steady(0, 600, (i) => (i >= 300 && i < 320 ? 600 : 200));
    const [s5, s15, s30, m1, , m5, m10, m20] = powerCurve(track);
    expect(s5).toBe(600);
    expect(s15).toBe(600);
    // 20 s at 600 and 10 s at 200.
    expect(s30).toBe(Math.round((20 * 600 + 10 * 200) / 30));
    expect(m1).toBe(Math.round((20 * 600 + 40 * 200) / 60));
    expect(m5).toBeGreaterThan(200);
    expect(m10).toBe(Math.round((20 * 600 + 580 * 200) / 600));
    expect(m20).toBeNull();
  });

  it('holds a reading across a short gap, as smart recording leaves', () => {
    // A reading every 5 s for two minutes.
    const track = Array.from({ length: 25 }, (_, i) => ({
      t: at(i * 5),
      power: 250,
    }));
    expect(powerCurve(track, [120])).toEqual([250]);
  });

  it('never averages across a pause or a dropout', () => {
    const paused = [
      ...steady(0, 40, () => 300),
      // Two minutes stopped, then 40 s more.
      ...steady(160, 40, () => 300),
    ];
    expect(powerCurve(paused, [30, 60])).toEqual([300, null]);

    const dropout = steady(0, 80, () => 300).map((sample, i) =>
      i === 40 ? { t: sample.t, power: null } : sample
    );
    expect(powerCurve(dropout, [30, 60])).toEqual([300, null]);
  });

  it('ignores sensor spikes', () => {
    const track = steady(0, 30, (i) => (i === 10 ? 9000 : 200));
    expect(powerCurve(track, [5])).toEqual([200]);
  });

  it('is all null without power', () => {
    const track = Array.from({ length: 30 }, (_, i) => ({ t: at(i) }));
    expect(powerCurve(track)).toEqual(POWER_CURVE_DURATIONS.map(() => null));
    expect(trackHasPower(track)).toBe(false);
    expect(trackHasPower(steady(0, 5, () => 120))).toBe(true);
  });

  it('reads samples in time order, whatever order they are stored in', () => {
    const track = steady(0, 10, (i) => (i < 5 ? 400 : 100)).reverse();
    expect(powerCurve(track, [5])).toEqual([400]);
  });
});
