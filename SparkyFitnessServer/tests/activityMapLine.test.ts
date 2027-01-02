import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_MAP_MAX_POINTS,
  activityMapLines,
  busiestMapArea,
  decodeMapLine,
  distanceToSegment,
  encodeMapLine,
  haversineMeters,
  hideLineEnds,
  linesPassNear,
  localProjector,
  type MapPoint,
} from '@workspace/shared';

const HOME = { lat: 40, lon: -74 };
const project = localProjector(HOME);
const DEG = 111195;
/** A place `east` and `north` metres from home. */
const place = (east: number, north: number): MapPoint => ({
  lat: HOME.lat + north / DEG,
  lon: HOME.lon + east / (DEG * Math.cos((HOME.lat * Math.PI) / 180)),
});
/** A straight walk between places, one point about every `step` metres. */
const walk = (stops: [number, number][], step = 10): MapPoint[] => {
  const points: MapPoint[] = [place(...stops[0]!)];
  for (let i = 1; i < stops.length; i++) {
    const [ax, ay] = stops[i - 1]!;
    const [bx, by] = stops[i]!;
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
    for (let k = 1; k <= n; k++) {
      points.push(place(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
    }
  }
  return points;
};
/** Metres from a point to the nearest part of a line. */
const offLine = (point: MapPoint, line: readonly MapPoint[]) => {
  const flat = line.map(project);
  return Math.min(
    ...flat
      .slice(1)
      .map(
        (end, i) => distanceToSegment(project(point), flat[i]!, end).distance
      )
  );
};

describe('activityMapLines', () => {
  it('draws a run with a 2 km gap as two lines', () => {
    const lines = activityMapLines([
      ...walk([
        [0, 0],
        [1000, 0],
      ]),
      ...walk([
        [3000, 0],
        [4000, 0],
      ]),
    ]);
    expect(lines).toHaveLength(2);
    expect(haversineMeters(lines[0]!.at(-1)!, place(1000, 0))).toBeLessThan(2);
    expect(haversineMeters(lines[1]![0]!, place(3000, 0))).toBeLessThan(2);
  });

  it('keeps a sparse track whole, since long hops are normal for it', () => {
    const lines = activityMapLines(
      walk(
        [
          [0, 0],
          [6000, 0],
        ],
        300
      )
    );
    expect(lines).toHaveLength(1);
  });

  it('thins 10,000 points to 200 or fewer that stay near the track', () => {
    const track = Array.from({ length: 10_000 }, (_, i) =>
      place(i * 2, 400 * Math.sin(i / 250) + 60 * Math.sin(i / 60))
    );
    const lines = activityMapLines(track);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.length).toBeLessThanOrEqual(ACTIVITY_MAP_MAX_POINTS);
    const near = track.filter((p) => offLine(p, lines[0]!) <= 10).length;
    expect(near / track.length).toBeGreaterThan(0.95);
  });

  it('stays within the limit however many pieces a track is in', () => {
    const track = Array.from({ length: 300 }, (_, i) =>
      walk([
        [i * 600, 0],
        [i * 600 + 100, 0],
      ])
    ).flat();
    const lines = activityMapLines(track);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.flat().length).toBeLessThanOrEqual(ACTIVITY_MAP_MAX_POINTS);
  });

  it('has nothing for an indoor workout or a single fix', () => {
    expect(activityMapLines([{}, {}, {}])).toEqual([]);
    expect(activityMapLines([HOME])).toEqual([]);
  });
});

describe('hideLineEnds', () => {
  const closest = (lines: MapPoint[][], to: MapPoint) =>
    Math.min(...lines.map((line) => offLine(to, line)));

  it('removes 200 m around both ends', () => {
    const lines = activityMapLines(
      walk([
        [0, 0],
        [3000, 0],
      ])
    );
    const hidden = hideLineEnds(lines);
    expect(hidden).toHaveLength(1);
    expect(closest(hidden, place(0, 0))).toBeGreaterThan(195);
    expect(closest(hidden, place(3000, 0))).toBeGreaterThan(195);
    expect(closest(hidden, place(0, 0))).toBeLessThan(260);
  });

  it('removes the part of a loop that passes home again, and keeps the rest', () => {
    // Out east, straight back past the door on one long street, then west.
    const lines = activityMapLines(
      walk([
        [0, 0],
        [1500, 0],
        [1500, 50],
        [-1500, 50],
        [-1500, 0],
        [0, 0],
      ])
    );
    const hidden = hideLineEnds(lines);
    expect(hidden.length).toBeGreaterThan(1);
    expect(closest(hidden, HOME)).toBeGreaterThan(195);
    expect(closest(hidden, place(1500, 25))).toBeLessThan(40);
    expect(closest(hidden, place(-1500, 25))).toBeLessThan(40);
  });

  it('hides the real start when the signal was lost right after it', () => {
    const lines = activityMapLines([
      HOME,
      ...walk([
        [600, 0],
        [600, 2000],
        [0, 2000],
        [0, -1500],
      ]),
    ]);
    expect(closest(hideLineEnds(lines), HOME)).toBeGreaterThan(195);
  });

  it('leaves nothing of a run that never got far from home', () => {
    const lines = activityMapLines(
      walk([
        [0, 0],
        [150, 0],
        [150, 100],
        [0, 0],
      ])
    );
    expect(hideLineEnds(lines)).toEqual([]);
  });
});

describe('encodeMapLine', () => {
  it('matches the published example of the format', () => {
    const line = [
      { lat: 38.5, lon: -120.2 },
      { lat: 40.7, lon: -120.95 },
      { lat: 43.252, lon: -126.453 },
    ];
    expect(encodeMapLine(line)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodeMapLine(encodeMapLine(line))).toEqual(line);
  });

  it('ignores a damaged tail', () => {
    expect(decodeMapLine('_p~iF~ps|U_ulL')).toEqual([
      { lat: 38.5, lon: -120.2 },
    ]);
  });
});

describe('reading the map', () => {
  const street = walk([
    [0, 0],
    [1000, 0],
  ]);

  it('finds the lines at a place, between points too', () => {
    const line = [street[0]!, street.at(-1)!];
    expect(linesPassNear([line], place(500, 20), 30)).toBe(true);
    expect(linesPassNear([line], place(500, 60), 30)).toBe(false);
  });

  it('opens on the area with the most activities, not the whole world', () => {
    const abroad = [
      { lat: -33.9, lon: 151.2 },
      { lat: -33.91, lon: 151.21 },
    ];
    const area = busiestMapArea([[abroad], [street], [street]]);
    expect(area!.minLat).toBeCloseTo(40, 1);
    expect(area!.maxLat).toBeCloseTo(40, 1);
    expect(busiestMapArea([])).toBeNull();
  });
});
