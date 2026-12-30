/**
 * Medication doses and injections with no connection (#4263): what the screens
 * read, and the saves that can be kept on the phone. Upload checks and the
 * reminder buttons read the server alone, not these.
 */
import {
  buildSerumCurve,
  INJECTION_SITES,
  SITE_REST_DAYS,
  suggestNextSite,
  type SerumCurveResponse,
  type TitrationStep,
  type CreateMedicationEntryInput,
  type InjectionEntry,
  type LogInjectionInput,
  type MedicationDetail,
  type MedicationEntry,
  type MedicationPen,
  SiteSuggestionResponse,
  UpdateInjectionInput,
  UpdateMedicationEntryInput,
} from '@workspace/shared';
import {
  createEntry,
  deleteEntry,
  deleteInjection,
  getMedication,
  getSerumCurve,
  getSiteSuggestion,
  listEntries,
  listInjections,
  listMedications,
  listPens,
  listTitration,
  logInjection,
  updateEntry,
  updateInjection,
} from '../services/api/medicationsApi';
import { getTodayDate } from '../utils/dateUtils';
import { serverMayBeDown } from '../utils/serverErrors';
import {
  isUnsentMedication,
  withWaitingPens,
  withWaitingSetup,
  withWaitingTitration,
} from './medicationSetup';
import { newUuid } from '../utils/ids';
import { getCacheRow, listCacheRows, putCacheRows } from './cacheStore';
import { CACHE_COLLECTIONS } from './collections';
import {
  isServerKnownUnreachable,
  notifyOfflineFallbackUsed,
} from './connection';
import {
  isPendingEntryId,
  pendingEntryClientId,
  pendingEntryId,
} from './foodEntryHandOver';
import type { OutboxRow } from './types';
import { withOfflineFallback } from './withOfflineFallback';
import {
  changeOrQueue,
  createOrQueue,
  overlayEntries,
  removeOrQueue,
} from './wellnessEntries';
import {
  doseEntityId,
  dropUnsent,
  INJECTION_LOG,
  MEDICATION_DOSE_SET,
  MEDICATION_PRN_LOG,
  MEDICATION_SETUP,
  PEN_SETUP,
  queueWellness,
  sendOrQueue,
  TITRATION_SETUP,
  waitingRow,
  waitingRows,
  type DosePayload,
  type InjectionPayload,
} from './wellnessQueue';
import { DOSE_HISTORY_KEY, keptRead } from './wellnessReads';

export interface EntryFilters {
  fromDate?: string;
  toDate?: string;
  medicationId?: string;
}

function emptyEntry(
  id: string,
  medicationId: string,
  entryDate: string,
  loggedAt: string
): MedicationEntry {
  return {
    id,
    medication_id: medicationId,
    schedule_id: null,
    user_id: '',
    status: 'taken',
    taken_at: loggedAt,
    scheduled_for: null,
    entry_date: entryDate,
    med_name_snapshot: null,
    dose_amount_snapshot: null,
    dose_unit_snapshot: null,
    notes: null,
    source: 'manual',
    custom_fields: {},
    created_at: loggedAt,
    updated_at: loggedAt,
    entry_type: 'entry',
  };
}

function withinFilters(entry: MedicationEntry, filters: EntryFilters): boolean {
  const day = entry.entry_date.slice(0, 10);
  return (
    (!filters.fromDate || day >= filters.fromDate) &&
    (!filters.toDate || day <= filters.toDate) &&
    (!filters.medicationId || entry.medication_id === filters.medicationId)
  );
}

function withDose(
  entries: MedicationEntry[],
  row: OutboxRow,
  filters: EntryFilters
): MedicationEntry[] {
  const dose = row.payload as DosePayload;
  const current = entries.find(
    (entry) =>
      entry.client_id === dose.clientId ||
      entry.id === dose.seenEntryId ||
      (entry.medication_id === dose.medicationId &&
        entry.schedule_id === dose.scheduleId &&
        entry.entry_date.slice(0, 10) === dose.entryDate)
  );
  const rest = entries.filter((entry) => entry !== current);
  if (!dose.status) return rest;
  const loggedAt = dose.takenAt ?? new Date(row.updatedAt).toISOString();
  const next: MedicationEntry = {
    ...(current ??
      emptyEntry(
        pendingEntryId(dose.clientId),
        dose.medicationId,
        dose.entryDate,
        loggedAt
      )),
    schedule_id: dose.scheduleId,
    status: dose.status,
    taken_at: loggedAt,
    ...(dose.notes !== undefined && { notes: dose.notes }),
    med_name_snapshot: current?.med_name_snapshot ?? dose.name ?? null,
    ...{ waiting_upload: true },
  };
  return withinFilters(next, filters) ? [next, ...rest] : rest;
}

