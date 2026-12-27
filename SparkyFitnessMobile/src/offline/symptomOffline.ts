/**
 * Symptom logs with no connection (#4263): what the screens read, and the
 * saves that can be kept on the phone.
 */
import type {
  CreateSymptomDefinitionBody,
  CreateSymptomEntryBody,
  EndSymptomEpisodeBody,
  SymptomDefinitionResponse,
  SymptomEntryResponse,
  SymptomFreeDayResponse,
  UpdateSymptomEntryBody,
} from '@workspace/shared';
import { instantToDay } from '@workspace/shared';
import {
  deleteSymptomEntry,
  endSymptomEpisode,
  fetchOngoingEpisodes,
  fetchSymptomDefinitions,
  fetchSymptomEntriesDetailed,
  fetchSymptomEntry,
  fetchSymptomFreeDays,
  logSymptomEntry,
  markSymptomFreeDay,
  patchSymptomEntry,
  saveSymptomDefinition,
  unmarkSymptomFreeDay,
} from '../services/api/symptomsApi';
import { getActiveServerConfigId } from '../services/storage';
import { getDeviceTimezone, getTodayDate } from '../utils/dateUtils';
import type { ServerConfig } from '../services/storage';
import { serverForSave } from './serverForSave';
import { accountGeneration, savedCopyReadable } from './accountGeneration';
import { getCacheRow, listCacheRows, putCacheRows } from './cacheStore';
import { CACHE_COLLECTIONS, SINGLE_DOCUMENT_KEY } from './collections';
import { getOfflineDb } from './db';
import { isPendingEntryId } from './foodEntryHandOver';
import type { OfflineDb, OutboxRow } from './types';
import { withOfflineFallback } from './withOfflineFallback';
import {
  changeOrQueue,
  createOrQueue,
  overlayEntries,
  removeOrQueue,
} from './wellnessEntries';
import {
  sendOrQueue,
  SYMPTOM_FREE_SET,
  SYMPTOM_LOG,
  waitingRows,
  type SymptomFreePayload,
  type SymptomPayload,
} from './wellnessQueue';
import { keptRead, packCovers } from './wellnessReads';

type CreateBody = NonNullable<SymptomPayload['create']>;

/** A log as it will look once uploaded. */
export function localSymptomEntry(
  body: CreateSymptomEntryBody,
  id: string,
  loggedAt: number = Date.now(),
  timezone: string = getDeviceTimezone()
): SymptomEntryResponse {
  const now = new Date(loggedAt).toISOString();
  const logged = body.logged_at ?? body.started_at ?? now;
  return {
    id,
    user_id: '',
    medication_id: body.medication_id ?? null,
    symptom_id: body.symptom_id ?? null,
    symptom_name_snapshot: body.symptom_name_snapshot,
    severity: body.severity ?? null,
    severity_label: body.severity_label ?? null,
    logged_at: logged,
    entry_date: body.entry_date ?? instantToDay(logged, timezone),
    started_at: body.started_at ?? null,
    ended_at: body.ended_at ?? null,
    body_location: body.body_location ?? null,
    body_locations: body.body_locations ?? [],
    qualities: body.qualities ?? [],
    associated_symptoms: body.associated_symptoms ?? [],
    triggers: body.triggers ?? [],
    phases: body.phases ?? [],
    impact: body.impact ?? null,
    peak_severity: body.severity ?? null,
    severity_timeline: [],
    context_text: body.context_text ?? null,
    bristol_type: body.bristol_type ?? null,
    source: body.source ?? 'manual',
    custom_fields: body.custom_fields ?? {},
    treatments: (body.treatments ?? []).map((treatment, index) => ({
      ...treatment,
      id: `${id}-treatment-${index}`,
      user_id: '',
      symptom_entry_id: id,
      created_at: now,
      effectiveness: treatment.effectiveness ?? null,
      notes: treatment.notes ?? null,
    })),
    photo_ids: [],
    created_at: now,
    updated_at: now,
  } as unknown as SymptomEntryResponse;
}

async function withWaiting(
  saved: readonly SymptomEntryResponse[],
  includes: (entry: SymptomEntryResponse) => boolean
): Promise<SymptomEntryResponse[]> {
  const timezone = await profileTimezone();
  return overlayEntries<SymptomEntryResponse, CreateBody, object>(
    saved,
    await waitingRows(SYMPTOM_LOG),
    (create, id, _display, row: OutboxRow) => {
      const built = localSymptomEntry(create, id, row.createdAt, timezone);
      return includes(built) ? built : null;
    }
  );
}

