/**
 * Cuts the start and end off a GPS route before it is shared, so a post does
 * not show where someone lives. Runs on the server; the full track is never
 * stored with a post.
 */
import { haversineMeters } from '../utils/routeGeometry.ts';

export interface SharedRoutePoint {
  lat: number;
  lon: number;
}

/** How much of each end of a route is removed, in metres. */
export const SOCIAL_ROUTE_TRIM_METERS = 200;
/** A route keeps at most this many points in a post. */
export const SOCIAL_ROUTE_MAX_POINTS = 200;

/**
 * Whether a point is further than `trimMeters` from both ends of its route,
 * measured both along the route (`alongMeters` of `totalMeters`) and in a
 * straight line to each of `ends`. The one rule for hiding where a route
 * starts and stops.
 */
export function isFarFromRouteEnds(
  point: SharedRoutePoint,
  alongMeters: number,
  totalMeters: number,
  ends: readonly SharedRoutePoint[],
  trimMeters: number = SOCIAL_ROUTE_TRIM_METERS
): boolean {
  return (
    alongMeters > trimMeters &&
    totalMeters - alongMeters > trimMeters &&
    ends.every((end) => haversineMeters(end, point) > trimMeters)
  );
}

/**
 * The points further than `trimMeters` from both ends, measured both along the
 * route and in a straight line (a loop that passes home again is cut there
 * too). Only the longest unbroken stretch is kept, so no line is ever drawn
 * across a removed part. Fewer than two points means there is no route to show.
 */
export function trimRouteEnds(
  points: readonly SharedRoutePoint[],
  trimMeters: number = SOCIAL_ROUTE_TRIM_METERS
): SharedRoutePoint[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return [];

  const along: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1]! + haversineMeters(points[i - 1]!, points[i]!));
  }
  const total = along[along.length - 1]!;

  let kept: SharedRoutePoint[] = [];
  let stretch: SharedRoutePoint[] = [];
  points.forEach((point, i) => {
    if (
      !isFarFromRouteEnds(point, along[i]!, total, [first, last], trimMeters)
    ) {
      stretch = [];
      return;
    }
    stretch.push(point);
    if (stretch.length > kept.length) kept = stretch;
  });
  if (kept.length < 2) return [];

  // Evenly spaced, both ends included.
  const count = Math.min(kept.length, SOCIAL_ROUTE_MAX_POINTS);
  const thinned = Array.from(
    { length: count },
    (_, i) => kept[Math.round((i * (kept.length - 1)) / (count - 1))]!
  );
  // Coordinates to about one metre; nothing else about a point is kept.
  return thinned.map((p) => ({
    lat: Math.round(p.lat * 1e5) / 1e5,
    lon: Math.round(p.lon * 1e5) / 1e5,
  }));
}
