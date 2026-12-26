/**
 * Which side of a linked workout supplies each group of details (#3262). A
 * link keeps both rows as they are; `link_supplies` on each row lists the
 * groups its side provides to the one workout shown. Calories are not a group:
 * the link's resolution decides them.
 */

import {
  calorieLinkSideOf,
  isCalorieLinkWorkoutSource,
  isSyncedLinkableSource,
} from './exerciseCalorieLink.ts';
import { setsDurationMinutes } from './calorieCalculations.ts';
import type {
  ExerciseEntryResponse,
  ExerciseSessionResponse,
} from '../schemas/api/ExerciseEntries.api.zod.ts';

export const LINK_SUPPLY_GROUPS = ['exercises', 'route', 'heart_rate'] as const;

export type LinkSupplyGroup = (typeof LINK_SUPPLY_GROUPS)[number];

/** The logged side of the link, or the synced one. */
export type LinkSide = 'logged' | 'synced';

export type LinkSupplyChoice = Record<LinkSupplyGroup, LinkSide>;

/** What one side of a link has, summed over its entries. */
export interface LinkSideDetails {
  exercise_count: number;
  /** Sets with reps, weight or a duration. */
  set_count: number;
  duration_minutes: number;
  distance: number | null;
  steps: number | null;
  avg_heart_rate: number | null;
  has_route: boolean;
}

export function linkSideHas(
  side: LinkSideDetails
): Record<LinkSupplyGroup, boolean> {
  return {
    exercises: side.set_count > 0,
    route: side.has_route || (side.distance ?? 0) > 0 || (side.steps ?? 0) > 0,
    heart_rate: (side.avg_heart_rate ?? 0) > 0,
  };
}

/** Which route, distance and time values a side has, for comparing sides. */
function routeValues(side: LinkSideDetails): boolean[] {
  return [
    side.has_route,
    (side.distance ?? 0) > 0,
    (side.steps ?? 0) > 0,
    side.duration_minutes > 0,
  ];
}

/**
 * Exercises come from the logged side if it has sets. Route, distance and time
 * come from the synced side if it has every such value the logged side has,
 * else from the more complete side. Heart rate comes from the synced side if
 * it has any.
 */
export function defaultLinkSupplies(
  logged: LinkSideDetails,
  synced: LinkSideDetails
): LinkSupplyChoice {
  const loggedRoute = routeValues(logged);
  const syncedRoute = routeValues(synced);
  const count = (values: boolean[]) => values.filter(Boolean).length;
  const syncedCoversRoute =
    loggedRoute.every((has, index) => !has || syncedRoute[index]) ||
    count(syncedRoute) >= count(loggedRoute);
  const loggedHas = linkSideHas(logged);
  const syncedHas = linkSideHas(synced);
  return {
    exercises:
      !loggedHas.exercises && syncedHas.exercises ? 'synced' : 'logged',
    route: syncedCoversRoute ? 'synced' : 'logged',
    heart_rate:
      !syncedHas.heart_rate && loggedHas.heart_rate ? 'logged' : 'synced',
  };
}

/**
 * The defaults as the link screen shows them, seen from the workout it was
 * opened from. `otherIsLogged`: a hand-logged workout picked from a synced one.
 */
export function defaultLinkSuppliesSeenFrom(
  mine: LinkSideDetails,
  other: LinkSideDetails,
  otherIsLogged: boolean
): Record<LinkSupplyGroup, 'this' | 'other'> {
  const choice = otherIsLogged
    ? defaultLinkSupplies(other, mine)
    : defaultLinkSupplies(mine, other);
  const mySide: LinkSide = otherIsLogged ? 'synced' : 'logged';
  return {
    exercises: choice.exercises === mySide ? 'this' : 'other',
    route: choice.route === mySide ? 'this' : 'other',
    heart_rate: choice.heart_rate === mySide ? 'this' : 'other',
  };
}

/** The `link_supplies` value the rows of one side store. */
export function linkSuppliesOfSide(
  choice: LinkSupplyChoice,
  side: LinkSide
): LinkSupplyGroup[] {
  return LINK_SUPPLY_GROUPS.filter((group) => choice[group] === side);
}

