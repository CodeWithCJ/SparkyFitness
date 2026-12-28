import { Platform } from 'react-native';
import {
  queryMedicationEvents,
  queryMedications,
  requestPerObjectReadAuthorization,
} from '@kingstinct/react-native-healthkit';
import { addLog } from '../LogService';
import {
  iosMajorVersion,
  MEDICATION_SYNC_MIN_IOS_MAJOR,
} from '../../utils/iosVersion';
import { addLocalDays } from '../../utils/syncUtils';

/** The record type the sync engine uses for imported medications and doses. */
export const MEDICATION_SYNC_RECORD_TYPE = 'MedicationSync';

/**
 * Whether this iOS version has Apple's medication API. The read types do not
 * exist before iOS 26, so the metric is hidden there instead of failing.
 */
export const supportsMedicationSync = (): boolean =>
  iosMajorVersion() >= MEDICATION_SYNC_MIN_IOS_MAJOR;

/** One medication in the person's Apple Health list. */
export interface SyncedMedicationRecord {
  kind: 'medication';
  /** Provider-stable concept id; the server's sync key. */
  source_id: string;
  name: string;
  nickname: string | null;
  general_form: string;
  rxnorm_rxcui: string | null;
  /** Apple keeps a reminder schedule; it never shares the times. */
  has_schedule: boolean;
  /** Archived (stopped) in Apple Health. */
  is_archived: boolean;
}

/** One logged (or skipped/snoozed) dose in Apple Health. */
export interface SyncedMedicationDoseRecord {
  kind: 'dose';
  /** Provider record id of this dose event; the server's dedupe key. */
  source_id: string;
  /** Concept id of the medication this dose belongs to. */
  medication_source_id: string;
  medication_name: string | null;
  log_status: string;
  schedule_type: 'scheduled' | 'as_needed';
  scheduled_for: string | null;
  taken_at: string;
  dose_quantity: number | null;
  dose_unit: string | null;
  /** The day this dose belongs to: the scheduled time when Apple has one. */
  timestamp: string | null;
  record_timezone: string | null;
}

export type MedicationSyncRecord =
  SyncedMedicationRecord | SyncedMedicationDoseRecord;

/** Apple's numeric log status, in the library's enum order. */
const LOG_STATUS: Record<number, string> = {
  1: 'not_interacted',
  2: 'notification_not_sent',
  3: 'snoozed',
  4: 'taken',
  5: 'skipped',
  6: 'not_logged',
};

const SCHEDULE_TYPE_AS_NEEDED = 1;

interface RawRelatedCoding {
  system?: string;
  code?: string;
}

interface RawMedication {
  isArchived?: boolean;
  hasSchedule?: boolean;
  nickname?: string;
  medication?: {
    identifier?: string;
    displayText?: string;
    generalForm?: string;
    relatedCodings?: RawRelatedCoding[];
  };
}

interface RawDoseEvent {
  uuid?: string;
  medicationConceptIdentifier?: string;
  medicationDisplayText?: string;
  scheduleType?: number;
  logStatus?: number;
  scheduledDate?: Date | string | null;
  doseQuantity?: number;
  unit?: string;
  startDate?: Date | string;
  metadata?: Record<string, unknown>;
  metadataTimeZone?: string;
}

