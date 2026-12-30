import {
  coveredByLinkedSyncSql,
  linkedCopySql,
} from '../../utils/exerciseLoadSql.js';
/**
 * Builds the frozen snapshot a post shows. The client names a diary entry and
 * what to reveal; every number comes from the database, read as the author and
 * only from the author's own rows.
 */
import {
  socialAttachmentSnapshotSchema,
  trimRouteEnds,
  type SharedRoutePoint,
  type SocialAttachmentInput,
  type SocialAttachmentSnapshot,
  type SocialNutrition,
  achievementLevelForXp,
  resolveExerciseModality,
  setVolumeKg,
} from '@workspace/shared';
import type { DatabaseClient } from '../../db/clientScope.js';
import type { PictureOwner } from './photoService.js';
import { notFound } from './socialError.js';
import achievementRepository from '../../models/achievementRepository.js';
import { badgeName } from '../achievementText.js';

export interface BuiltAttachment {
  snapshot: SocialAttachmentSnapshot;
  /** The diary's picture list, when the author chose to show it. */
  images: unknown;
  /** Where that entry keeps pictures of its own. */
  owner?: PictureOwner;
}

type Of<K extends SocialAttachmentInput['kind']> = Extract<
  SocialAttachmentInput,
  { kind: K }
>;

const number = (value: unknown): number => Number(value ?? 0) || 0;
const optionalNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);
const round = (value: number, digits = 1): number =>
  Math.round(value * 10 ** digits) / 10 ** digits;

const roundNutrition = (row: Record<string, unknown>): SocialNutrition => ({
  calories: Math.round(number(row.calories)),
  protein: round(number(row.protein)),
  carbs: round(number(row.carbs)),
  fat: round(number(row.fat)),
});

const SCALED_NUTRITION = ['calories', 'protein', 'carbs', 'fat']
  .map(
    (n) => `SUM(COALESCE(${n}, 0) * quantity / NULLIF(serving_size, 0)) AS ${n}`
  )
  .join(', ');

async function food(
  db: DatabaseClient,
  userId: string,
  request: Of<'food'>
): Promise<BuiltAttachment> {
  const { rows } = await db.query(
    `SELECT food_name, brand_name, quantity, unit, images,
            TO_CHAR(entry_date, 'YYYY-MM-DD') AS date,
            calories * quantity / NULLIF(serving_size, 0) AS calories,
            protein * quantity / NULLIF(serving_size, 0) AS protein,
            carbs * quantity / NULLIF(serving_size, 0) AS carbs,
            fat * quantity / NULLIF(serving_size, 0) AS fat
       FROM public.food_entries WHERE id = $1 AND user_id = $2`,
    [request.food_entry_id, userId]
  );
  const row = rows[0];
  if (!row) throw notFound('Food entry');
  return {
    snapshot: {
      version: 1,
      kind: 'food',
      date: row.date,
      name: row.food_name ?? '',
      brand: row.brand_name ?? null,
      quantity: number(row.quantity),
      unit: row.unit ?? null,
      ...(request.show_nutrition ? { nutrition: roundNutrition(row) } : {}),
    },
    images: request.show_photo ? row.images : null,
    owner: { folder: 'food_entries', id: request.food_entry_id },
  };
}