async function withWaitingDoses(
  saved: readonly MedicationEntry[],
  filters: EntryFilters
): Promise<MedicationEntry[]> {
  const rows = await waitingRows(
    MEDICATION_DOSE_SET,
    MEDICATION_PRN_LOG,
    INJECTION_LOG
  );
  let entries = [...saved];
  for (const row of rows) {
    if (row.kind === MEDICATION_DOSE_SET) {
      entries = withDose(entries, row, filters);
    }
  }
  entries = overlayEntries<
    MedicationEntry,
    CreateMedicationEntryInput,
    UpdateMedicationEntryInput
  >(
    entries,
    rows.filter((row) => row.kind === MEDICATION_PRN_LOG),
    (create, id, display) => {
      const built: MedicationEntry = {
        ...emptyEntry(
          id,
          create.medication_id,
          create.entry_date ?? getTodayDate(),
          create.taken_at ?? new Date().toISOString()
        ),
        status: 'prn_taken',
        med_name_snapshot: (display?.name as string | undefined) ?? null,
      };
      return withinFilters(built, filters) ? built : null;
    }
  );
  const withInjections = overlayEntries<
    MedicationEntry,
    LogInjectionInput,
    UpdateInjectionInput
  >(
    entries,
    rows.filter((row) => row.kind === INJECTION_LOG),
    (create, id, display) => {
      const loggedAt = create.injected_at ?? new Date().toISOString();
      const built: MedicationEntry = {
        ...emptyEntry(
          id,
          create.medication_id,
          create.entry_date ?? getTodayDate(),
          loggedAt
        ),
        entry_type: 'injection',
        site: create.site ?? null,
        med_name_snapshot: (display?.name as string | undefined) ?? null,
      };
      return withinFilters(built, filters) ? built : null;
    }
  );
  // An injection's time is named differently from a dose's.
  return withInjections.map((entry) => {
    const injectedAt = (entry as { injected_at?: string }).injected_at;
    return injectedAt ? { ...entry, taken_at: injectedAt } : entry;
  });
}

export async function readMedications(opts?: {
  activeOnly?: boolean;
}): Promise<MedicationDetail[]> {
  // A waiting change can switch one back on, which the saved active list
  // would not have.
  const waiting = await waitingRows(MEDICATION_SETUP);
  if (opts?.activeOnly && waiting.length > 0) {
    return (await readMedications()).filter((med) => med.is_active);
  }
  const saved = await keptRead<MedicationDetail[]>(
    CACHE_COLLECTIONS.medications,
    opts?.activeOnly ? 'active' : 'all',
    () => listMedications(opts),
    [],
    undefined,
    async () => waiting.length > 0
  );
  return withWaitingSetup(saved);
}

export async function readMedication(id: string): Promise<MedicationDetail> {
  const saved = (await isUnsentMedication(id))
    ? null
    : await withOfflineFallback<MedicationDetail>({
        fetch: () => getMedication(id),
        read: async (db, serverConfigId) => {
          const lists = await listCacheRows(
            db,
            serverConfigId,
            CACHE_COLLECTIONS.medications
          );
          for (const list of lists) {
            const found = (
              list.payload as { value: MedicationDetail[] }
            ).value.find((med) => med.id === id);
            if (found) return found;
          }
          return null;
        },
      });
  const found = (await withWaitingSetup(saved ? [saved] : [])).find(
    (med) => med.id === id
  );
  if (!found) throw new Error('Medication not found');
  return found;
}

