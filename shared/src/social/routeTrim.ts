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
 * The points further than `trimMeters` from both ends, measured both along the
 * route and in a straight line (a loop that passes home again is cut there
 * too). Fewer than two points left means there is no route to show.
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

  const kept = points.filter(
    (point, i) =>
      along[i]! > trimMeters &&
      total - along[i]! > trimMeters &&
      haversineMeters(first, point) > trimMeters &&
      haversineMeters(last, point) > trimMeters
  );
  if (kept.length < 2) return [];

  const step = Math.max(1, Math.ceil(kept.length / SOCIAL_ROUTE_MAX_POINTS));
  const thinned = kept.filter((_, i) => i % step === 0);
  if (thinned[thinned.length - 1] !== kept[kept.length - 1]) {
    thinned.push(kept[kept.length - 1]!);
  }
  // Coordinates to about one metre; nothing else about a point is kept.
  return thinned.map((p) => ({
    lat: Math.round(p.lat * 1e5) / 1e5,
    lon: Math.round(p.lon * 1e5) / 1e5,
  }));
}
