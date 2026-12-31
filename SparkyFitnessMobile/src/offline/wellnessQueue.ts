import type { SaveCustomCategoryPayload } from '../types/customMeasurements';
/**
 * Queueing and reading back the offline work of the medication, mood,
 * measurement and symptom logs (#4263). The kinds and payloads live here so
 * the screens, the overlays and the upload handlers agree on them.
 */
import type {
  CreateJournalEntryRequest,
  CreateMedicationEntryInput,
  CreateSymptomDefinitionBody,
  CreateSymptomEntryBody,
  EndSymptomEpisodeBody,
  LogInjectionInput,
  MedicationEntryStatus,
  MoodCheckinCreateBody,
  MoodCheckinUpdateBody,
  UpdateInjectionInput,
  UpdateJournalEntryRequest,
  UpdateMedicationEntryInput,
  UpdateSymptomEntryBody,
} from '@workspace/shared';
import { addLog } from '../services/LogService';
import { getActiveServerConfigId } from '../services/storage';
import { serverMayBeDown } from '../utils/serverErrors';
import { newUuid } from '../utils/ids';
import { accountGeneration, savedCopyReadable } from './accountGeneration';
import {
  isServerKnownUnreachable,
  notifyOfflineFallbackUsed,
} from './connection';
import { getOfflineDb } from './db';
import { notifyOutboxChanged } from './events';
import {
  deleteUnconfirmedRow,
  enqueueOutbox,
  isOwnedBy,
  listUnconfirmedOutbox,
} from './outbox';
import { signedInUserId } from './syncEngine';
import type { OutboxRow } from './types';

export const CHECK_IN_UPSERT = 'check_in.upsert';
export const CUSTOM_MEASUREMENT_SET = 'custom_measurement.set';
export const MOOD_LOG = 'mood.log';
export const JOURNAL_LOG = 'journal.log';
export const MEDICATION_DOSE_SET = 'medication_dose.set';
export const MEDICATION_PRN_LOG = 'medication_prn.log';
export const INJECTION_LOG = 'injection.log';
export const SYMPTOM_LOG = 'symptom.log';
export const SYMPTOM_FREE_SET = 'symptom_free.set';
export const MEDICATION_SETUP = 'medication.setup';
export const SCHEDULE_SETUP = 'medication_schedule.setup';
export const PEN_SETUP = 'medication_pen.setup';
export const TITRATION_SETUP = 'medication_titration.setup';
export const STOCK_SET = 'medication_stock.set';
export const STOCK_REFILL = 'medication_stock.refill';

/** Changes to what a medication is, rather than to what was taken. */
export const MEDICATION_SETUP_KINDS = [
  MEDICATION_SETUP,
  SCHEDULE_SETUP,
  PEN_SETUP,
  TITRATION_SETUP,
  STOCK_SET,
  STOCK_REFILL,
];

export const WELLNESS_KINDS = [
  CHECK_IN_UPSERT,
  CUSTOM_MEASUREMENT_SET,
  MOOD_LOG,
  JOURNAL_LOG,
  MEDICATION_DOSE_SET,
  MEDICATION_PRN_LOG,
  INJECTION_LOG,
  SYMPTOM_LOG,
  SYMPTOM_FREE_SET,
  ...MEDICATION_SETUP_KINDS,
];

export const WELLNESS_PAYLOAD_VERSION = 1;

/** Standard measurement fields, as the check-in request names them. */
export type CheckInFields = Partial<
  Record<
    | 'weight'
    | 'neck'
    | 'waist'
    | 'hips'
    | 'steps'
    | 'height'
    | 'bodyFatPercentage'
    | 'muscleMassKg'
    | 'boneMassKg'
    | 'bodyWaterPercentage'
    | 'bmr',
    number | null
  >
>;

export interface CheckInPayload {
  entryDate: string;
  fields: CheckInFields;
}

export interface CustomMeasurementPayload {
  entryDate: string;
  categoryId: string;
  /** Null clears the day's value. */
  value: string | number | boolean | null;
  source?: string;
  /** The stored entry being cleared, when the phone knows it. */
  entryId?: string;
  /** The category to add first, when the server does not have it yet. */
  category?: SaveCustomCategoryPayload;
}

/** `categoryId` of a category only the phone knows of. */
export const NEW_CATEGORY_PREFIX = 'new:';

/**
 * One log made or changed with no connection: something new (`create`), a
 * change to it or to an entry the server has (`patch`, `end`), or its removal.
 * The row's entity is the new item's replay key, or the stored entry's id.
 */
export interface EntryPayload<C, P> {
  create?: C;
  patch?: P;
  end?: EndSymptomEpisodeBody;
  deleted?: boolean;
  /**
   * A send was tried, so the server may hold it even though no reply came.
   * It can then only be removed by replaying it.
   */
  submitted?: boolean;
  /** Fields to show for it until it uploads. */
  display?: Record<string, unknown>;
}

export type MoodPayload = EntryPayload<
  MoodCheckinCreateBody,
  MoodCheckinUpdateBody
>;
export type JournalPayload = EntryPayload<
  CreateJournalEntryRequest,
  UpdateJournalEntryRequest