export async function readMedicationEntries(
  filters: EntryFilters = {},
  /** The server's answer or an error, never the saved copy. */
  { fresh = false }: { fresh?: boolean } = {}
): Promise<MedicationEntry[]> {
  if (fresh) return withWaitingDoses(await listEntries(filters), filters);
  const { fromDate, toDate, medicationId } = filters;
  const key = `range:${fromDate ?? ''}_${toDate ?? ''}_${medicationId ?? ''}`;
  const saved = await withOfflineFallback<MedicationEntry[]>({
    fetch: () => listEntries(filters),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.medicationEntriesDay, [
        { key, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const exact = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.medicationEntriesDay,
        key
      );
      if (exact) return exact.payload as MedicationEntry[];
      // Made from the saved days, so a day that began offline still opens.
      const rows = await listCacheRows(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.medicationEntriesDay
      );
      const days = rows.filter((row) => !row.key.startsWith('range:'));
      const packed = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.medications,
        'all'
      );
      if (days.length === 0 && !packed) return null;
      // Days before the saved ones are unknown, not days with no doses.
      const history = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.pack,
        DOSE_HISTORY_KEY
      );
      const since = (history?.payload as { since?: string } | undefined)?.since;
      if (since && fromDate && fromDate < since) return null;
      return days
        .flatMap((row) => row.payload as MedicationEntry[])
        .filter((entry) => withinFilters(entry, filters));
    },
  });
  return withWaitingDoses(saved, filters);
}

export async function readInjections(
  medicationId: string
): Promise<InjectionEntry[]> {
  const saved = (await isUnsentMedication(medicationId))
    ? []
    : await keptRead(CACHE_COLLECTIONS.injections, medicationId, () =>
        listInjections(medicationId)
      );
  return overlayEntries<InjectionEntry, LogInjectionInput, never>(
    saved,
    await waitingRows(INJECTION_LOG),
    (create, id) =>
      create.medication_id === medicationId
        ? {
            id,
            medication_id: medicationId,
            pen_id: create.pen_id ?? null,
            injected_at: create.injected_at ?? new Date().toISOString(),
            entry_date: create.entry_date ?? getTodayDate(),
            site: create.site ?? null,
            dose_mg: create.dose_mg ?? null,
            notes: create.notes ?? null,
          }
        : null
  );
}

export async function readPens(medicationId: string): Promise<MedicationPen[]> {
  const unsent = await isUnsentMedication(medicationId);
  const saved = unsent
    ? []
    : await keptRead<MedicationPen[]>(
        CACHE_COLLECTIONS.pens,
        medicationId,
        () => listPens(medicationId),
        [],
        undefined,
        async () => (await waitingRows(PEN_SETUP)).length > 0
      );
  return withWaitingPens(saved, medicationId);
}

export async function readTitration(
  medicationId: string
): Promise<TitrationStep[]> {
  const unsent = await isUnsentMedication(medicationId);
  const saved = unsent
    ? []
    : await keptRead<TitrationStep[]>(
        CACHE_COLLECTIONS.titration,
        medicationId,
        () => listTitration(medicationId),
        [],
        undefined,
        async () => (await waitingRows(TITRATION_SETUP)).length > 0
      );
  return withWaitingTitration(saved, medicationId);
}

export async function readSiteSuggestion(
  medicationId: string
): Promise<SiteSuggestionResponse> {
  const saved: SiteSuggestionResponse = (await isUnsentMedication(medicationId))
    ? {
        ...suggestNextSite([]),
        sites: INJECTION_SITES,
        restDays: SITE_REST_DAYS,
        activeSiteIds: null,
      }
    : await keptRead(CACHE_COLLECTIONS.siteSuggestion, medicationId, () =>
        getSiteSuggestion(medicationId)
      );
  const waiting = (await waitingRows(INJECTION_LOG)).some(
    (row) =>
      (row.payload as InjectionPayload).create?.medication_id === medicationId
  );
  if (!waiting) return saved;
  // The site just used must rest, though the server has not heard of it.
  const now = Date.now();
  const recent = (await readInjections(medicationId)).flatMap((injection) =>
    injection.site
      ? [
          {
            siteId: injection.site,
            daysAgo:
              (now - new Date(injection.injected_at).getTime()) / 86_400_000,
          },
        ]
      : []
  );
  return {
    ...saved,
    ...suggestNextSite(recent, saved.activeSiteIds ?? undefined),
  };
}

/** The server's curve, or the same model run on the phone's injections. */
export async function readSerumCurve(
  medicationId: string
): Promise<SerumCurveResponse> {
  const local = async () =>
    buildSerumCurve(
      await readMedication(medicationId),
      await readInjections(medicationId)
    );
  if ((await waitingRows(INJECTION_LOG)).length > 0) return local();
  if (isServerKnownUnreachable()) {
    notifyOfflineFallbackUsed();
    return local();
  }
  try {
    return await getSerumCurve(medicationId);
  } catch (error) {
    if (!serverMayBeDown(error)) throw error;
    return local();
  }
}

