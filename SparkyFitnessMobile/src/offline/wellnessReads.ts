/**
 * What the medication, mood, measurement and symptom screens read (#4263):
 * the server's answer, or the phone's copy when it cannot be reached, with the
 * logs still waiting to upload laid over it. Upload checks and reminders must
 * not use these; they need the server's rows alone.
 */
import {
  fetchCustomCategories,
  fetchCustomMeasurementsByDate,
  fetchLatestCheckInMeasurementsOnOrBefore,
  fetchLatestManualCustomEntriesOnOrBefore,
  fetchMeasurements,
} from '../services/api/measurementsApi';
import type {
  CustomCategory,
  CustomMeasurementEntry,
  LatestManualCustomEntry,
} from '../types/customMeasurements';
import type { CheckInMeasurement } from '../types/measurements';
import {
  fetchCustomMoods,
  fetchMoodCheckinsForDate,
  fetchMoodEntries,
  type CustomMood,
  type MoodEntry,
} from '../services/api/moodApi';
import { getTodayDate, normalizeDate } from '../utils/dateUtils';
import type { OfflineDb, OutboxRow } from './types';
import { getCacheRow, listCacheRows, putCacheRows } from './cacheStore';
import { CACHE_COLLECTIONS } from './collections';
import { withOfflineFallback } from './withOfflineFallback';
import { overlayEntries } from './wellnessEntries';
import {
  CHECK_IN_UPSERT,
  CUSTOM_MEASUREMENT_SET,
  MOOD_LOG,
  waitingRows,
  type CheckInFields,
  type CheckInPayload,
  type CustomMeasurementPayload,
  type MoodPayload,
} from './wellnessQueue';

/** Written when the offline pack has saved the health logs' recent days. */
export const WELLNESS_PACK_KEY = 'wellness_completed';
/** Holds `{ since }`, the first day whose doses the pack saved. */
export const DOSE_HISTORY_KEY = 'medication_history';

interface Kept<T> {
  value: T;
}

/**
 * True when the pack has run and did not fail on this collection, so a key it
 * holds nothing for is empty, not unknown.
 */
export async function packCovers(
  db: OfflineDb,
  serverConfigId: string,
  collection: string,
  /** The first day asked about; the pack knows nothing from before its own. */
  day?: string
): Promise<boolean> {
  const marker = await getCacheRow(
    db,
    serverConfigId,
    CACHE_COLLECTIONS.pack,
    WELLNESS_PACK_KEY
  );
  if (!marker) return false;
  const { missed, since } = marker.payload as {
    missed?: string[];
    since?: string;
  };
  if (day && since && day < since) return false;
  return !missed?.includes(collection);
}

/**
 * A server read the phone keeps. `whenNeverKept` answers for a key that was
 * never saved, such as a day that began after the server went away, once the
 * offline pack has run.
 */
export async function keptRead<T>(
  collection: string,
  key: string,
  fetch: () => Promise<T>,
  whenNeverKept?: T,
  /** Runs the save, or skips it when a newer value was written past it. */
  guard: (write: () => Promise<void>) => Promise<void> = (write) => write(),
  /** True when a log for this key waits, to be shown even if unknown. */
  hasWaiting: () => Promise<boolean> = async () => false,
  /** The day `key` stands for, when it is one. */
  day?: string
): Promise<T> {
  const answer = await withOfflineFallback<Kept<T>>({
    fetch: async () => ({ value: await fetch() }),
    store: (db, serverConfigId, kept) =>
      guard(() =>
        putCacheRows(db, serverConfigId, collection, [{ key, payload: kept }])
      ),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(db, serverConfigId, collection, key);
      if (row) return row.payload as Kept<T>;
      if (whenNeverKept === undefined) return null;
      const known =
        (await packCovers(db, serverConfigId, collection, day)) ||
        (await hasWaiting());
      return known ? { value: whenNeverKept } : null;
    },
  });
  return answer.value;
}

/**
 * A "newest value on or before a day" read. Offline, a day never asked about
 * takes the answer of the nearest earlier day that was.
 */