>;
export type PrnDosePayload = EntryPayload<
  CreateMedicationEntryInput,
  UpdateMedicationEntryInput
>;
export type InjectionPayload = EntryPayload<
  LogInjectionInput,
  UpdateInjectionInput
>;
export type SymptomPayload = EntryPayload<
  CreateSymptomEntryBody & { definition?: CreateSymptomDefinitionBody },
  UpdateSymptomEntryBody
>;

/** The state one scheduled dose should end up in. */
export interface DosePayload {
  medicationId: string;
  scheduleId: string;
  entryDate: string;
  /** Null: not logged. */
  status: 'taken' | 'skipped' | 'snoozed' | null;
  takenAt: string | null;
  clientId: string;
  /** The stored entry the phone was looking at when it was first changed. */
  seenEntryId?: string;
  /** A send was tried, so the server may hold it. */
  submitted?: boolean;
  /** The person chose this phone's version over a clash. */
  force?: boolean;
  /** The medication's name, for the Settings list. */
  name?: string;
  /** Notes typed on a dose that has not uploaded yet. */
  notes?: string | null;
  /** What `seenEntryId` held, so stock counts only what changes. */
  seenStatus?: MedicationEntryStatus;
  /** The schedule the observed row held - null when it had none. */
  seenScheduleId?: string | null;
  /** When it was taken, to tell whether a stock count already includes it. */
  seenTakenAt?: string | null;
}

/** A setup item added, changed or removed with no connection. */
export type SetupPayload<
  C extends object = object,
  P extends object = object,
> = EntryPayload<C, P> & { medicationId: string };

export interface SymptomFreePayload {
  entryDate: string;
  free: boolean;
}

export function doseEntityId(
  medicationId: string,
  scheduleId: string,
  entryDate: string
): string {
  return `${medicationId}:${scheduleId}:${entryDate}`;
}

/** Later changes fold into the waiting row; a removal wins over them. */
function mergeEntry(waiting: unknown, next: unknown): unknown {
  const old = (waiting ?? {}) as EntryPayload<object, object>;
  const add = next as EntryPayload<object, object>;
  return {
    ...old,
    ...add,
    ...(old.create && { create: old.create }),
    ...((old.patch || add.patch) && { patch: { ...old.patch, ...add.patch } }),
    ...((old.display || add.display) && {
      display: { ...old.display, ...add.display },
    }),
  };
}

const MERGES: Record<string, (waiting: unknown, next: unknown) => unknown> = {
  [CHECK_IN_UPSERT]: (waiting, next) => ({
    ...(next as CheckInPayload),
    fields: {
      ...(waiting as CheckInPayload | null)?.fields,
      ...(next as CheckInPayload).fields,
    },
  }),
  [MOOD_LOG]: mergeEntry,
  [JOURNAL_LOG]: mergeEntry,
  [MEDICATION_PRN_LOG]: mergeEntry,
  [INJECTION_LOG]: mergeEntry,
  [SYMPTOM_LOG]: mergeEntry,
  [MEDICATION_SETUP]: mergeEntry,
  [SCHEDULE_SETUP]: mergeEntry,
  [PEN_SETUP]: mergeEntry,
  [TITRATION_SETUP]: mergeEntry,
  [STOCK_SET]: (waiting, next) => ({
    ...(waiting as object | null),
    ...(next as object),
  }),
  [MEDICATION_DOSE_SET]: (waiting, next) => {
    const old = waiting as DosePayload | null;
    return {
      ...(next as DosePayload),
      ...(old && {
        clientId: old.clientId,
        seenEntryId: old.seenEntryId,
        seenStatus: old.seenStatus,
        seenScheduleId: old.seenScheduleId,
        seenTakenAt: old.seenTakenAt,
        ...(old.submitted && { submitted: true }),
      }),
    };
  },
};

let queuedTotal = 0;

/** How many logs this run has kept on the phone; compare before and after a save. */
export function queuedCount(): number {
  return queuedTotal;
}

/** The ids a payload points at, deepest first: a pen before its medication. */
const PARENT_KINDS: [kind: string, keys: string[]][] = [
  [PEN_SETUP, ['pen_id']],
  [SCHEDULE_SETUP, ['schedule_id', 'scheduleId']],
  [MEDICATION_SETUP, ['medication_id', 'medicationId']],
];

/**
 * The waiting row this one must upload after: the one adding a medication,
 * schedule or pen it points at, or the medication's refill still ahead of it
 * (the server recognises only the last refill it applied).
 */