async function meal(
  db: DatabaseClient,
  userId: string,
  request: Of<'meal'>
): Promise<BuiltAttachment> {
  const found = await db.query(
    `SELECT name, images, TO_CHAR(entry_date, 'YYYY-MM-DD') AS date
       FROM public.food_entry_meals WHERE id = $1 AND user_id = $2`,
    [request.food_entry_meal_id, userId]
  );
  const row = found.rows[0];
  if (!row) throw notFound('Meal');
  const values = [request.food_entry_meal_id, userId];
  const totals = await db.query(
    `SELECT ${SCALED_NUTRITION} FROM public.food_entries
      WHERE food_entry_meal_id = $1 AND user_id = $2`,
    values
  );
  const items = await db.query(
    `SELECT food_name, quantity, unit FROM public.food_entries
      WHERE food_entry_meal_id = $1 AND user_id = $2
      ORDER BY created_at, id LIMIT 50`,
    values
  );
  return {
    snapshot: {
      version: 1,
      kind: 'meal',
      date: row.date,
      name: row.name,
      ...(request.show_nutrition
        ? { nutrition: roundNutrition(totals.rows[0] ?? {}) }
        : {}),
      ...(request.show_items
        ? {
            items: items.rows.map((item) => ({
              name: String(item.food_name ?? ''),
              quantity: number(item.quantity),
              unit: (item.unit as string | null) ?? null,
            })),
          }
        : {}),
    },
    images: request.show_photo ? row.images : null,
    owner: { folder: 'food_entry_meals', id: request.food_entry_meal_id },
  };
}

interface EntryRow {
  id: string;
  exercise_name: string | null;
  date: string;
  duration_minutes: string | null;
  distance: string | null;
  calories: string | null;
  avg_heart_rate: string | null;
  notes: string | null;
  modality: string | null;
  category: string | null;
  load_convention: string | null;
}

interface SetRow {
  exercise_entry_id: string;
  set_type: string | null;
  reps: number | null;
  weight: string | null;
  is_pr: boolean;
  side: 'left' | 'right' | null;
}

async function workoutRoute(
  db: DatabaseClient,
  userId: string,
  entryIds: string[]
): Promise<SharedRoutePoint[]> {
  const { rows } = await db.query<{
    points: { lat?: number; lon?: number }[];
  }>(
    `SELECT g.points FROM public.exercise_entry_gps_points g
       JOIN public.exercise_entries e ON e.id = g.exercise_entry_id
      WHERE g.exercise_entry_id = ANY($1::uuid[]) AND e.user_id = $2
      ORDER BY e.sort_order, e.created_at`,
    [entryIds, userId]
  );
  // One route per post: the first track that has coordinates (an indoor track
  // holds sensor points only).
  const track = rows
    .map((row) =>
      row.points.filter(
        (p): p is SharedRoutePoint =>
          typeof p.lat === 'number' && typeof p.lon === 'number'
      )
    )
    .find((points) => points.length > 1);
  return trimRouteEnds(track ?? []);
}