async function keptLatestRead<T>(
  prefix: string,
  date: string,
  fetch: () => Promise<T>
): Promise<T> {
  const answer = await withOfflineFallback<Kept<T>>({
    fetch: async () => ({ value: await fetch() }),
    store: (db, serverConfigId, kept) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.measurementOther, [
        { key: `${prefix}${date}`, payload: kept },
      ]),
    read: async (db, serverConfigId) => {
      const earlier = (
        await listCacheRows(
          db,
          serverConfigId,
          CACHE_COLLECTIONS.measurementOther
        )
      )
        .filter(
          (row) =>
            row.key.startsWith(prefix) && row.key.slice(prefix.length) <= date
        )
        .sort((a, b) => a.key.localeCompare(b.key));
      const nearest = earlier[earlier.length - 1];
      return nearest ? (nearest.payload as Kept<T>) : null;
    },
  });
  return answer.value;
}

const CHECK_IN_COLUMNS: Record<
  keyof CheckInFields,
  Exclude<keyof CheckInMeasurement, 'entry_date'>
> = {
  weight: 'weight',
  neck: 'neck',
  waist: 'waist',
  hips: 'hips',
  steps: 'steps',
  height: 'height',
  bodyFatPercentage: 'body_fat_percentage',
  muscleMassKg: 'muscle_mass_kg',
  boneMassKg: 'bone_mass_kg',
  bodyWaterPercentage: 'body_water_percentage',
  bmr: 'bmr',
};

/** The day's measurements with the fields still waiting written over them. */
export function withCheckInFields(
  day: CheckInMeasurement,
  entryDate: string,
  fields: CheckInFields
): CheckInMeasurement {
  const next: CheckInMeasurement = { ...day, entry_date: entryDate };
  for (const key of Object.keys(fields) as (keyof CheckInFields)[]) {
    next[CHECK_IN_COLUMNS[key]] = fields[key];
  }
  return next;
}

export async function readCheckInDay(
  date: string
): Promise<CheckInMeasurement> {
  const day = await keptRead(
    CACHE_COLLECTIONS.checkInDay,
    date,
    () => fetchMeasurements(date),
    {} as CheckInMeasurement,
    undefined,
    async () =>
      (await waitingRows(CHECK_IN_UPSERT)).some((row) => row.entityId === date),
    date
  );
  const waiting = (await waitingRows(CHECK_IN_UPSERT)).find(
    (row) => row.entityId === date
  );
  return waiting
    ? withCheckInFields(day, date, (waiting.payload as CheckInPayload).fields)
    : day;
}

export function readLatestCheckIn(
  date: string
): Promise<CheckInMeasurement | null> {
  return keptLatestRead('latest:', date, () =>
    fetchLatestCheckInMeasurementsOnOrBefore(date)
  );
}

export function readLatestCustomEntries(
  date: string
): Promise<LatestManualCustomEntry[]> {
  return keptLatestRead('latestCustom:', date, () =>
    fetchLatestManualCustomEntriesOnOrBefore(date)
  );
}

export async function readCustomCategories(): Promise<CustomCategory[]> {
  const categories = await keptRead(
    CACHE_COLLECTIONS.measurementOther,
    'categories',
    () => fetchCustomCategories()
  );
  const result = [...categories];
  for (const row of await waitingRows(CUSTOM_MEASUREMENT_SET)) {
    const { categoryId, category } = row.payload as CustomMeasurementPayload;
    if (!category || result.some((known) => known.name === category.name)) {
      continue;
    }
    result.push({ ...category, id: categoryId } as CustomCategory);
  }
  return result;
}

export async function readCustomDay(
  date: string,
  byTimestamp = false
): Promise<CustomMeasurementEntry[]> {
  const saved = await keptRead<CustomMeasurementEntry[]>(
    CACHE_COLLECTIONS.customDay,
    byTimestamp ? `${date}:timestamp` : date,
    () =>
      byTimestamp
        ? fetchCustomMeasurementsByDate(date, true)
        : fetchCustomMeasurementsByDate(date),
    [],
    undefined,
    async () =>
      (await waitingRows(CUSTOM_MEASUREMENT_SET)).some(
        (row) => row.entryDate === date
      ),
    date
  );
  let entries = saved;
  for (const row of await waitingRows(CUSTOM_MEASUREMENT_SET)) {
    if (row.entryDate !== date) continue;
    const { categoryId, value, source } =
      row.payload as CustomMeasurementPayload;
    const isReplaced = (entry: CustomMeasurementEntry) =>
      entry.category_id === categoryId &&
      (entry.source ?? 'manual') === (source ?? 'manual');
    const previous = entries.find(isReplaced);
    entries = entries.filter((entry) => !isReplaced(entry));
    if (value !== null) {
      entries = [
        {
          ...previous,
          id: previous?.id ?? `pending-${categoryId}`,
          category_id: categoryId,
          value: String(value),
          entry_date: date,
          source: source ?? 'manual',
        },
        ...entries,
      ];
    }
  }
  return entries;
}

