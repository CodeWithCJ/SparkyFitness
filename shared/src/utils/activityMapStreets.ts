/**
 * The activity map as one set of streets. A phone map draws one native shape
 * per line, so a thousand activities on the same streets would be a thousand
 * shapes on top of each other. Here each street is drawn once, with how often
 * it was used, which looks the same and stays small however many there are.
 */
import { haversineMeters } from './routeGeometry.ts';
import type { MapPoint } from './activityMapLine.ts';

/** Two activities this close, in metres, are on the same street. */
const SAME_STREET_METERS = 25;
/** How finely each line is walked: well under the distance above. */
const STEP_METERS = 15;
const METERS_PER_DEGREE = 111_195;
/** Squares twice as wide as the distance, so two rows hold every neighbour. */
const CELL_DEGREES = (2 * SAME_STREET_METERS) / METERS_PER_DEGREE;
/** More columns than a row of the grid can have. */
const CELL_COLUMNS = 1e7;

/** Shades a street can have, from used once to used all the time. */
export const ACTIVITY_MAP_STREET_LEVELS = 5;

export interface ActivityMapStreet {
  points: MapPoint[];
  /** 0 for a street used once or rarely, up to `LEVELS - 1`. */
  level: number;
  /** Whether an activity marked as recent used it. */
  recent: boolean;
}

interface Place extends MapPoint {
  uses: number;
  lastUsedBy: number;
  recent: boolean;
}

/**
 * How strong a street is: used once is the lightest, and used by about a third
 * of the activities is at the top, however many there are.
 */
const levelOf = (uses: number, activityCount: number): number => {
  const strength = 1 - 0.1 ** ((uses - 1) / Math.max(6, activityCount * 0.3));
  return Math.min(
    ACTIVITY_MAP_STREET_LEVELS - 1,
    Math.floor(strength * ACTIVITY_MAP_STREET_LEVELS)
  );
};

/** Finds the known place nearest to a point, or adds the point as a new one. */
function placeFinder(places: Place[]) {
  const cells = new Map<number, number[]>();
  const columnWidths = new Map<number, number>();
  const columnWidth = (row: number): number => {
    let width = columnWidths.get(row);
    if (width === undefined) {
      const middle = ((row + 0.5) * CELL_DEGREES * Math.PI) / 180;
      width = CELL_DEGREES / Math.max(0.01, Math.cos(middle));
      columnWidths.set(row, width);
    }
    return width;
  };
  // A line takes several steps inside the same four squares, so the places in
  // them are looked up once.
  let nearRow = NaN;
  let nearColumn = NaN;
  let nearby: number[] = [];

  return (lat: number, lon: number): number => {
    const row = Math.floor(lat / CELL_DEGREES - 0.5);
    const column = Math.floor(lon / columnWidth(row) - 0.5);
    if (row !== nearRow || column !== nearColumn) {
      nearRow = row;
      nearColumn = column;
      nearby = [];
      for (const r of [row, row + 1]) {
        // The rows are not quite in line with each other, so one more column.
        const first = r === row ? column : Math.floor(lon / columnWidth(r)) - 1;
        const last = r === row ? column + 1 : first + 2;
        for (let c = first; c <= last; c++) {
          const cell = cells.get(r * CELL_COLUMNS + c);
          if (cell) nearby.push(...cell);
        }
      }
    }
    const lonScale = CELL_DEGREES / columnWidth(row);
    let nearest = -1;
    let nearestSquared = (SAME_STREET_METERS / METERS_PER_DEGREE) ** 2;
    for (const id of nearby) {
      const place = places[id]!;
      const dLat = place.lat - lat;
      const dLon = (place.lon - lon) * lonScale;
      const squared = dLat * dLat + dLon * dLon;
      if (squared <= nearestSquared) {
        nearest = id;
        nearestSquared = squared;
      }
    }
    if (nearest >= 0) return nearest;

    const ownRow = Math.floor(lat / CELL_DEGREES);
    const key = ownRow * CELL_COLUMNS + Math.floor(lon / columnWidth(ownRow));
    const id = places.length;
    places.push({ lat, lon, uses: 0, lastUsedBy: -1, recent: false });
    const cell = cells.get(key);
    if (cell) cell.push(id);
    else cells.set(key, [id]);
    nearby.push(id);
    return id;
  };
}

/**
 * Leaves out a stretch that only cuts a corner: its ends are also joined
 * through a place between them. GPS noise makes many, and each would be a fork
 * that breaks a street into pieces.
 */
