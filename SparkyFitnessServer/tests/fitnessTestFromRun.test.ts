import { describe, expect, it } from 'vitest';
import {
  farthestInDuration,
  fitnessTestCandidatesFromRun,
  measureFitnessTestFromRun,
  type EffortSample,
} from '@workspace/shared';

/** One sample a second over stretches of steady pace: [seconds, metres per second]. */
function run(stretches: [number, number][]): EffortSample[] {
  const samples: EffortSample[] = [{ seconds: 0, meters: 0 }];
  let t = 0;
  let m = 0;
  for (const [seconds, speed] of stretches) {
    for (let i = 0; i < seconds; i++) {
      t += 1;
      m += speed;
      samples.push({ seconds: t, meters: m });
    }
  }
  return samples;
}

describe('farthestInDuration', () => {
  it('finds the fastest stretch of a fixed length, not the whole run', () => {
    // 10 minutes easy at 2.5 m/s, 12 minutes hard at 4 m/s, 10 minutes easy.
    const samples = run([
      [600, 2.5],
      [720, 4],
      [600, 2.5],
    ]);
    const window = farthestInDuration(samples, 720)!;
    expect(window.meters).toBeCloseTo(2880, 0);
    expect(window.startSeconds).toBeCloseTo(600, 0);
    expect(window.endSeconds).toBeCloseTo(1320, 0);
    expect(window.metersAfter(360)).toBeCloseTo(1440, 0);
  });

  it('is null when no unbroken stretch is that long', () => {
    expect(farthestInDuration(run([[600, 3]]), 720)).toBeNull();
  });

  it('never spans a pause', () => {
    const first = run([[500, 3.5]]);
    const second = run([[500, 3.5]]).map((s) => ({
      seconds: s.seconds + 1000,
      meters: s.meters + 1750,
    }));
    expect(farthestInDuration([...first, ...second], 720)).toBeNull();
  });

  it('does not count a pause at the end of the stretch', () => {
    // 10 minutes at 3.5 m/s, then 2 minutes standing still.
    const paused = run([
      [600, 3.5],
      [120, 0],
    ]);
    expect(farthestInDuration(paused, 720)).toBeNull();
    // The same pause followed by a signal gap and a later sample.
    const later = [...paused, { seconds: 800, meters: 2100 }];
    expect(farthestInDuration(later, 720)).toBeNull();
  });
});

describe('measureFitnessTestFromRun', () => {
  it('reads a 5K as the fastest 5 km inside the run', () => {
    const samples = run([
      [600, 2.5],
      [1500, 5000 / 1500],
      [600, 2.5],
    ]);
    const read = measureFitnessTestFromRun('5k', samples)!;
    expect(read.measurement).toEqual({
      type: '5k',
      distanceMeters: 5000,
      durationSeconds: 1500,
    });
    expect(read.startSeconds).toBeCloseTo(600, 0);
  });

  it('reads a Cooper test as the farthest 12 minutes', () => {
    const read = measureFitnessTestFromRun(
      'cooper',
      run([
        [300, 2.5],
        [720, 3.5],
        [300, 2.5],
      ])
    )!;
    expect(read.measurement.durationSeconds).toBe(720);
    expect(read.measurement.distanceMeters).toBe(2520);
  });

  it('reads the 30-minute run with the distance at its 10-minute mark', () => {
    const read = measureFitnessTestFromRun(
      '30min',
      run([
        [600, 2.5],
        [600, 3.4],
        [1200, 3.6],
        [300, 2],
      ])
    )!;
    expect(read.measurement.durationSeconds).toBe(1800);
    expect(read.measurement.distanceMeters).toBe(6360);
    expect(read.measurement.splitDistanceMeters).toBe(2040);
  });

  it('is null for a run too short for the test', () => {
    expect(measureFitnessTestFromRun('5k', run([[600, 3]]))).toBeNull();
    expect(measureFitnessTestFromRun('30min', run([[1500, 3]]))).toBeNull();
  });
});

describe('fitnessTestCandidatesFromRun', () => {
  it('lists every test the run holds a believable result for', () => {
    const candidates = fitnessTestCandidatesFromRun(
      run([
        [600, 2.5],
        [1800, 3.4],
        [300, 2.5],
      ])
    );
    expect(candidates.map((c) => c.measurement.type)).toEqual([
      '5k',
      '30min',
      'cooper',
    ]);
    for (const candidate of candidates) {
      expect(candidate.outcome.paces.thresholdSecondsPerKm).toBeGreaterThan(0);
    }
  });

  it('offers only the timed tests for a run shorter than 5 km', () => {
    const candidates = fitnessTestCandidatesFromRun(run([[900, 3.2]]));
    expect(candidates.map((c) => c.measurement.type)).toEqual(['cooper']);
  });

  it('is empty for a walk too slow to be a test', () => {
    expect(fitnessTestCandidatesFromRun(run([[2400, 0.3]]))).toEqual([]);
  });
});
