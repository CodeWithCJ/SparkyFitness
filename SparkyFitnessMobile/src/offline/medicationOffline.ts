/**
 * Medication doses and injections with no connection (#4263): what the screens
 * read, and the saves that can be kept on the phone. Upload checks and the
 * reminder buttons read the server alone, not these.
 */
import type {
  CreateMedicationEntryInput,
  InjectionEntry,
  LogInjectionInput,
  MedicationDetail,
  MedicationEntry,
  MedicationPen,
  SiteSuggestionResponse,
  UpdateMedicationEntryInput,
} from '@workspace/shared';
import {
  createEntry,
  deleteEntry,
  deleteInjection,
  getMedication,
  getSiteSuggestion,
  listEntries,
  listInjections,
  listMedications,
  listPens,
  logInjection,
  updateEntry,
} from '../services/api/medicationsApi';
import { getTodayDate } from '../utils/dateUtils';
import { newUuid } from '../utils/ids';
import { getCacheRow, listCacheRows, putCacheRows } from './cacheStore';
import { CACHE_COLLECTIONS } from './collections';
import {
  isPendingEntryId,
  pendingEntryClientId,
  pendingEntryId,
} from './foodEntryHandOver';
import type { OutboxRow } from './types';
import { withOfflineFallback } from './withOfflineFallback';
import {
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
  sendOrQueue,
  waitingRow,
  waitingRows,
  type DosePayload,
} from './wellnessQueue';
import { keptRead } from './wellnessReads';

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
  entries = overlayEntries<MedicationEntry, CreateMedicationEntryInput, never>(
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
  return overlayEntries<MedicationEntry, LogInjectionInput, never>(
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
}

export function readMedications(opts?: {
  activeOnly?: boolean;
}): Promise<MedicationDetail[]> {
  return keptRead(
    CACHE_COLLECTIONS.medications,
    opts?.activeOnly ? 'active' : 'all',
    () => listMedications(opts)
  );
}

export async function readMedication(id: string): Promise<MedicationDetail> {
  return withOfflineFallback<MedicationDetail>({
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
  const saved = await keptRead(CACHE_COLLECTIONS.injections, medicationId, () =>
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

export function readPens(medicationId: string): Promise<MedicationPen[]> {
  return keptRead(CACHE_COLLECTIONS.pens, medicationId, () =>
    listPens(medicationId)
  );
}

export function readSiteSuggestion(
  medicationId: string
): Promise<SiteSuggestionResponse> {
  return keptRead(CACHE_COLLECTIONS.siteSuggestion, medicationId, () =>
    getSiteSuggestion(medicationId)
  );
}

/** A scheduled slot's wanted state: taken, skipped or (null) not logged. */
async function setDose(
  dose: Omit<DosePayload, 'clientId'>,
  send: (clientId: string) => Promise<MedicationEntry | void>
): Promise<MedicationEntry | undefined> {
  const entityId = doseEntityId(
    dose.medicationId,
    dose.scheduleId,
    dose.entryDate
  );
  const waiting = await waitingRow(MEDICATION_DOSE_SET, entityId);
  const clientId =
    (waiting?.payload as DosePayload | undefined)?.clientId ?? newUuid();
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
  name?: string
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
      (clientId) => createEntry({ ...body, client_id: clientId })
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

/**
 * `entry` is what the screen showed. Without it, or for a change that is not a
 * slot's taken / skipped, the server is needed.
 */
export async function changeEntry(
  id: string,
  body: UpdateMedicationEntryInput,
  entry?: MedicationEntry
): Promise<MedicationEntry> {
  const scheduleId = body.schedule_id ?? entry?.schedule_id;
  const { status } = body;
  if (!entry || !scheduleId || (status !== 'taken' && status !== 'skipped')) {
    return updateEntry(id, body);
  }
  const saved = await setDose(
    {
      medicationId: entry.medication_id,
      scheduleId,
      entryDate: entry.entry_date.slice(0, 10),
      status,
      takenAt: body.taken_at ?? null,
      seenEntryId: isPendingEntryId(id) ? undefined : id,
      name: entry.med_name_snapshot ?? undefined,
    },
    () => updateEntry(id, body)
  );
  return saved as MedicationEntry;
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