async function workout(
  db: DatabaseClient,
  userId: string,
  request: Of<'workout'>
): Promise<BuiltAttachment> {
  let session: { name: string; date: string; notes: string | null } | undefined;
  let entryFilter: string;
  let entryId: string;

  if (request.exercise_preset_entry_id) {
    const found = await db.query<{
      name: string;
      date: string;
      notes: string | null;
    }>(
      `SELECT name, TO_CHAR(entry_date, 'YYYY-MM-DD') AS date, notes
         FROM public.exercise_preset_entries WHERE id = $1 AND user_id = $2`,
      [request.exercise_preset_entry_id, userId]
    );
    session = found.rows[0];
    if (!session) throw notFound('Workout');
    entryFilter = 'exercise_preset_entry_id = $1';
    entryId = request.exercise_preset_entry_id;
  } else if (request.exercise_entry_id) {
    entryFilter = 'id = $1';
    entryId = request.exercise_entry_id;
  } else {
    throw notFound('Workout');
  }

  const { rows: entries } = await db.query<EntryRow>(
    `SELECT id, exercise_name, TO_CHAR(entry_date, 'YYYY-MM-DD') AS date,
            duration_minutes, distance,
            COALESCE(calories_applied, calories_burned) AS calories,
            avg_heart_rate, notes, modality, category, load_convention
       FROM public.exercise_entries
      WHERE ${entryFilter} AND user_id = $2
      ORDER BY sort_order, created_at`,
    [entryId, userId]
  );
  const first = entries[0];
  if (!first) throw notFound('Workout');
  const ids = entries.map((e) => e.id);
  const { rows: sets } = await db.query<SetRow>(
    `SELECT s.exercise_entry_id, s.set_type, s.reps, s.weight, s.is_pr, s.side
       FROM public.exercise_entry_sets s
      WHERE s.exercise_entry_id = ANY($1::uuid[])
      ORDER BY s.exercise_entry_id, s.set_number`,
    [ids]
  );

  const working = sets.filter((s) => !/warm/i.test(s.set_type ?? ''));
  const entryById = new Map(entries.map((e) => [e.id, e]));
  // No body weight is read: a bodyweight set counts what was added to it, so
  // the volume never gives away what the person weighs.
  const volume = working.reduce((sum, s) => {
    const entry = entryById.get(s.exercise_entry_id);
    return (
      sum +
      setVolumeKg(
        { weight: number(s.weight), reps: number(s.reps), side: s.side },
        resolveExerciseModality(entry?.modality, entry?.category),
        null,
        entry?.load_convention
      )
    );
  }, 0);
  const sum = (pick: (e: EntryRow) => unknown) =>
    entries.reduce((total, e) => total + number(pick(e)), 0);
  const distance = sum((e) => e.distance);
  const withHeartRate = entries.filter((e) => number(e.avg_heart_rate) > 0);
  const heartMinutes = withHeartRate.reduce(
    (total, e) => total + (number(e.duration_minutes) || 1),
    0
  );
  const route = request.show_route ? await workoutRoute(db, userId, ids) : [];

  return {
    snapshot: {
      version: 1,
      kind: 'workout',
      date: session?.date ?? first.date,
      name: session?.name ?? first.exercise_name ?? '',
      duration_minutes: Math.round(sum((e) => e.duration_minutes)),
      distance_km: distance > 0 ? round(distance, 2) : null,
      volume_kg: volume > 0 ? Math.round(volume) : null,
      record_count: working.filter((s) => s.is_pr).length,
      ...(request.show_calories
        ? { calories: Math.round(sum((e) => e.calories)) }
        : {}),
      ...(request.show_heart_rate
        ? {
            avg_heart_rate: withHeartRate.length
              ? Math.round(
                  withHeartRate.reduce(
                    (total, e) =>
                      total +
                      number(e.avg_heart_rate) *
                        (number(e.duration_minutes) || 1),
                    0
                  ) / heartMinutes
                )
              : null,
          }
        : {}),
      ...(request.show_notes
        ? { notes: session?.notes ?? first.notes ?? null }
        : {}),
      ...(request.show_sets
        ? {
            exercises: entries.slice(0, 30).map((entry) => {
              const own = working.filter(
                (s) => s.exercise_entry_id === entry.id
              );
              const top = [...own].sort(
                (a, b) =>
                  number(b.weight) - number(a.weight) ||
                  number(b.reps) - number(a.reps)
              )[0];
              return {
                name: entry.exercise_name ?? '',
                set_count: own.length,
                top_weight_kg: optionalNumber(top?.weight),
                top_reps: top?.reps ?? null,
                is_record: own.some((s) => s.is_pr),
              };
            }),
          }
        : {}),
      ...(route.length ? { route } : {}),
    },
    images: null,
  };
}