/** The zone the server files a log's day in, from the saved preferences. */
async function profileTimezone(): Promise<string> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (serverConfigId && (await savedCopyReadable())) {
      const row = await getCacheRow(
        await getOfflineDb(),
        serverConfigId,
        CACHE_COLLECTIONS.preferences,
        SINGLE_DOCUMENT_KEY
      );
      const saved = row?.payload as { timezone?: string | null } | undefined;
      if (saved?.timezone) return saved.timezone;
    }
  } catch {
    // The phone's own zone is the usual one.
  }
  return getDeviceTimezone();
}

/** Every saved symptom list, newest saves included. */
async function savedEntries(
  db: OfflineDb,
  serverConfigId: string
): Promise<SymptomEntryResponse[]> {
  const lists = await listCacheRows(
    db,
    serverConfigId,
    CACHE_COLLECTIONS.symptomDay
  );
  const byId = new Map<string, SymptomEntryResponse>();
  // An episode that began before the saved days is only in the ongoing list.
  const ongoing = await getCacheRow(
    db,
    serverConfigId,
    CACHE_COLLECTIONS.symptomOther,
    'ongoing'
  );
  for (const entry of (
    ongoing?.payload as { value: SymptomEntryResponse[] } | undefined
  )?.value ?? []) {
    byId.set(entry.id, entry);
  }
  for (const list of lists) {
    for (const entry of list.payload as SymptomEntryResponse[]) {
      byId.set(entry.id, entry);
    }
  }
  return [...byId.values()];
}

export async function readSymptomEntries(
  fromDate: string,
  toDate: string,
  { overlapping = false }: { overlapping?: boolean } = {}
): Promise<SymptomEntryResponse[]> {
  const key = `${fromDate}_${toDate}_${overlapping ? 1 : 0}`;
  const timezone = await profileTimezone();
  const inRange = (entry: SymptomEntryResponse) => {
    if (entry.entry_date >= fromDate && entry.entry_date <= toDate) return true;
    // An episode still going when the range starts covers it too.
    return (
      overlapping &&
      entry.started_at != null &&
      entry.entry_date <= toDate &&
      (entry.ended_at == null ||
        instantToDay(entry.ended_at, timezone) >= fromDate)
    );
  };
  const saved = await withOfflineFallback<SymptomEntryResponse[]>({
    fetch: () => fetchSymptomEntriesDetailed(fromDate, toDate, { overlapping }),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.symptomDay, [
        { key, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const exact = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.symptomDay,
        key
      );
      if (exact) return exact.payload as SymptomEntryResponse[];
      const known =
        (await packCovers(
          db,
          serverConfigId,
          CACHE_COLLECTIONS.symptomDay,
          fromDate
        )) || (await waitingRows(SYMPTOM_LOG)).length > 0;
      if (!known) return null;
      return (await savedEntries(db, serverConfigId)).filter(inRange);
    },
  });
  return withWaiting(saved, inRange);
}

const isOngoing = (entry: SymptomEntryResponse) =>
  entry.started_at != null && entry.ended_at == null;

export async function readOngoingEpisodes(): Promise<SymptomEntryResponse[]> {
  const saved = await keptRead<SymptomEntryResponse[]>(
    CACHE_COLLECTIONS.symptomOther,
    'ongoing',
    () => fetchOngoingEpisodes(),
    [],
    undefined,
    async () => (await waitingRows(SYMPTOM_LOG)).length > 0
  );
  // The server's list is already the ongoing ones; drop those ended since.
  return (await withWaiting(saved, isOngoing)).filter(
    (entry) => entry.ended_at == null
  );
}

export async function readSymptomEntry(
  id: string
): Promise<SymptomEntryResponse> {
  if (!isPendingEntryId(id)) {
    const saved = await withOfflineFallback<SymptomEntryResponse>({
      fetch: () => fetchSymptomEntry(id),
      read: async (db, serverConfigId) =>
        (await savedEntries(db, serverConfigId)).find(
          (entry) => entry.id === id
        ) ?? null,
    });
    const [current] = await withWaiting([saved], () => false);
    if (current) return current;
  } else {
    const found = (await withWaiting([], () => true)).find(
      (entry) => entry.id === id
    );
    if (found) return found;
  }
  throw new Error('This symptom log is no longer here.');
}

export function readSymptomDefinitions(): Promise<SymptomDefinitionResponse[]> {
  return keptRead(CACHE_COLLECTIONS.symptomOther, 'definitions', () =>
    fetchSymptomDefinitions()
  );
}