/** Start, time, distance and the measurements that go with a route. */
const ROUTE_FIELDS = [
  'entry_time',
  'moving_time_seconds',
  'elapsed_time_seconds',
  'work_time_seconds',
  'avg_speed_mps',
  'max_speed_mps',
  'avg_moving_speed_mps',
  'avg_cadence',
  'max_cadence',
  'stride_length_cm',
  'avg_power_watts',
  'max_power_watts',
  'normalized_power_watts',
  'tss_score',
  'intensity_factor',
  'ground_contact_time_ms',
  'vertical_oscillation_mm',
  'elevation_gain_meters',
  'elevation_loss_meters',
  'min_elevation_meters',
  'max_elevation_meters',
  'floors_climbed',
  'stroke_count',
  'weather_temp_celsius',
  'weather_condition',
  'weather_wind_speed_mps',
  'weather_humidity_percentage',
  'avg_temperature_celsius',
  'max_temperature_celsius',
] as const;

const HEART_RATE_FIELDS = [
  'heart_rate_recovery_1min',
  'avg_respiration_brpm',
  'max_respiration_brpm',
  'aerobic_training_effect',
  'anaerobic_training_effect',
  'training_load',
  'vo2_max_estimate',
  'hr_source',
] as const;

/** Personal details, not a choice: the other side fills what is missing. */
const PERSONAL_FIELDS = [
  'notes',
  'workout_effort',
  'gear_name',
  'gear_external_id',
  'shoe_id',
  'bike_id',
] as const;

export interface LinkedWorkoutStats {
  duration_minutes: number;
  distance: number | null;
  steps: number | null;
  avg_heart_rate: number | null;
  max_heart_rate: number | null;
  /** What measured the heart rate shown, when the app recorded it. */
  hr_sources: string[];
}

export interface LinkedWorkout {
  linkId: string;
  /** The two workouts as stored: the logged one first. */
  sources: [ExerciseSessionResponse, ExerciseSessionResponse];
  /** Which of `sources` supplies each group. */
  suppliedBy: Record<LinkSupplyGroup, ExerciseSessionResponse>;
  /** Route, time and heart rate from the sides that supply them. */
  stats: LinkedWorkoutStats;
  /** What the link counts in total. */
  countedCalories: number;
}

export interface DiaryWorkout {
  /** What to draw: the stored session, or the two copies merged. */
  session: ExerciseSessionResponse;
  linked: LinkedWorkout | null;
}

/** A workout logged or imported here, not one a device or app synced. */
export function isLoggedWorkoutSource(
  source: string | null | undefined
): boolean {
  return isCalorieLinkWorkoutSource(source) || !isSyncedLinkableSource(source);
}

/**
 * Whether the link screen can be opened from this entry. A synced copy linked
 * from a logged workout is changed from that side.
 */
export function canOpenWorkoutLink(entry: {
  source?: string | null;
  exercise_name?: string | null;
  exercise_snapshot?: { name?: string | null } | null;
  calorie_link_resolution?: string | null;
  calorie_link_role?: string | null;
}): boolean {
  const name = entry.exercise_snapshot?.name ?? entry.exercise_name;
  if (name === 'Active Calories') return false;
  if (isLoggedWorkoutSource(entry.source)) return true;
  return !entry.calorie_link_resolution || !!entry.calorie_link_role;
}

export function sessionEntries(
  session: ExerciseSessionResponse
): ExerciseEntryResponse[] {
  return session.type === 'preset' ? session.exercises : [session];
}

function linkIdOf(session: ExerciseSessionResponse): string | null {
  return (
    sessionEntries(session).find((entry) => entry.calorie_link_id)
      ?.calorie_link_id ?? null
  );
}

function isLoggedSession(session: ExerciseSessionResponse): boolean {
  const entry = sessionEntries(session).find((row) => row.calorie_link_id);
  return !!entry && calorieLinkSideOf(entry) === 'manual';
}

function suppliedGroups(session: ExerciseSessionResponse): readonly string[] {
  const stored = sessionEntries(session).find(
    (entry) => entry.link_supplies
  )?.link_supplies;
  if (stored) return stored;
  return isLoggedSession(session) ? ['exercises'] : ['route', 'heart_rate'];
}

/**
 * Time, distance and heart rate from the sides that supply them. A value the
 * supplier does not have comes from the other side, so linking never hides one.
 */