async function day(
  db: DatabaseClient,
  userId: string,
  request: Of<'day'>
): Promise<BuiltAttachment> {
  const values = [userId, request.date];
  const snapshot: Extract<SocialAttachmentSnapshot, { kind: 'day' }> = {
    version: 1,
    kind: 'day',
    date: request.date,
  };
  if (request.show_calories || request.show_macros) {
    const { rows } = await db.query(
      `SELECT ${SCALED_NUTRITION} FROM public.food_entries
        WHERE user_id = $1 AND entry_date = $2`,
      values
    );
    const totals = roundNutrition(rows[0] ?? {});
    snapshot.nutrition = {
      ...(request.show_calories ? { calories: totals.calories } : {}),
      ...(request.show_macros
        ? { protein: totals.protein, carbs: totals.carbs, fat: totals.fat }
        : {}),
    };
  }
  if (request.show_exercise) {
    const { rows } = await db.query(
      `SELECT COALESCE(SUM(duration_minutes) FILTER (
                WHERE NOT ${coveredByLinkedSyncSql('exercise_entries', 'duration_minutes')}
              ), 0) AS minutes,
              COUNT(*) FILTER (
                WHERE NOT ${linkedCopySql('exercise_entries')}
              )::int AS count
         FROM public.exercise_entries
        WHERE user_id = $1 AND entry_date = $2
          AND exercise_name IS DISTINCT FROM 'Active Calories'`,
      values
    );
    snapshot.exercise_minutes = Math.round(number(rows[0]?.minutes));
    snapshot.exercise_count = number(rows[0]?.count);
  }
  if (request.show_body_weight) {
    const { rows } = await db.query(
      `SELECT weight FROM public.check_in_measurements
        WHERE user_id = $1 AND entry_date = $2 AND weight IS NOT NULL
        ORDER BY updated_at DESC LIMIT 1`,
      values
    );
    snapshot.body_weight_kg = optionalNumber(rows[0]?.weight);
  }
  return { snapshot, images: null };
}

/** An award comes from what the server has given the author, never the client. */
async function award(
  db: DatabaseClient,
  userId: string,
  request: Of<'award'>
): Promise<BuiltAttachment> {
  // Read on the post's connection: taking a second one here can starve the pool.
  const server = await db.query(
    'SELECT enable_achievements FROM public.global_settings WHERE id = 1'
  );
  if (server.rows[0]?.enable_achievements !== true) throw notFound('Award');
  const profile = await db.query(
    `SELECT total_xp, TO_CHAR(updated_at, 'YYYY-MM-DD') AS date
       FROM public.xp_profile WHERE user_id = $1`,
    [userId]
  );
  const { level } = achievementLevelForXp(number(profile.rows[0]?.total_xp));
  if (request.badge === undefined) {
    if (!profile.rows[0]) throw notFound('Award');
    return {
      snapshot: {
        version: 1,
        kind: 'award',
        date: profile.rows[0].date,
        name: `Level ${level}`,
        badge: null,
        tier: 1,
        year: null,
        event: null,
        level,
      },
      images: null,
    };
  }
  const [badge] = await achievementRepository.getBadges(db, userId, {
    badge: request.badge,
    tier: request.tier,
  });
  if (!badge) throw notFound('Award');
  return {
    snapshot: {
      version: 1,
      kind: 'award',
      date: badge.earned_on,
      name: badgeName(badge),
      badge: badge.badge,
      tier: badge.tier,
      year: badge.year,
      event: badge.event,
      level,
    },
    images: null,
  };
}

export async function buildAttachment(
  db: DatabaseClient,
  userId: string,
  request: SocialAttachmentInput
): Promise<BuiltAttachment> {
  const built =
    request.kind === 'food'
      ? await food(db, userId, request)
      : request.kind === 'meal'
        ? await meal(db, userId, request)
        : request.kind === 'workout'
          ? await workout(db, userId, request)
          : request.kind === 'award'
            ? await award(db, userId, request)
            : await day(db, userId, request);
  return {
    ...built,
    snapshot: socialAttachmentSnapshotSchema.parse(built.snapshot),
  };
}

/** The words a person typed that a diary card shows. */
export function snapshotText(snapshot: SocialAttachmentSnapshot): string[] {
  switch (snapshot.kind) {
    case 'food':
      return [snapshot.name, snapshot.brand ?? '', snapshot.unit ?? ''];
    case 'meal':
      return [
        snapshot.name,
        ...(snapshot.items ?? []).flatMap((i) => [i.name, i.unit ?? '']),
      ];
    case 'workout':
      return [
        snapshot.name,
        ...(snapshot.exercises ?? []).map((e) => e.name),
        snapshot.notes ?? '',
      ];
    case 'day':
    case 'award':
      return [];
  }
}
