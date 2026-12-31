import { describe, expect, it } from 'vitest';
import {
  buildRacePacePlan,
  nearestRaceMarker,
  raceCourseMeters,
  racePacerStatus,
  racePaceSplits,
  racePlanSecondsAt,
  type RacePacePlan,
  type RoutePoint,
} from '@workspace/shared';

const MILE = 1609.344;
const tenK = (over: Partial<Parameters<typeof buildRacePacePlan>[0]> = {}) =>
  buildRacePacePlan({
    distanceMeters: 10_000,
    goalSeconds: 3000,
    splitMeters: 1000,
    ...over,
  });
const paces = (plan: RacePacePlan | null) =>
  racePaceSplits(plan!).map((split) => Math.round(split.seconds));

/** A course due north with a point every 50 m and the height `at` gives. */
const course = (
  meters: number,
  height: (at: number) => number | undefined
): RoutePoint[] =>
  Array.from({ length: meters / 50 + 1 }, (_, i) => ({
    lat: 50 + (i * 50) / 111_195.08,
    lon: 5,
    alt: height(i * 50),
  }));

describe('race pace plan', () => {
  it('splits a flat race evenly and ends on the goal', () => {
    const splits = racePaceSplits(tenK()!);
    expect(splits).toHaveLength(10);
    expect(paces(tenK())).toEqual(Array(10).fill(300));
    expect(splits[9]!.totalSeconds).toBe(3000);
  });

  it('gives the last piece of a marathon its own shorter split', () => {
    const plan = buildRacePacePlan({
      distanceMeters: 42_195,
      goalSeconds: 14_400,
      splitMeters: 1000,
    })!;
    const splits = racePaceSplits(plan);
    expect(splits).toHaveLength(43);
    const last = splits[42]!;
    expect(last.endMeters - last.startMeters).toBeCloseTo(195);
    expect(last.secondsPerKm).toBeCloseTo(341.3, 0);
    expect(last.totalSeconds).toBe(14_400);
    expect(
      racePaceSplits(
        buildRacePacePlan({
          distanceMeters: 42_195,
          goalSeconds: 14_400,
          splitMeters: MILE,
        })!
      )
    ).toHaveLength(27);
  });

  it('makes no split of a rounding leftover', () => {
    const plan = tenK({ distanceMeters: 10_000.4 })!;
    expect(racePaceSplits(plan)).toHaveLength(10);
  });

  it('starts slower and ends faster when asked, on the same goal', () => {
    const plan = tenK({ strategy: 'faster_finish' })!;
    const seconds = paces(plan);
    expect(seconds[0]).toBeGreaterThan(300);
    expect(seconds[9]).toBeLessThan(300);
    expect([...seconds].sort((a, b) => b - a)).toEqual(seconds);
    expect(plan.timeline.at(-1)).toBe(3000);
  });

  it('slows uphill and speeds up downhill', () => {
    const hill = course(10_000, (at) =>
      at < 5000 ? at * 0.03 : (10_000 - at) * 0.03
    );
    const plan = tenK({ course: hill })!;
    expect(plan.course).toBe('used');
    const seconds = paces(plan);
    expect(seconds[1]).toBeGreaterThan(310);
    expect(seconds[8]).toBeLessThan(290);
    expect(plan.timeline.at(-1)).toBe(3000);
  });

  it('counts a climb and descent inside one split instead of cancelling them', () => {
    // Up and down 25 m within the first kilometre, flat after.
    const bump = course(10_000, (at) =>
      at < 1000 ? 25 - Math.abs(at - 500) * 0.05 : 0
    );
    const plan = tenK({ course: bump })!;
    expect(paces(plan)[0]).toBeGreaterThan(paces(plan)[5]!);
    // Halfway up the hill the plan allows more than half the split.
    expect(racePlanSecondsAt(plan, 500)).toBeGreaterThan(
      racePaceSplits(plan)[0]!.seconds / 2 + 5
    );
  });

  it('falls back to a flat plan and says why', () => {
    const noHeight = tenK({ course: course(10_000, () => undefined) })!;
    expect(noHeight.course).toBe('no_elevation');
    expect(paces(noHeight)).toEqual(Array(10).fill(300));
    expect(tenK({ course: course(5000, () => 0) })!.course).toBe(
      'distance_mismatch'
    );
  });

  it('refuses a goal nobody could run, and a race without one', () => {
    expect(tenK({ goalSeconds: 50 })).toBeNull();
    expect(tenK({ goalSeconds: 100_000 })).toBeNull();
    expect(tenK({ goalSeconds: null })).toBeNull();
    expect(tenK({ distanceMeters: null })).toBeNull();
  });
});

describe('live pacer', () => {
  const plan = tenK()!;

  it('says how far ahead or behind, with a few seconds counted as on pace', () => {
    expect(racePacerStatus(plan, 5000, 1480)).toEqual({
      aheadSeconds: 20,
      state: 'ahead',
      targetSecondsPerKm: 300,
      projectedSeconds: 2960,
    });
    expect(racePacerStatus(plan, 5000, 1530).state).toBe('behind');
    expect(racePacerStatus(plan, 5000, 1504).state).toBe('on_pace');
  });

  it('projects no finish before it can tell', () => {
    expect(racePacerStatus(plan, 0, 0).projectedSeconds).toBeNull();
    expect(racePacerStatus(plan, 900, 260).projectedSeconds).toBeNull();
    const marathon = buildRacePacePlan({
      distanceMeters: 42_195,
      goalSeconds: 14_400,
      splitMeters: 1000,
    })!;
    expect(racePacerStatus(marathon, 4000, 1300).projectedSeconds).toBeNull();
  });

  it('corrects GPS that reads long at a marker, and after it', () => {
    const marker = { recordedMeters: 5050, courseMeters: 5000 };
    expect(raceCourseMeters(5050, marker)).toBe(5000);
    expect(raceCourseMeters(6060, marker)).toBeCloseTo(6000);
    expect(raceCourseMeters(6060)).toBe(6060);
  });

  it('does not carry a lost stretch of GPS forward', () => {
    // 1 km missed in a tunnel: the place is fixed, later distance is not doubled.
    const marker = { recordedMeters: 2000, courseMeters: 3000 };
    expect(raceCourseMeters(3000, marker)).toBeCloseTo(4030);
  });

  it('offers a marker only when it is clear which one is meant', () => {
    expect(nearestRaceMarker(plan, 5040)).toBe(5000);
    expect(nearestRaceMarker(plan, 5500)).toBeNull();
    expect(nearestRaceMarker(plan, 40)).toBeNull();
    // The finish line is not a marker.
    expect(nearestRaceMarker(plan, 9990)).toBeNull();
    const used = { recordedMeters: 5040, courseMeters: 5000 };
    expect(nearestRaceMarker(plan, 5010, used)).toBeNull();
    expect(nearestRaceMarker(plan, 6030, used)).toBe(6000);
  });
});