function statsOf(
  route: ExerciseSessionResponse,
  heartRate: ExerciseSessionResponse,
  other: (side: ExerciseSessionResponse) => ExerciseSessionResponse
): LinkedWorkoutStats {
  const total = (
    session: ExerciseSessionResponse,
    value: (entry: ExerciseEntryResponse) => number | null | undefined
  ) => {
    const known = sessionEntries(session)
      .map(value)
      .filter((item): item is number => typeof item === 'number' && item > 0);
    return known.length ? known.reduce((sum, item) => sum + item, 0) : null;
  };
  const either = (
    value: (entry: ExerciseEntryResponse) => number | null | undefined
  ) => total(route, value) ?? total(other(route), value);
  const known = (values: (number | null | undefined)[]) =>
    values.filter((value): value is number => (value ?? 0) > 0);
  const averagesOf = (session: ExerciseSessionResponse) =>
    known(sessionEntries(session).map((entry) => entry.avg_heart_rate));
  const measured = averagesOf(heartRate).length ? heartRate : other(heartRate);
  const averages = averagesOf(measured);
  // The maximum falls back on its own: a copy can have it without an average.
  const maximaOf = (session: ExerciseSessionResponse) =>
    known(sessionEntries(session).map((entry) => entry.max_heart_rate));
  const ownMaxima = maximaOf(heartRate);
  const maxima = ownMaxima.length ? ownMaxima : maximaOf(other(heartRate));
  return {
    // A logged entry without a recorded duration has the time of its sets.
    duration_minutes:
      either((entry) =>
        Number(entry.duration_minutes) > 0
          ? Number(entry.duration_minutes)
          : setsDurationMinutes(entry.sets)
      ) ?? 0,
    distance: either((entry) => entry.distance),
    steps: either((entry) => entry.steps),
    avg_heart_rate: averages.length
      ? Math.round(averages.reduce((a, b) => a + b, 0) / averages.length)
      : null,
    max_heart_rate: maxima.length ? Math.max(...maxima) : null,
    hr_sources: [
      ...new Set(
        sessionEntries(measured).flatMap((entry) =>
          entry.avg_heart_rate && entry.hr_source ? [entry.hr_source] : []
        )
      ),
    ],
  };
}

/** The first value any entry of a session has for a field. */
function firstValue<K extends keyof ExerciseEntryResponse>(
  session: ExerciseSessionResponse,
  field: K
): ExerciseEntryResponse[K] | undefined {
  return sessionEntries(session).find(
    (entry) => entry[field] !== null && entry[field] !== undefined
  )?.[field];
}

function mergePair(
  logged: ExerciseSessionResponse,
  synced: ExerciseSessionResponse,
  linkId: string
): DiaryWorkout {
  const loggedGroups = suppliedGroups(logged);
  const supplier = (group: LinkSupplyGroup) =>
    loggedGroups.includes(group) ? logged : synced;
  const suppliedBy: LinkedWorkout['suppliedBy'] = {
    exercises: supplier('exercises'),
    route: supplier('route'),
    heart_rate: supplier('heart_rate'),
  };
  const stats = statsOf(suppliedBy.route, suppliedBy.heart_rate, (side) =>
    side === logged ? synced : logged
  );
  const countedCalories = [logged, synced]
    .flatMap(sessionEntries)
    // A row the duplicate-calorie rule left out (#2613) adds nothing.
    .filter((entry) => entry.calorie_counted !== false)
    .reduce(
      (total, entry) =>
        total + Number(entry.calories_applied ?? entry.calories_burned ?? 0),
      0
    );

  // The exercises' side is the workout shown: its name, sets and actions.
  const shell = suppliedBy.exercises;
  const other = shell === logged ? synced : logged;
  let session: ExerciseSessionResponse;
  if (shell.type === 'individual') {
    const merged: Record<string, unknown> = { ...shell };
    const take = (
      from: ExerciseSessionResponse,
      fields: readonly (keyof ExerciseEntryResponse)[]
    ) => {
      if (from === shell) return;
      for (const field of fields) {
        const value = firstValue(from, field);
        if (value !== undefined) merged[field] = value;
      }
    };
    take(suppliedBy.route, ROUTE_FIELDS);
    take(suppliedBy.heart_rate, HEART_RATE_FIELDS);
    // What only one copy has is kept, whichever side the group comes from.
    for (const field of [
      ...PERSONAL_FIELDS,
      ...ROUTE_FIELDS,
      ...HEART_RATE_FIELDS,
    ]) {
      if (merged[field] === null || merged[field] === undefined) {
        merged[field] = firstValue(other, field) ?? merged[field];
      }
    }
    const { hr_sources: hrSources, ...measurements } = stats;
    merged['hr_source'] = hrSources[0] ?? null;
    Object.assign(merged, measurements, {
      calories_applied: countedCalories,
      calorie_counted: true,
    });
    session = merged as ExerciseSessionResponse;
  } else {
    session = {
      ...shell,
      notes: shell.notes ?? (other.type === 'preset' ? other.notes : null),
      total_duration_minutes: stats.duration_minutes,
      exercises: shell.exercises.map((exercise, index) => ({
        ...exercise,
        calories_applied: index === 0 ? countedCalories : 0,
        calorie_counted: true,
      })),
    };
  }
  return {
    session,
    linked: {
      linkId,
      sources: [logged, synced],
      suppliedBy,
      stats,
      countedCalories,
    },
  };
}