const toIso = (value: Date | string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

/**
 * Ask for the medication list, once.
 *
 * This type must never go into the normal `requestAuthorization` call with the
 * other read types: HealthKit throws an Objective-C exception for it there,
 * which JavaScript cannot catch and the app would crash. The same per-object
 * grant also covers dose events. The caller decides what to do with `false`
 * and keeps the rest of the sync running.
 *
 * The library's `perObjectTypeFrom` needs the SparkyFitness patch in
 * `patches/@kingstinct__react-native-healthkit@16.2.0.patch`: without it the
 * identifier is compared with the wrong string and the call throws before
 * HealthKit sees the request.
 */
export const requestMedicationReadAuthorization =
  async (): Promise<boolean> => {
    if (!supportsMedicationSync()) {
      addLog(
        '[HealthKitService] Medications need iOS 26 or later; read authorization was not requested.',
        'WARNING'
      );
      return false;
    }
    const isSimulator =
      Platform.OS === 'ios' &&
      (Platform.constants as { simulator?: boolean })?.simulator === true;
    if (
      isSimulator &&
      !(globalThis as Record<string, unknown>).FORCE_HEALTHKIT_ON_SIM
    ) {
      addLog(
        '[HealthKitService] Simulator: skipped the medication read authorization request. Set FORCE_HEALTHKIT_ON_SIM to try the real path (other apps report it does not work on the simulator).',
        'WARNING'
      );
      return false;
    }
    try {
      await requestPerObjectReadAuthorization(
        'HKUserAnnotatedMedicationTypeIdentifier'
      );
      addLog(
        '[HealthKitService] Requested medication read authorization.',
        'INFO'
      );
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(
        `[HealthKitService] Medication read authorization failed: ${message}`,
        'ERROR'
      );
      return false;
    }
  };

const rxnormCode = (codings: RawRelatedCoding[] | undefined): string | null => {
  for (const coding of codings ?? []) {
    if (coding.system?.toLowerCase().includes('rxnorm') && coding.code) {
      return coding.code;
    }
  }
  return null;
};

const recordTimeZone = (event: RawDoseEvent): string | null => {
  const fromMetadata = event.metadata?.HKTimeZone;
  if (typeof fromMetadata === 'string' && fromMetadata !== '') {
    return fromMetadata;
  }
  return event.metadataTimeZone || null;
};

/**
 * Reads the medications and dose events in the window.
 *
 * Doses carry their concept id, so the server can link them to the medication
 * even when only a partial window is sent. A failed query is thrown, not
 * swallowed: the sync engine holds the cursor for this type so the window is
 * retried instead of being skipped.
 */
export const readMedicationSyncRecords = async (
  startDate: Date,
  endDate: Date
): Promise<MedicationSyncRecord[]> => {
  if (!supportsMedicationSync()) {
    return [];
  }

  const medications = (await queryMedications()) as unknown as RawMedication[];
  const events = (await queryMedicationEvents({
    ascending: false,
    limit: 0,
    filter: { date: { startDate, endDate } },
  })) as unknown as RawDoseEvent[];

  const records: MedicationSyncRecord[] = [];

  for (const medication of medications) {
    const concept = medication.medication;
    if (!concept?.identifier || !concept.displayText) {
      continue;
    }
    records.push({
      kind: 'medication',
      source_id: concept.identifier,
      name: concept.displayText,
      nickname: medication.nickname || null,
      general_form: concept.generalForm ?? 'unknown',
      rxnorm_rxcui: rxnormCode(concept.relatedCodings),
      has_schedule: medication.hasSchedule === true,
      is_archived: medication.isArchived === true,
    });
  }

  for (const event of events) {
    const sourceId = event.uuid;
    const conceptId = event.medicationConceptIdentifier;
    const takenAt = toIso(event.startDate);
    if (!sourceId || !conceptId || !takenAt) {
      addLog(
        '[HealthKitService] Skipped a medication dose event without a record id, concept id or start time.',
        'WARNING'
      );
      continue;
    }
    const logStatus = LOG_STATUS[event.logStatus ?? 0];
    if (!logStatus) {
      // A status this build does not know must never be read as `not_logged`:
      // the server would delete the dose it imported earlier.
      addLog(
        `[HealthKitService] Skipped a medication dose event with unknown log status ${String(event.logStatus)}.`,
        'WARNING'
      );
      continue;
    }
    const scheduledFor = toIso(event.scheduledDate);
    records.push({
      kind: 'dose',
      source_id: sourceId,
      medication_source_id: conceptId,
      medication_name: event.medicationDisplayText || null,
      log_status: logStatus,
      schedule_type:
        event.scheduleType === SCHEDULE_TYPE_AS_NEEDED
          ? 'as_needed'
          : 'scheduled',
      scheduled_for: scheduledFor,
      taken_at: takenAt,
      dose_quantity:
        typeof event.doseQuantity === 'number' &&
        Number.isFinite(event.doseQuantity)
          ? event.doseQuantity
          : null,
      dose_unit: event.unit || null,
      timestamp: scheduledFor ?? takenAt,
      record_timezone: recordTimeZone(event),
    });
  }

  return records;
};

/** Earliest dose event, for the history-import floor. */
export const probeEarliestMedicationDose = async (
  now: Date
): Promise<Date | null> => {
  if (!supportsMedicationSync()) return null;
  const events = (await queryMedicationEvents({
    ascending: true,
    limit: 1,
    filter: { date: { startDate: new Date(0), endDate: now } },
  })) as unknown as RawDoseEvent[];
  const first = events[0];
  const date = first?.startDate ? new Date(first.startDate) : null;
  if (date && Number.isFinite(date.getTime())) return date;
  // No doses yet, but the list itself is still worth importing. The history
  // planner aligns the floor and the cursor to local midnight, so a floor of
  // `now` would create no window at all; one day back gives exactly one
  // window, and the list read inside it carries every medication even when the
  // person never logged a dose.
  const medications = (await queryMedications()) as unknown as RawMedication[];
  return medications.length > 0 ? addLocalDays(now, -1) : null;
};
