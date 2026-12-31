/**
 * Lines for the "everywhere you have been" activity map: a GPS track thinned
 * to what a map needs, broken where the track has a gap, and packed into short
 * strings. Pure functions, so the server and every client share one rule.
 */
import type { RouteBounds } from './routeGeometry.ts';
import {
  distanceToSegment,
  filterGpsTrackOutliers,
  haversineMeters,
  localProjector,
  pointsWithCoordinates,
  routeBounds,
  routeDistanceMeters,
  simplifyRoute,
  type MaybeLatLon,
} from './routeGeometry.ts';
import { isFarFromRouteEnds } from '../social/routeTrim.ts';

export interface MapPoint {
  lat: number;
  lon: number;
}

/** How far a thinned line may stray from the recorded track, in metres. */
export const ACTIVITY_MAP_TOLERANCE_METERS = 10;
/** Most points kept for one activity, over all of its lines. */
export const ACTIVITY_MAP_MAX_POINTS = 200;
/** A hop shorter than this is never a gap. */
const MIN_GAP_METERS = 200;
/** A sparse track has long hops everywhere; a gap must stand out from them. */
const GAP_MEDIAN_FACTOR = 5;
/** How finely a line is walked when its ends are hidden, in metres. */
const TRIM_STEP_METERS = 25;

const toMapPoint = ({ lat, lon }: MapPoint): MapPoint => ({ lat, lon });

/**
 * The track cut wherever the recording lost its place, so no straight line is
 * drawn across a tunnel or a lost signal.
 */
function splitAtGaps(points: readonly MapPoint[]): MapPoint[][] {
  const hops = points
    .slice(1)
    .map((point, i) => haversineMeters(points[i]!, point));
  const sorted = [...hops].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const gapMeters = Math.max(MIN_GAP_METERS, median * GAP_MEDIAN_FACTOR);

  const parts: MapPoint[][] = [];
  let part: MapPoint[] = [];
  points.forEach((point, i) => {
    if (i > 0 && hops[i - 1]! > gapMeters) {
      parts.push(part);
      part = [];
    }
    part.push(point);
  });
  if (part.length > 0) parts.push(part);
  return parts;
}

/**
 * The lines to draw for one activity: outliers dropped, cut at gaps, and
 * thinned to at most `ACTIVITY_MAP_MAX_POINTS` points together. The first and
 * last line may be a single point: nothing is drawn for it, but it marks where
 * the activity really started or ended for `hideLineEnds`. Empty when the
 * track has no route (an indoor workout).
 */
export function activityMapLines(track: readonly MaybeLatLon[]): MapPoint[][] {
  const points = filterGpsTrackOutliers(pointsWithCoordinates(track)).map(
    toMapPoint
  );
  if (points.length < 2) return [];

  const all = splitAtGaps(points);
  let parts = all.filter(
    (part, i) => part.length > 1 || i === 0 || i === all.length - 1
  );
  if (!parts.some((part) => part.length > 1)) return [];

  // Two points is the least a line can have, so a track in very many pieces
  // keeps its longest ones, always with the first and last.
  const maxParts = ACTIVITY_MAP_MAX_POINTS / 2;
  if (parts.length > maxParts) {
    const longest = new Set(
      parts
        .map((part, i) => ({ i, length: routeDistanceMeters(part) }))
        .slice(1, -1)
        .sort((a, b) => b.length - a.length)
        .slice(0, maxParts - 2)
        .map(({ i }) => i)
    );
    const lastPart = parts.length - 1;
    parts = parts.filter((_, i) => i === 0 || i === lastPart || longest.has(i));
  }

  const lengths = parts.map((part) => routeDistanceMeters(part));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const spare = ACTIVITY_MAP_MAX_POINTS - parts.length * 2;
  return parts.map((part, i) => {
    const share = total > 0 ? Math.floor((spare * lengths[i]!) / total) : 0;
    return simplifyRoute(
      part,
      2 + share,
      ACTIVITY_MAP_TOLERANCE_METERS
    ).points.map(toMapPoint);
  });
}

/**
 * The lines with `trimMeters` removed around where the activity started and
 * ended, wherever the route comes back past either place. Every remaining
 * stretch is kept as its own line.
 */
export function hideLineEnds(
  lines: readonly (readonly MapPoint[])[],
  trimMeters?: number
): MapPoint[][] {
  const drawn = lines.filter((line) => line.length > 1);
  const firstLine = drawn[0];
  const lastLine = drawn[drawn.length - 1];
  if (!firstLine || !lastLine) return [];
  // The recorded ends, and the drawn ones when a gap separates the two.
  const ends = [
    lines[0]![0],
    firstLine[0],
    lastLine[lastLine.length - 1],
    lines[lines.length - 1]!.at(-1),
  ].filter((point): point is MapPoint => point !== undefined);

  const total = drawn.reduce((sum, line) => sum + routeDistanceMeters(line), 0);
  const kept: MapPoint[][] = [];
  let before = 0;
  for (const line of drawn) {
    let stretch: MapPoint[] = [];
    const finish = () => {
      if (stretch.length > 1) kept.push(stretch);
      stretch = [];
    };
    // The last point walked, held back until it is known to be needed: only
    // the line's own points and the edges of a cut are kept.
    let pending: MapPoint | null = null;
    const visit = (point: MapPoint, along: number, isVertex: boolean) => {
      if (!isFarFromRouteEnds(point, along, total, ends, trimMeters)) {
        if (pending) stretch.push(pending);
        pending = null;
        finish();
        return;
      }
      if (isVertex || stretch.length === 0) {
        stretch.push(point);
        pending = null;
      } else {
        pending = point;
      }
    };

    visit(line[0]!, before, true);
    for (let i = 1; i < line.length; i++) {
      const from = line[i - 1]!;
      const to = line[i]!;
      const length = haversineMeters(from, to);
      const steps = Math.max(1, Math.ceil(length / TRIM_STEP_METERS));
      // The short way round the date line.
      const span = to.lon - from.lon;
      const shortSpan = span - 360 * Math.round(span / 360);
      for (let step = 1; step <= steps; step++) {
        const share = step / steps;
        const lon = from.lon + shortSpan * share;
        visit(
          {
            lat: from.lat + (to.lat - from.lat) * share,
            lon: lon - 360 * Math.round(lon / 360),
          },
          before + length * share,
          step === steps
        );
      }
      before += length;
    }
    finish();
  }
  return kept;
}