/**
 * The day's workouts as a person sees them: the two copies of a linked workout
 * become one, in the place of the first. Stored rows are not changed, and a
 * link whose other copy is not in the list (another page or day) stays as it
 * is. Draw from this; keep totals on the sessions as stored.
 */
export function mergeLinkedSessions(
  sessions: readonly ExerciseSessionResponse[]
): DiaryWorkout[] {
  const pairs = new Map<string, ExerciseSessionResponse[]>();
  const keyOf = (session: ExerciseSessionResponse) => {
    const linkId = linkIdOf(session);
    return linkId ? `${linkId}|${session.entry_date}` : null;
  };
  for (const session of sessions) {
    const key = keyOf(session);
    if (key) pairs.set(key, [...(pairs.get(key) ?? []), session]);
  }
  const done = new Set<string>();
  const result: DiaryWorkout[] = [];
  for (const session of sessions) {
    const key = keyOf(session);
    const pair = key ? pairs.get(key) : undefined;
    const logged = pair?.find(isLoggedSession);
    const synced = pair?.find((other) => other !== logged);
    if (!key || pair?.length !== 2 || !logged || !synced) {
      result.push({ session, linked: null });
    } else if (!done.has(key)) {
      done.add(key);
      result.push(mergePair(logged, synced, linkIdOf(session)!));
    }
  }
  return result;
}

/** A day's steps from its workouts, counting a linked pair once. */
export function countedActivitySteps(
  sessions: readonly ExerciseSessionResponse[]
): number {
  return mergeLinkedSessions(sessions).reduce(
    (total, { session, linked }) =>
      total +
      (linked
        ? (linked.stats.steps ?? 0)
        : sessionEntries(session).reduce(
            (sum, entry) => sum + (Number(entry.steps) || 0),
            0
          )),
    0
  );
}

/**
 * The calories a new link counts. The watch's, unless it recorded none and
 * the other copy has an estimate, which would otherwise count as 0.
 */
export function defaultLinkResolution(
  anchorSynced: boolean,
  anchorCalories: number,
  otherCalories: number
): 'sparkyfitness' | 'synced' {
  if (anchorSynced) return anchorCalories > 0 ? 'sparkyfitness' : 'synced';
  return otherCalories > 0 || anchorCalories <= 0 ? 'synced' : 'sparkyfitness';
}

/** What one copy of a linked workout puts into the workout shown. */
export type LinkedCopyPart =
  'sets' | 'exercises' | 'time' | 'distance' | 'heart_rate' | 'calories';

export interface LinkedCopy {
  source: ExerciseSessionResponse;
  name: string;
  gives: LinkedCopyPart[];
  /** What the copy recorded, as stored. */
  recorded: {
    sets: number;
    exercises: number;
    duration_minutes: number;
    distance: number | null;
    calories: number;
    avg_heart_rate: number | null;
  };
}

/** The two copies of a linked workout, each with what it provides. */
export function linkedCopies(linked: LinkedWorkout): LinkedCopy[] {
  const { sources, suppliedBy, stats } = linked;
  return sources.map((source) => {
    const entries = sessionEntries(source);
    const own = statsOf(source, source, (side) => side);
    const sets = entries.reduce(
      (total, entry) => total + (entry.sets?.length ?? 0),
      0
    );
    const gives: LinkedCopyPart[] = [];
    if (suppliedBy.exercises === source) {
      if (sets > 0) gives.push('sets');
      gives.push('exercises');
    }
    if (suppliedBy.route === source) {
      if (own.duration_minutes > 0) gives.push('time');
      if (own.distance) gives.push('distance');
    }
    if (suppliedBy.heart_rate === source && stats.avg_heart_rate) {
      gives.push('heart_rate');
    }
    if (
      entries.some(
        (entry) =>
          entry.calorie_counted !== false &&
          Number(entry.calories_applied ?? entry.calories_burned ?? 0) > 0
      )
    ) {
      gives.push('calories');
    }
    return {
      source,
      name:
        source.name ??
        (source.type === 'individual'
          ? source.exercise_snapshot?.name
          : null) ??
        '',
      gives,
      recorded: {
        sets,
        exercises: entries.length,
        duration_minutes: own.duration_minutes,
        distance: own.distance,
        calories: entries.reduce(
          (total, entry) => total + Number(entry.calories_burned ?? 0),
          0
        ),
        avg_heart_rate: own.avg_heart_rate,
      },
    };
  });
}