export async function readSymptomFreeDays(
  fromDate: string,
  toDate: string
): Promise<SymptomFreeDayResponse[]> {
  const key = `${fromDate}_${toDate}`;
  const saved = await withOfflineFallback<SymptomFreeDayResponse[]>({
    fetch: () => fetchSymptomFreeDays(fromDate, toDate),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.symptomFreeDay, [
        { key, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const lists = await listCacheRows(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.symptomFreeDay
      );
      const exact = lists.find((list) => list.key === key);
      if (exact) return exact.payload as SymptomFreeDayResponse[];
      const known =
        (await packCovers(
          db,
          serverConfigId,
          CACHE_COLLECTIONS.symptomFreeDay
        )) || (await waitingRows(SYMPTOM_FREE_SET)).length > 0;
      if (!known) return null;
      // Saved ranges overlap, so a day is counted once.
      const byDay = new Map(
        lists
          .flatMap((list) => list.payload as SymptomFreeDayResponse[])
          .filter(
            (day) => day.entry_date >= fromDate && day.entry_date <= toDate
          )
          .map((day) => [day.entry_date, day])
      );
      return [...byDay.values()];
    },
  });
  let days = saved;
  for (const row of await waitingRows(SYMPTOM_FREE_SET)) {
    const { entryDate, free } = row.payload as SymptomFreePayload;
    if (entryDate < fromDate || entryDate > toDate) continue;
    days = days.filter((day) => day.entry_date !== entryDate);
    if (free) days = [...days, { id: row.id, entry_date: entryDate }];
  }
  return days;
}

/**
 * `definition` is given the first time a built-in symptom is logged: it is
 * saved first so the log can point at it.
 */
export function logSymptom(
  body: CreateSymptomEntryBody,
  definition?: CreateSymptomDefinitionBody,
  options: {
    queueOnly?: boolean;
    startedUnder?: number;
    serverConfig?: ServerConfig;
  } = {}
): Promise<SymptomEntryResponse> {
  // The moment is fixed now, not when it happens to upload.
  const fixed: CreateSymptomEntryBody = {
    ...body,
    ...(!body.logged_at &&
      !body.started_at && { logged_at: new Date().toISOString() }),
  };
  const day =
    fixed.entry_date ??
    instantToDay(
      fixed.logged_at ?? fixed.started_at ?? new Date(),
      getDeviceTimezone()
    );
  const startedUnder = options.startedUnder ?? accountGeneration();
  return createOrQueue({
    kind: SYMPTOM_LOG,
    entryDate: day,
    queueOnly: options.queueOnly,
    startedUnder,
    body: { ...fixed, ...(definition && { definition }) },
    display: { symptom_name_snapshot: fixed.symptom_name_snapshot },
    send: async (clientId) => {
      // Both requests sign in with the account read here.
      const config = await serverForSave(startedUnder, options.serverConfig);
      const symptomId = definition
        ? (await saveSymptomDefinition(definition, config)).id
        : fixed.symptom_id;
      if (accountGeneration() !== startedUnder) {
        throw new Error('The account changed. The symptom was not logged.');
      }
      return logSymptomEntry(
        { ...fixed, symptom_id: symptomId, client_id: clientId },
        config
      );
    },
    queued: (id) => localSymptomEntry(fixed, id),
  });
}

/** What a change to a log still on the phone, or kept for later, answers. */
async function changed(
  id: string,
  change: UpdateSymptomEntryBody
): Promise<SymptomEntryResponse> {
  const current = await readSymptomEntry(id).catch(() => null);
  return {
    ...(current ?? localSymptomEntry({ symptom_name_snapshot: 'Symptom' }, id)),
    ...change,
    id,
  } as SymptomEntryResponse;
}

export async function updateSymptom(
  id: string,
  body: UpdateSymptomEntryBody
): Promise<SymptomEntryResponse> {
  const answer = await changed(id, body);
  return changeOrQueue({
    kind: SYMPTOM_LOG,
    id,
    entryDate: answer.entry_date,
    change: { patch: body },
    send: () => patchSymptomEntry(id, body),
    queued: () => answer,
  });
}

export async function endSymptom(
  id: string,
  body: EndSymptomEpisodeBody
): Promise<SymptomEntryResponse> {
  const end = { ...body, ended_at: body.ended_at ?? new Date().toISOString() };
  const answer = await changed(id, { ended_at: end.ended_at });
  return changeOrQueue({
    kind: SYMPTOM_LOG,
    id,
    entryDate: answer.entry_date,
    change: { end },
    send: () => endSymptomEpisode(id, end),
    queued: () => answer,
  });
}

export function removeSymptom(id: string): Promise<void> {
  return removeOrQueue({
    kind: SYMPTOM_LOG,
    id,
    entryDate: getTodayDate(),
    send: () => deleteSymptomEntry(id),
  });
}

export function setSymptomFree(
  entryDate: string,
  free: boolean
): Promise<unknown> {
  return sendOrQueue<unknown>({
    kind: SYMPTOM_FREE_SET,
    entityId: entryDate,
    entryDate,
    payload: { entryDate, free },
    send: () =>
      free ? markSymptomFreeDay(entryDate) : unmarkSymptomFreeDay(entryDate),
    queued: () => undefined,
  });
}