async function parentRow(
  kind: string,
  entityId: string,
  payload: unknown
): Promise<string | undefined> {
  const { create, patch, ...own } = (payload ?? {}) as Record<string, unknown>;
  const fields: Record<string, unknown> = {
    ...own,
    ...(create as object | undefined),
    ...(patch as object | undefined),
  };
  const rows = await waitingRows(
    ...PARENT_KINDS.map(([parent]) => parent),
    STOCK_REFILL,
    STOCK_SET
  );
  if (kind === STOCK_REFILL) {
    const ahead = rows.filter(
      (row) =>
        row.kind === STOCK_REFILL &&
        row.entityId !== entityId &&
        (row.payload as SetupPayload).medicationId === fields.medicationId
    );
    if (ahead.length > 0) return ahead[ahead.length - 1].id;
    // A count uploaded after the refill would write over it.
    const count = rows.find(
      (row) => row.kind === STOCK_SET && row.entityId === fields.medicationId
    );
    if (count) return count.id;
  }
  for (const [parent, keys] of PARENT_KINDS) {
    const wanted = keys.map((key) => fields[key]);
    const found = rows.find(
      (row) =>
        row.kind === parent &&
        row.entityId !== entityId &&
        wanted.includes(row.entityId) &&
        (row.payload as SetupPayload).create != null
    );
    if (found) return found.id;
  }
  return undefined;
}

/**
 * Queues one piece of work for the account signed in now. True once the row is
 * written. `startedUnder` is `accountGeneration()` from before the request
 * that failed; a changed account refuses the write.
 */
export async function queueWellness(
  kind: string,
  entityId: string,
  entryDate: string,
  payload: unknown,
  startedUnder?: number,
  /** Refused unless earlier work for the same item is still waiting. */
  onlyIfWaiting = false
): Promise<boolean> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return false;
    const db = await getOfflineDb();
    const userId = await signedInUserId(db, serverConfigId);
    if (userId == null) return false;
    if (startedUnder !== undefined && accountGeneration() !== startedUnder) {
      return false;
    }
    const item = {
      id: newUuid(),
      serverConfigId,
      userId,
      kind,
      entityId,
      entryDate,
      payload,
      payloadVersion: WELLNESS_PAYLOAD_VERSION,
      dependsOn: await parentRow(kind, entityId, payload),
    };
    if (onlyIfWaiting) {
      const joined = await enqueueOutbox(
        db,
        item,
        undefined,
        MERGES[kind],
        true
      );
      if (joined === null) return false;
    } else {
      await enqueueOutbox(db, item, undefined, MERGES[kind]);
    }
    queuedTotal += 1;
    notifyOutboxChanged();
    return true;
  } catch (error) {
    addLog(`[Offline] Could not queue the log: ${error}`, 'ERROR');
    return false;
  }
}

/** This account's unconfirmed rows of the given kinds, oldest first. */
export async function waitingRows(...kinds: string[]): Promise<OutboxRow[]> {
  try {
    if (!(await savedCopyReadable())) return [];
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return [];
    const db = await getOfflineDb();
    const userId = await signedInUserId(db, serverConfigId);
    return (await listUnconfirmedOutbox(db, serverConfigId)).filter(
      (row) => kinds.includes(row.kind) && isOwnedBy(row, userId)
    );
  } catch {
    return [];
  }
}

export async function waitingRow(
  kind: string,
  entityId: string
): Promise<OutboxRow | undefined> {
  return (await waitingRows(kind)).find((row) => row.entityId === entityId);
}

/**
 * Drops a waiting item that was never sent. False when it was already tried
 * (the server may hold it) or is being sent now.
 */
export async function dropUnsent(row: OutboxRow): Promise<boolean> {
  const { submitted } = (row.payload ?? {}) as { submitted?: boolean };
  if (submitted || row.attempts > 0 || row.status === 'sending') return false;
  const removed = await deleteUnconfirmedRow(
    await getOfflineDb(),
    row.id,
    undefined,
    row.updatedAt
  );
  if (removed) notifyOutboxChanged();
  return removed;
}

/**
 * Sends a save that is safe to repeat and, when the server cannot be reached,
 * keeps it. While earlier work for the same item still waits, the new save
 * joins it instead, so the older one cannot upload over it.
 */
export async function sendOrQueue<T>(options: {
  kind: string;
  entityId: string;
  entryDate: string;
  payload: unknown;
  send: () => Promise<T>;
  /** What the caller gets when the save was kept on the phone. */
  queued: () => T;
  /** The account the save was started for, when that was before this call. */
  startedUnder?: number;
}): Promise<T> {
  const { kind, entityId, entryDate, payload, send, queued } = options;
  const startedUnder = options.startedUnder ?? accountGeneration();
  const keep = (value: unknown) =>
    queueWellness(kind, entityId, entryDate, value, startedUnder);
  if (
    (await waitingRow(kind, entityId)) ||
    // The server has not heard of what this points at yet.
    (await parentRow(kind, entityId, payload))
  ) {
    // Sending past it would let the older save upload over this one.
    if (await keep(payload)) return queued();
    throw new Error('Could not save this on the phone. Try again.');
  }
  // A send signs in as whoever is current now.
  if (accountGeneration() !== startedUnder) {
    throw new Error('The account changed. Nothing was saved.');
  }
  if (isServerKnownUnreachable()) {
    if (await keep(payload)) {
      notifyOfflineFallbackUsed();
      return queued();
    }
    if (accountGeneration() !== startedUnder) {
      throw new Error('The account changed. Nothing was saved.');
    }
  }
  try {
    return await send();
  } catch (error) {
    const tried = { ...(payload as object), submitted: true };
    if (serverMayBeDown(error) && (await keep(tried))) return queued();
    throw error;
  }
}