/** A scheduled slot's wanted state: taken, skipped or (null) not logged. */
async function setDose(
  dose: Omit<DosePayload, 'clientId'>,
  send: (clientId: string) => Promise<MedicationEntry | void>,
  options: { clientId?: string; startedUnder?: number } = {}
): Promise<MedicationEntry | undefined> {
  const entityId = doseEntityId(
    dose.medicationId,
    dose.scheduleId,
    dose.entryDate
  );
  const waiting = await waitingRow(MEDICATION_DOSE_SET, entityId);
  const clientId =
    (waiting?.payload as DosePayload | undefined)?.clientId ??
    options.clientId ??
    newUuid();
  // Unlogging a dose only the phone has: nothing needs to be told.
  if (
    !dose.status &&
    waiting &&
    !(waiting.payload as DosePayload).seenEntryId &&
    (await dropUnsent(waiting))
  ) {
    return undefined;
  }
  const loggedAt = dose.takenAt ?? new Date().toISOString();
  const result = await sendOrQueue<MedicationEntry | void>({
    kind: MEDICATION_DOSE_SET,
    entityId,
    entryDate: dose.entryDate,
    payload: { ...dose, clientId },
    startedUnder: options.startedUnder,
    send: () => send(clientId),
    queued: () => ({
      ...emptyEntry(
        dose.seenEntryId ?? pendingEntryId(clientId),
        dose.medicationId,
        dose.entryDate,
        loggedAt
      ),
      schedule_id: dose.scheduleId,
      status: dose.status ?? 'taken',
    }),
  });
  return result ?? undefined;
}

export async function logEntry(
  body: CreateMedicationEntryInput,
  name?: string,
  /** The account the caller checked the dose against. */
  startedUnder?: number
): Promise<MedicationEntry> {
  const entryDate = body.entry_date ?? getTodayDate();
  const { schedule_id: scheduleId, status } = body;
  if (scheduleId && (status === 'taken' || status === 'skipped')) {
    const saved = await setDose(
      {
        medicationId: body.medication_id,
        scheduleId,
        entryDate,
        status,
        takenAt: body.taken_at ?? null,
        name,
      },
      (clientId) => createEntry({ ...body, client_id: clientId }),
      { clientId: body.client_id ?? undefined, startedUnder }
    );
    // A dose that is being logged always answers with its entry.
    return saved as MedicationEntry;
  }
  if (status !== 'prn_taken') return createEntry(body);
  const fixed = { ...body, entry_date: entryDate };
  return createOrQueue({
    kind: MEDICATION_PRN_LOG,
    entryDate,
    body: fixed,
    display: { name },
    send: (clientId) => createEntry({ ...fixed, client_id: clientId }),
    queued: (id) => ({
      ...emptyEntry(
        id,
        body.medication_id,
        entryDate,
        body.taken_at ?? new Date().toISOString()
      ),
      status: 'prn_taken',
      med_name_snapshot: name ?? null,
    }),
  });
}

/** The fields a tap on a dose changes; anything else is an edit. */
const DOSE_TAP_FIELDS = ['schedule_id', 'status', 'taken_at'];

/**
 * Write preconditions describe the row the tap was made against, not a
 * change to it. A tap carrying them is still a dose tap: the slot queue's
 * replay re-checks the stored row itself, so a guard field must not send
 * the change to the as-needed queue, where it would upload as a blind
 * patch and can fail with a 409 on a row that moved in the meantime.
 */
const DOSE_TAP_PRECONDITIONS = [
  'expected_status',
  'expected_entry_date',
  'expected_schedule_id',
];