/** Coordinates are stored to five decimals, about one metre. */
const PRECISION = 1e5;

function encodeNumber(value: number): string {
  let rest = value < 0 ? ~(value << 1) : value << 1;
  let text = '';
  while (rest >= 0x20) {
    text += String.fromCharCode((0x20 | (rest & 0x1f)) + 63);
    rest >>= 5;
  }
  return text + String.fromCharCode(rest + 63);
}

/** Packs a line into the common "encoded polyline" text format. */
export function encodeMapLine(points: readonly MapPoint[]): string {
  let lat = 0;
  let lon = 0;
  let text = '';
  for (const point of points) {
    const nextLat = Math.round(point.lat * PRECISION);
    const nextLon = Math.round(point.lon * PRECISION);
    text += encodeNumber(nextLat - lat) + encodeNumber(nextLon - lon);
    lat = nextLat;
    lon = nextLon;
  }
  return text;
}

/** Reads a line written by `encodeMapLine`; a damaged tail is ignored. */
export function decodeMapLine(text: string): MapPoint[] {
  const points: MapPoint[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    while (index < text.length) {
      const chunk = text.charCodeAt(index++) - 63;
      result |= (chunk & 0x1f) << shift;
      if (chunk < 0x20) return result & 1 ? ~(result >> 1) : result >> 1;
      shift += 5;
    }
    return null;
  };
  while (index < text.length) {
    const dLat = next();
    const dLon = next();
    if (dLat === null || dLon === null) break;
    lat += dLat;
    lon += dLon;
    points.push({ lat: lat / PRECISION, lon: lon / PRECISION });
  }
  return points;
}

/** Whether any of the lines passes within `meters` of a place. */
export function linesPassNear(
  lines: readonly (readonly MapPoint[])[],
  place: MapPoint,
  meters: number
): boolean {
  const project = localProjector(place);
  const here = { x: 0, y: 0 };
  return lines.some((line) => {
    const flat = line.map(project);
    return flat.some(
      (point, i) =>
        i > 0 && distanceToSegment(here, flat[i - 1]!, point).distance <= meters
    );
  });
}

/** Size of the squares activities are counted in, in degrees (about 20 km). */
const AREA_DEGREES = 0.2;

/**
 * The bounds of some points. Across the date line the plain bounds span the
 * whole world, so the interval is the circle left after its widest empty gap.
 */
function unwrappedBounds(points: readonly MapPoint[]): RouteBounds | null {
  const bounds = routeBounds(points);
  if (!bounds || bounds.maxLon - bounds.minLon <= 180) return bounds;
  const lons = points.map((p) => p.lon).sort((a, b) => a - b);
  let widest = lons[0]! + 360 - lons[lons.length - 1]!;
  let split = -1;
  for (let i = 0; i < lons.length - 1; i++) {
    const gap = lons[i + 1]! - lons[i]!;
    if (gap > widest) {
      widest = gap;
      split = i;
    }
  }
  if (split < 0) return bounds;
  const cut = lons[split]!;
  return routeBounds(
    points.map((p) => (p.lon <= cut ? { ...p, lon: p.lon + 360 } : p))
  );
}

/**
 * The part of the world with the most activities, so a map opens on home
 * rather than zoomed out over every holiday. Null with nothing to show.
 */
export function busiestMapArea(
  activities: readonly (readonly (readonly MapPoint[])[])[]
): RouteBounds | null {
  const areas = new Map<string, RouteBounds[]>();
  for (const lines of activities) {
    const bounds = unwrappedBounds(lines.flat());
    if (!bounds) continue;
    const row = Math.floor((bounds.minLat + bounds.maxLat) / 2 / AREA_DEGREES);
    const column = Math.floor(
      (bounds.minLon + bounds.maxLon) / 2 / AREA_DEGREES
    );
    const key = `${row},${column}`;
    const area = areas.get(key);
    if (area) area.push(bounds);
    else areas.set(key, [bounds]);
  }
  let busiest: RouteBounds[] = [];
  for (const area of areas.values()) {
    if (area.length > busiest.length) busiest = area;
  }
  const corners = busiest.flatMap((b) => [
    { lat: b.minLat, lon: b.minLon },
    { lat: b.maxLat, lon: b.maxLon },
  ]);
  return unwrappedBounds(corners);
}