function withoutShortcuts(
  links: ReadonlyMap<number, ReadonlySet<number>>,
  places: readonly Place[]
): [number, number][] {
  // The short way round the date line, scaled at the middle latitude, so the
  // answer is the same whichever end is asked first.
  const length = (a: Place, b: Place) => {
    const across = Math.abs(a.lon - b.lon);
    const dLon = across > 180 ? 360 - across : across;
    return Math.hypot(
      a.lat - b.lat,
      dLon * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180)
    );
  };
  const kept: [number, number][] = [];
  for (const [a, ends] of links) {
    for (const b of ends) {
      if (b < a) continue;
      const direct = length(places[a]!, places[b]!);
      let isShortcut = false;
      for (const middle of ends) {
        if (
          middle !== b &&
          links.get(middle)!.has(b) &&
          length(places[a]!, places[middle]!) < direct &&
          length(places[middle]!, places[b]!) < direct
        ) {
          isShortcut = true;
          break;
        }
      }
      if (!isShortcut) kept.push([a, b]);
    }
  }
  return kept;
}

/** Joins stretches end to end into as few lines as a simple walk finds. */
function joinStretches(stretches: readonly [number, number][]): number[][] {
  const next = new Map<number, Set<number>>();
  const link = (from: number, to: number) => {
    const links = next.get(from);
    if (links) links.add(to);
    else next.set(from, new Set([to]));
  };
  for (const [a, b] of stretches) {
    link(a, b);
    link(b, a);
  }
  const lines: number[][] = [];
  const walkFrom = (start: number) => {
    const line = [start];
    let at = start;
    for (;;) {
      const [to] = next.get(at)!;
      if (to === undefined) break;
      next.get(at)!.delete(to);
      next.get(to)!.delete(at);
      line.push(to);
      at = to;
    }
    if (line.length > 1) lines.push(line);
  };
  // Dead ends and forks first, so a street is not started in its middle.
  for (const [place, links] of next) if (links.size % 2 === 1) walkFrom(place);
  for (const [place, links] of next) while (links.size > 0) walkFrom(place);
  return lines;
}

interface ActivityMapStreetBuilder {
  add(activity: {
    route: readonly (readonly MapPoint[])[];
    recent?: boolean;
  }): void;
  /** The streets of everything added so far. */
  streets(): ActivityMapStreet[];
}

/**
 * Every street the added activities used, each drawn once: least used first,
 * and recent ones last, so the strongest lines end up on top. A place is
 * counted once per activity, however often it was passed. Activities are added
 * one at a time so a phone can spread a long history over several frames.
 */
export function activityMapStreetBuilder(): ActivityMapStreetBuilder {
  const places: Place[] = [];
  const findPlace = placeFinder(places);
  const links = new Map<number, Set<number>>();
  const link = (from: number, to: number) => {
    const ends = links.get(from);
    if (ends) ends.add(to);
    else links.set(from, new Set([to]));
  };

  let activity = 0;

  const add: ActivityMapStreetBuilder['add'] = ({ route, recent = false }) => {
    activity += 1;
    for (const line of route) {
      if (line.length < 2) continue;
      let previous = -1;
      const visit = (lat: number, lon: number) => {
        const id = findPlace(lat, lon);
        if (id === previous) return;
        const place = places[id]!;
        if (place.lastUsedBy !== activity) {
          place.lastUsedBy = activity;
          place.uses += 1;
          place.recent ||= recent;
        }
        if (previous >= 0) {
          link(previous, id);
          link(id, previous);
        }
        previous = id;
      };
      visit(line[0]!.lat, line[0]!.lon);
      for (let i = 1; i < line.length; i++) {
        const from = line[i - 1]!;
        const to = line[i]!;
        const steps = Math.max(
          1,
          Math.ceil(haversineMeters(from, to) / STEP_METERS)
        );
        // Across the date line the short way round is the one sampled.
        const lonSpan = ((((to.lon - from.lon + 180) % 360) + 360) % 360) - 180;
        for (let step = 1; step <= steps; step++) {
          const share = step / steps;
          visit(
            from.lat + (to.lat - from.lat) * share,
            ((((from.lon + lonSpan * share + 180) % 360) + 360) % 360) - 180
          );
        }
      }
    }
  };

  const streets = (): ActivityMapStreet[] => {
    // One group per look: a line can only have one colour.
    const looks = new Map<number, [number, number][]>();
    for (const [from, to] of withoutShortcuts(links, places)) {
      const a = places[from]!;
      const b = places[to]!;
      const level = levelOf(Math.min(a.uses, b.uses), activity);
      const look =
        level + (a.recent && b.recent ? ACTIVITY_MAP_STREET_LEVELS : 0);
      const group = looks.get(look);
      if (group) group.push([from, to]);
      else looks.set(look, [[from, to]]);
    }
    return [...looks]
      .sort(([a], [b]) => a - b)
      .flatMap(([look, group]) =>
        joinStretches(group).map((line) => ({
          points: line.map((id) => ({
            lat: places[id]!.lat,
            lon: places[id]!.lon,
          })),
          level: look % ACTIVITY_MAP_STREET_LEVELS,
          recent: look >= ACTIVITY_MAP_STREET_LEVELS,
        }))
      );
  };

  return { add, streets };
}
