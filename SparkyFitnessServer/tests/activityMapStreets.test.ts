import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_MAP_STREET_LEVELS,
  activityMapStreetBuilder,
  haversineMeters,
  linesPassNear,
  type MapPoint,
} from '@workspace/shared';

const METERS = 1 / 111_195;
/** A place `x` metres east and `y` metres north of the equator's start. */
const at = (x: number, y: number): MapPoint => ({
  lat: y * METERS,
  lon: x * METERS,
});
const build = (activities: { route: MapPoint[][]; recent?: boolean }[]) => {
  const builder = activityMapStreetBuilder();
  activities.forEach(builder.add);
  return builder.streets();
};
const lengthOf = (streets: { points: MapPoint[] }[]) =>
  streets.reduce(
    (sum, { points }) =>
      sum +
      points
        .slice(1)
        .reduce((n, point, i) => n + haversineMeters(points[i]!, point), 0),
    0
  );
const TOP = ACTIVITY_MAP_STREET_LEVELS - 1;

describe('activityMapStreetBuilder', () => {
  it('draws a street used by 1,000 activities once', () => {
    const streets = build(
      Array.from({ length: 1000 }, (_, i) => {
        // GPS noise: up to 9 m to either side.
        const y = (i % 19) - 9;
        const line = [at(0, y), at(900, -y), at(2000, y)];
        return { route: [i % 2 ? line : line.reverse()] };
      })
    );
    expect(streets.length).toBeLessThanOrEqual(5);
    expect(lengthOf(streets)).toBeGreaterThan(1900);
    expect(lengthOf(streets)).toBeLessThan(2200);
    expect(streets.at(-1)!.level).toBe(TOP);
  });

  it('keeps every part of a route that crosses and repeats itself', () => {
    // A figure of eight with a dead end, 100 m from any other street.
    const route = [
      at(0, 0),
      at(600, 0),
      at(600, 600),
      at(0, 600),
      at(0, 0),
      at(0, -600),
      at(-600, -600),
      at(-600, 0),
      at(0, 0),
      at(300, 300),
    ];
    const streets = build([{ route: [route] }]);
    const drawn = streets.map(({ points }) => points);
    for (let i = 1; i < route.length; i++) {
      for (let step = 0; step <= 20; step++) {
        const share = step / 20;
        const place = {
          lat: route[i - 1]!.lat + (route[i]!.lat - route[i - 1]!.lat) * share,
          lon: route[i - 1]!.lon + (route[i]!.lon - route[i - 1]!.lon) * share,
        };
        expect(linesPassNear(drawn, place, 30)).toBe(true);
      }
    }
    // 5,224 m of streets; a corner may be cut a little.
    expect(lengthOf(streets)).toBeGreaterThan(4900);
    expect(lengthOf(streets)).toBeLessThan(5300);
  });

  it('shows a street used often as stronger than one used once', () => {
    const daily = [at(0, 0), at(1000, 0)];
    const streets = build([
      ...Array.from({ length: 30 }, () => ({ route: [daily] })),
      { route: [[at(0, 500), at(1000, 500)]] },
    ]);
    expect(streets.map(({ level }) => level)).toEqual([0, TOP]);
  });

  it('counts laps of the same loop as one use', () => {
    const lap = [at(0, 0), at(400, 0), at(400, 400), at(0, 400), at(0, 0)];
    const streets = build([{ route: [[...lap, ...lap, ...lap, ...lap]] }]);
    expect(new Set(streets.map(({ level }) => level))).toEqual(new Set([0]));
  });

  it('does not join streets a block apart, nor across a gap', () => {
    const streets = build([
      { route: [[at(0, 0), at(1000, 0)]] },
      {
        route: [
          [at(0, 80), at(400, 80)],
          [at(900, 80), at(1000, 80)],
        ],
      },
    ]);
    expect(streets).toHaveLength(3);
    const drawn = streets.map(({ points }) => points);
    expect(linesPassNear(drawn, at(650, 80), 30)).toBe(false);
  });

  it('marks what recent activities used, and draws it on top', () => {
    const streets = build([
      { route: [[at(0, 0), at(1000, 0)]], recent: true },
      { route: [[at(0, 500), at(1000, 500)]] },
    ]);
    expect(streets.map(({ recent }) => recent)).toEqual([false, true]);
  });

  it('works far from the equator', () => {
    const north = (x: number, y: number): MapPoint => ({
      lat: 64.1 + y * METERS,
      lon: -21.9 + (x * METERS) / Math.cos((64.1 * Math.PI) / 180),
    });
    const streets = build(
      Array.from({ length: 20 }, (_, i) => ({
        route: [[north(0, i - 10), north(1500, 10 - i)]],
      }))
    );
    expect(streets.length).toBeLessThanOrEqual(3);
    expect(lengthOf(streets)).toBeLessThan(1700);
  });

  it('has nothing to draw without a line', () => {
    expect(build([])).toEqual([]);
    expect(build([{ route: [] }, { route: [[at(0, 0)]] }])).toEqual([]);
  });
});