/** `entry` is what the screen showed. */
export async function changeEntry(
  id: string,
  body: UpdateMedicationEntryInput,
  entry?: MedicationEntry
): Promise<MedicationEntry> {
  const scheduleId = body.schedule_id ?? entry?.schedule_id;
  const { status } = body;
  const isSlot =
    !!entry &&
    !!scheduleId &&
    (status === 'taken' || status === 'skipped') &&
    Object.keys(body).every(
      (key) =>
        DOSE_TAP_FIELDS.includes(key) || DOSE_TAP_PRECONDITIONS.includes(key)
    );
  if (isSlot) {
    const saved = await setDose(
      {
        medicationId: entry.medication_id,
        scheduleId,
        entryDate: entry.entry_date.slice(0, 10),
        status,
        takenAt: body.taken_at ?? null,
        seenEntryId: isPendingEntryId(id) ? undefined : id,
        seenStatus: entry.status,
        seenScheduleId: entry.schedule_id,
        seenTakenAt: entry.taken_at,
        name: entry.med_name_snapshot ?? undefined,
      },
      () => updateEntry(id, body)
    );
    return saved as MedicationEntry;
  }
  const next = {
    ...(entry as MedicationEntry),
    ...body,
    id,
  } as MedicationEntry;
  const entryDate = (
    body.entry_date ??
    entry?.entry_date ??
    getTodayDate()
  ).slice(0, 10);
  // A slot the server has not heard of is changed where it waits.
  if (isPendingEntryId(id) && (await changeWaitingDose(id, body))) return next;
  return changeOrQueue({
    kind: MEDICATION_PRN_LOG,
    id,
    entryDate,
    change: { patch: body },
    send: () => updateEntry(id, body),
    queued: () => next,
  });
}

async function changeWaitingDose(
  id: string,
  body: UpdateMedicationEntryInput
): Promise<boolean> {
  const clientId = pendingEntryClientId(id);
  const row = (await waitingRows(MEDICATION_DOSE_SET)).find(
    (waiting) => (waiting.payload as DosePayload).clientId === clientId
  );
  if (!row) return false;
  const dose = row.payload as DosePayload;
  const status =
    body.status === 'taken' ||
    body.status === 'skipped' ||
    body.status === 'snoozed'
      ? body.status
      : dose.status;
  return queueWellness(
    MEDICATION_DOSE_SET,
    row.entityId,
    dose.entryDate,
    {
      ...dose,
      status,
      takenAt: body.taken_at ?? dose.takenAt,
      ...(body.notes !== undefined && { notes: body.notes }),
    },
    undefined,
    true
  );
}

export function changeInjection(
  id: string,
  body: UpdateInjectionInput
): Promise<unknown> {
  return changeOrQueue<unknown>({
    kind: INJECTION_LOG,
    id,
    entryDate: (body.entry_date ?? getTodayDate()).slice(0, 10),
    change: { patch: body },
    send: () => updateInjection(id, body),
    queued: () => ({ id, ...body }),
  });
}

export async function removeEntry(entry: MedicationEntry): Promise<void> {
  const entryDate = entry.entry_date.slice(0, 10);
  if (entry.entry_type === 'injection') {
    return removeInjection(entry.id, entryDate);
  }
  const pendingId = isPendingEntryId(entry.id);
  // A waiting as-needed dose is not a slot, even if it names one.
  const isPrn =
    pendingId &&
    (await waitingRow(MEDICATION_PRN_LOG, pendingEntryClientId(entry.id)));
  if (entry.schedule_id && entry.status !== 'prn_taken' && !isPrn) {
    await setDose(
      {
        medicationId: entry.medication_id,
        scheduleId: entry.schedule_id,
        entryDate,
        status: null,
        takenAt: null,
        seenEntryId: pendingId ? undefined : entry.id,
        seenStatus: entry.status,
        seenScheduleId: entry.schedule_id,
        seenTakenAt: entry.taken_at,
        name: entry.med_name_snapshot ?? undefined,
      },
      () => deleteEntry(entry.id)
    );
    return;
  }
  await removeOrQueue({
    kind: MEDICATION_PRN_LOG,
    id: entry.id,
    entryDate,
    send: () => deleteEntry(entry.id),
  });
}

export function addInjection(
  body: LogInjectionInput,
  name?: string
): Promise<unknown> {
  const fixed = { ...body, entry_date: body.entry_date ?? getTodayDate() };
  return createOrQueue<unknown>({
    kind: INJECTION_LOG,
    entryDate: fixed.entry_date,
    body: fixed,
    display: { name },
    send: (clientId) => logInjection({ ...fixed, client_id: clientId }),
    queued: (id) => ({ id }),
  });
}

export function removeInjection(
  id: string,
  entryDate: string = getTodayDate()
): Promise<void> {
  return removeOrQueue({
    kind: INJECTION_LOG,
    id,
    entryDate,
    send: () => deleteInjection(id),
  });
}