/** A check-in as it will look once uploaded. */
export function localMoodEntry(
  body: NonNullable<MoodPayload['create']> | NonNullable<MoodPayload['patch']>,
  id: string,
  loggedAt: number = Date.now()
): MoodEntry {
  return {
    id,
    mood_value: body.mood_value == null ? null : Number(body.mood_value),
    energy_value: body.energy_value ?? null,
    focus_value: body.focus_value ?? null,
    mood_tags: body.mood_tags ?? null,
    notes: body.notes ?? null,
    entry_date: body.entry_date ?? getTodayDate(),
    entry_timestamp: body.entry_timestamp ?? new Date(loggedAt).toISOString(),
    source: 'manual',
  };
}

async function withWaitingMoods(
  entries: readonly MoodEntry[],
  from: string,
  to: string
): Promise<MoodEntry[]> {
  return overlayEntries<
    MoodEntry,
    NonNullable<MoodPayload['create']>,
    NonNullable<MoodPayload['patch']>
  >(
    entries,
    await waitingRows(MOOD_LOG),
    (create, id, _display, row: OutboxRow) => {
      const built = localMoodEntry(create, id, row.createdAt);
      return built.entry_date >= from && built.entry_date <= to ? built : null;
    }
  );
}

/** A day's check-ins; null from a server that keeps one entry a day. */
export async function readMoodCheckins(
  date: string
): Promise<MoodEntry[] | null> {
  const answer = await withOfflineFallback<Kept<MoodEntry[] | null>>({
    fetch: async () => ({ value: await fetchMoodCheckinsForDate(date) }),
    store: (db, serverConfigId, kept) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.moodDay, [
        { key: date, payload: kept },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.moodDay,
        date
      );
      if (row) return row.payload as Kept<MoodEntry[] | null>;
      // A day never saved is empty only if the server is known to keep a
      // list; one that keeps an entry a day still answers null.
      const [other] = await listCacheRows(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.moodDay
      );
      if (!other) return null;
      const known = (other.payload as Kept<MoodEntry[] | null>).value;
      return { value: known === null ? null : [] };
    },
  });
  const saved = answer.value;
  return saved === null ? null : withWaitingMoods(saved, date, date);
}

export async function readMoodEntries(
  from: string,
  to: string
): Promise<MoodEntry[]> {
  const answer = await withOfflineFallback<Kept<MoodEntry[]>>({
    fetch: async () => ({ value: await fetchMoodEntries(from, to) }),
    store: (db, serverConfigId, kept) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.moodOther, [
        { key: `range:${from}_${to}`, payload: kept },
      ]),
    read: async (db, serverConfigId) => {
      const exact = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.moodOther,
        `range:${from}_${to}`
      );
      if (exact) return exact.payload as Kept<MoodEntry[]>;
      // A range that starts today or later than any saved one is made of the
      // saved days, so the week's card still draws on a new day.
      const days = (
        await listCacheRows(db, serverConfigId, CACHE_COLLECTIONS.moodDay)
      ).filter((row) => row.key >= from && row.key <= to);
      if (days.length === 0) return null;
      return {
        value: days.flatMap(
          (row) => (row.payload as Kept<MoodEntry[] | null>).value ?? []
        ),
      };
    },
  });
  return withWaitingMoods(
    answer.value.map((entry) => ({
      ...entry,
      entry_date: normalizeDate(entry.entry_date),
    })),
    from,
    to
  );
}

export function readCustomMoods(): Promise<CustomMood[]> {
  return keptRead(CACHE_COLLECTIONS.moodOther, 'customMoods', fetchCustomMoods);
}
