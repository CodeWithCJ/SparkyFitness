/**
 * Uploads the offline medication, mood, measurement and symptom logs (#4263).
 * The payloads are described in `offline/wellnessQueue.ts`.
 */
import { invalidateMedicationEntryCaches } from '../../hooks/invalidateMedicationEntryCaches';
import { queryClient } from '../../hooks/queryClient';
import {
  latestManualCustomEntriesRootQueryKey,
  goalWeightPlanQueryKey,
  latestMeasurementsOnOrBeforeRootQueryKey,
  customMeasurementsByDateQueryKey,
  measurementsQueryKey,
  moodEntriesRootQueryKey,
  symptomEntriesRootQueryKey,
  symptomDefinitionsQueryKey,
  symptomFreeDaysRootQueryKey,
  symptomOngoingQueryKey,
  journalRootQueryKey,
  bowelTrackingQueryKeyRoot,
} from '../../hooks/queryKeys';
import { ApiError } from '../../services/api/errors';
import {
  createBowelMovement,
  deleteBowelMovement,
  updateBowelMovement,
} from '../../services/api/bowelTrackingApi';
import {
  createJournalEntry,
  deleteJournalEntry,
  updateJournalEntry,
} from '../../services/api/journalApi';
import {
  deleteCustomMeasurement,
  fetchCustomCategories,
  fetchCustomMeasurementsByDate,
  saveCustomMeasurement,
  upsertCheckIn,
} from '../../services/api/measurementsApi';
import {
  createEntry,
  deleteEntry,
  deleteInjection,
  listEntries,
  listMedications,
  logInjection,
  updateEntry,
  updateInjection,
} from '../../services/api/medicationsApi';
import {
  createMoodCheckin,
  deleteMoodCheckin,
  updateMoodCheckin,
} from '../../services/api/moodApi';
import {
  deleteSymptomEntry,
  endSymptomEpisode,
  fetchSymptomDefinitions,
  logSymptomEntry,
  markSymptomFreeDay,
  patchSymptomEntry,
  saveSymptomDefinition,
  unmarkSymptomFreeDay,
} from '../../services/api/symptomsApi';
import type { ServerConfig } from '../../services/storage';
import {
  cancelOngoingEpisodeNudge,
  scheduleOngoingEpisodeNudge,
} from '../../services/symptomReminderService';
import { getDeviceTimezone } from '../../utils/dateUtils';
import { doseEntryLookup } from '../../utils/medications';
import { accountGeneration } from '../accountGeneration';
import { withDoseLock } from '../doseLock';
import { sendResultFromError } from '../syncEngine';
import type {
  OutboxHandler,
  OutboxRow,
  SendContext,
  SendResult,
} from '../types';
import {
  BOWEL_LOG,
  CHECK_IN_UPSERT,
  CUSTOM_MEASUREMENT_SET,
  INJECTION_LOG,
  JOURNAL_LOG,
  MEDICATION_DOSE_SET,
  MEDICATION_PRN_LOG,
  MOOD_LOG,
  NEW_CATEGORY_PREFIX,
  SYMPTOM_FREE_SET,
  SYMPTOM_LOG,
  WELLNESS_PAYLOAD_VERSION,
  type BowelPayload,
  type CheckInPayload,
  type CustomMeasurementPayload,
  type DosePayload,
  type EntryPayload,
  type InjectionPayload,
  type JournalPayload,
  type MoodPayload,
  type PrnDosePayload,
  type SymptomFreePayload,
  type SymptomPayload,
} from '../wellnessQueue';
import { refreshHealthSyncCache } from '../../hooks/refreshHealthSyncCache';
import { ensureCustomCategory } from '../customCategory';
import { registerMedicationSetupHandlers } from './medicationSetup';
import { registerOutboxHandler } from './registry';

type Config = ServerConfig | undefined;

/** A removal that finds nothing has already happened. */
export async function removeIfThere(
  remove: () => Promise<unknown>
): Promise<void> {
  try {
    await remove();
  } catch (error) {
    if (!(error instanceof ApiError && error.statusCode === 404)) throw error;
  }
}

export function register(
  kind: string,
  send: (row: OutboxRow, config: Config) => Promise<SendResult | void>,
  onSynced: (row: OutboxRow) => void
): void {
  const handler: OutboxHandler = {
    kind,
    payloadVersion: WELLNESS_PAYLOAD_VERSION,
    upgrade: (payload) => payload,
    send: async (row: OutboxRow, context?: SendContext) => {
      try {
        const result = await send(row, context?.serverConfig);
        return result ?? { outcome: 'synced' };
      } catch (error) {
        return sendResultFromError(error);
      }
    },
    onSynced,
  };
  registerOutboxHandler(handler);
}

async function sendCheckIn(row: OutboxRow, config: Config): Promise<void> {
  const { entryDate, fields } = row.payload as CheckInPayload;
  await upsertCheckIn({ entryDate, ...fields }, config);
}

async function sendCustomMeasurement(
  row: OutboxRow,
  config: Config
): Promise<void> {
  const { entryDate, value, source, expectedUnit, entryId, category, ...rest } =
    row.payload as CustomMeasurementPayload;
  let { categoryId } = rest;
  if (categoryId.startsWith(NEW_CATEGORY_PREFIX)) {
    if (value !== null) {
      if (!category) return;
      categoryId = await ensureCustomCategory(category, config);
    } else {
      // An earlier try may have added the category and the value, so look for
      // it. One that was never added has nothing to remove.
      const name = categoryId.slice(NEW_CATEGORY_PREFIX.length);
      const stored = (await fetchCustomCategories(config)).find(
        (known) => known.name === name
      );
      if (!stored) return;
      categoryId = String(stored.id);
    }
  }
  if (value !== null) {
    await saveCustomMeasurement(
      {
        category_id: categoryId,
        value,
        entry_date: entryDate,
        ...(source && { source }),
        ...(expectedUnit !== undefined && { expected_unit: expectedUnit }),
      },
      config
    );
    return;
  }
  const ids = entryId
    ? [entryId]
    : (await fetchCustomMeasurementsByDate(entryDate, false, config))
        .filter(
          (entry) =>
            entry.category_id === categoryId &&
            (entry.source ?? 'manual') === 'manual'
        )
        .map((entry) => entry.id);
  for (const id of ids) {
    await removeIfThere(() => deleteCustomMeasurement(id, config));
  }
}

/** See the dose rules in `agent-docs/offline.md`. */
async function sendDose(row: OutboxRow, config: Config): Promise<SendResult> {
  const dose = row.payload as DosePayload;
  return withDoseLock(
    [dose.medicationId],
    dose.entryDate,
    async (): Promise<SendResult> => {
      const medications = await listMedications({
        activeOnly: false,
        serverConfig: config,
      });
      const entries = await listEntries({
        fromDate: dose.entryDate,
        toDate: dose.entryDate,
        medicationId: dose.medicationId,
        serverConfig: config,
      });
      const entry = doseEntryLookup(
        medications,
        entries,
        dose.entryDate,
        getDeviceTimezone()
      )(dose.medicationId, dose.scheduleId);

      if (!entry) {
        // A tap that observed a row must not fabricate a different outcome
        // when that row is gone: the online guarded tap answers 404 and the
        // slot stays as stored. A forced overwrite still creates.
        if (dose.seenEntryId && dose.status && !dose.force) {
          return { outcome: 'conflict' };
        }
        if (dose.status) {
          await createEntry(
            {
              medication_id: dose.medicationId,
              schedule_id: dose.scheduleId,
              status: dose.status,
              entry_date: dose.entryDate,
              taken_at: dose.takenAt ?? undefined,
              ...(dose.notes !== undefined && { notes: dose.notes }),
              client_id: dose.clientId,
            },
            config
          );
        }
        return { outcome: 'synced' };
      }

      const ours =
        entry.client_id === dose.clientId || entry.id === dose.seenEntryId;
      if (!ours && !dose.force) {
        // Logged elsewhere the same way: nothing to add.
        return entry.status === dose.status
          ? { outcome: 'synced' }
          : { outcome: 'conflict' };
      }
      // The requested state already holds - e.g. the PUT committed but its
      // answer was lost, so the tap was queued after the fact. Nothing to
      // change and no stored decision to conflict with: a no-op success,
      // not a conflict the person has to resolve.
      if (
        dose.status &&
        entry.status === dose.status &&
        entry.schedule_id === dose.scheduleId &&
        (dose.notes === undefined || entry.notes === dose.notes)
      ) {
        return { outcome: 'synced' };
      }
      // A tap that observed the row's state transitions it only while that
      // state still holds: a decision stored in between (e.g. skipped on
      // another device) is newer and stands - the same answer the online
      // guarded tap gets from the server's 409. A row queued by an older
      // build names the entry it saw without its status: with nothing to
      // compare, the replay conflicts for the person to decide rather than
      // overwriting. A forced overwrite is the person's explicit choice and
      // passes through.
      if (
        !dose.force &&
        dose.status &&
        dose.seenEntryId &&
        (dose.seenStatus === undefined || entry.status !== dose.seenStatus)
      ) {
        return { outcome: 'conflict' };
      }
      // The schedule observed at tap time is compared before the write: a
      // row cleared or claimed between the tap and this replay moved the
      // ground the guard was made against, and the online tap would have
      // answered 409 instead of re-attaching over the change.
      if (
        !dose.force &&
        dose.status &&
        dose.seenScheduleId !== undefined &&
        entry.schedule_id !== dose.seenScheduleId
      ) {
        return { outcome: 'conflict' };
      }
      if (!dose.status) {
        await removeIfThere(() => deleteEntry(entry.id, config));
      } else if (
        entry.status !== dose.status ||
        entry.schedule_id !== dose.scheduleId ||
        dose.notes !== undefined
      ) {
        await updateEntry(
          entry.id,
          {
            schedule_id: dose.scheduleId,
            status: dose.status,
            taken_at: dose.takenAt ?? undefined,
            ...(dose.notes !== undefined && { notes: dose.notes }),
            // Commit-time preconditions mirror the online guarded tap: the
            // server rechecks the observed state, so a decision committed
            // between this read and the write conflicts instead of
            // overwriting. A forced overwrite carries no guard - the
            // person chose this phone's version knowing the clash.
            ...(dose.seenStatus !== undefined &&
              !dose.force && {
                expected_status: dose.seenStatus,
                expected_entry_date: dose.entryDate,
                expected_schedule_id: entry.schedule_id,
              }),
          },
          config
        );
      }
      return { outcome: 'synced' };
    }
  );
}

interface EntryOps<C, P> {
  create: (
    body: C,
    clientId: string,
    config: Config
  ) => Promise<{ id: string }>;
  patch?: (id: string, patch: P, config: Config) => Promise<unknown>;
  remove: (id: string, config: Config) => Promise<unknown>;
  end?: (
    id: string,
    body: NonNullable<EntryPayload<C, P>['end']>,
    config: Config
  ) => Promise<unknown>;
  /** After everything was accepted, with the entry's server id. */
  after?: (
    id: string,
    payload: EntryPayload<C, P>,
    config: Config,
    /** `accountGeneration()` from before the first request. */
    startedUnder: number
  ) => Promise<void>;
}

/**
 * A waiting log and what was done to it since. A create whose reply was lost
 * is repeated under the same key, which answers with the stored entry, so the
 * later change or removal reaches it.
 */
export function sendEntry<C, P>(ops: EntryOps<C, P>) {
  return async (row: OutboxRow, config: Config): Promise<void> => {
    const payload = row.payload as EntryPayload<C, P>;
    const startedUnder = accountGeneration();
    let id = row.entityId;
    if (payload.create) {
      id = (await ops.create(payload.create, row.entityId, config)).id;
    }
    if (payload.deleted) {
      await removeIfThere(() => ops.remove(id, config));
    } else {
      if (payload.patch) await ops.patch?.(id, payload.patch, config);
      if (payload.end) await ops.end?.(id, payload.end, config);
    }
    await ops.after?.(id, payload, config, startedUnder);
  };
}

const sendMood = sendEntry<
  NonNullable<MoodPayload['create']>,
  NonNullable<MoodPayload['patch']>
>({
  create: (body, clientId, config) =>
    createMoodCheckin({ ...body, client_id: clientId }, config),
  patch: updateMoodCheckin,
  remove: deleteMoodCheckin,
});

const sendJournal = sendEntry<
  NonNullable<JournalPayload['create']>,
  NonNullable<JournalPayload['patch']>
>({
  create: (body, clientId, config) =>
    createJournalEntry({ ...body, client_id: clientId }, config),
  patch: updateJournalEntry,
  remove: deleteJournalEntry,
});

const sendPrnDose = sendEntry<
  NonNullable<PrnDosePayload['create']>,
  NonNullable<PrnDosePayload['patch']>
>({
  create: (body, clientId, config) =>
    createEntry({ ...body, client_id: clientId }, config),
  patch: updateEntry,
  remove: deleteEntry,
});

const sendInjection = sendEntry<
  NonNullable<InjectionPayload['create']>,
  NonNullable<InjectionPayload['patch']>
>({
  create: (body, clientId, config) =>
    logInjection({ ...body, client_id: clientId }, config),
  patch: updateInjection,
  remove: deleteInjection,
});

const sendBowel = sendEntry<
  NonNullable<BowelPayload['create']>,
  NonNullable<BowelPayload['patch']>
>({
  create: (body, clientId, config) =>
    createBowelMovement({ ...body, client_id: clientId }, config),
  patch: updateBowelMovement,
  remove: deleteBowelMovement,
});

const sendSymptom = sendEntry<
  NonNullable<SymptomPayload['create']>,
  NonNullable<SymptomPayload['patch']>
>({
  create: async ({ definition, ...body }, clientId, config) => {
    let definitionId = body.symptom_id;
    if (definition) {
      // A saved one of this name is used as it is, never written over.
      const name = definition.name.trim().toLowerCase();
      const saved = (await fetchSymptomDefinitions(config)).find(
        (item) => item.name.trim().toLowerCase() === name
      );
      definitionId = (
        saved ?? (await saveSymptomDefinition(definition, config))
      ).id;
    }
    return logSymptomEntry(
      { ...body, symptom_id: definitionId, client_id: clientId },
      config
    );
  },
  patch: patchSymptomEntry,
  end: endSymptomEpisode,
  remove: deleteSymptomEntry,
  after: async (id, payload, config, startedUnder) => {
    if (payload.deleted || payload.end || payload.patch?.ended_at) {
      await cancelOngoingEpisodeNudge(id);
      return;
    }
    const started = payload.create?.started_at;
    // The nudge names the symptom: none for an account no longer signed in.
    if (
      started &&
      !payload.create?.ended_at &&
      config &&
      accountGeneration() === startedUnder
    ) {
      const name = payload.display?.symptom_name_snapshot;
      void scheduleOngoingEpisodeNudge(
        id,
        typeof name === 'string' ? name : 'Symptom',
        started,
        { serverId: config.id }
      );
    }
  },
});

async function sendSymptomFree(row: OutboxRow, config: Config): Promise<void> {
  const { entryDate, free } = row.payload as SymptomFreePayload;
  if (free) await markSymptomFreeDay(entryDate, config);
  else await removeIfThere(() => unmarkSymptomFreeDay(entryDate, config));
}

function invalidate(...queryKeys: (readonly unknown[])[]): void {
  for (const queryKey of queryKeys) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

const refreshMedications = () => invalidateMedicationEntryCaches(queryClient);

const refreshSymptoms = () =>
  invalidate(
    symptomEntriesRootQueryKey,
    symptomOngoingQueryKey,
    symptomDefinitionsQueryKey,
    ['symptoms', 'entry'],
    symptomFreeDaysRootQueryKey,
    ['cycleInsights']
  );

/** Makes the queued health logs sendable. Called once at app start. */
export function registerWellnessHandlers(): void {
  register(BOWEL_LOG, sendBowel, () => invalidate(bowelTrackingQueryKeyRoot));
  register(CHECK_IN_UPSERT, sendCheckIn, (row) => {
    if (!row.entryDate) return;
    invalidate(
      measurementsQueryKey(row.entryDate),
      latestMeasurementsOnOrBeforeRootQueryKey,
      goalWeightPlanQueryKey
    );
    refreshHealthSyncCache(queryClient);
  });
  register(CUSTOM_MEASUREMENT_SET, sendCustomMeasurement, (row) => {
    if (!row.entryDate) return;
    invalidate(
      customMeasurementsByDateQueryKey(row.entryDate),
      latestManualCustomEntriesRootQueryKey
    );
    refreshHealthSyncCache(queryClient);
  });
  register(MOOD_LOG, sendMood, () => invalidate(moodEntriesRootQueryKey));
  register(JOURNAL_LOG, sendJournal, () => invalidate(journalRootQueryKey));
  register(MEDICATION_DOSE_SET, sendDose, refreshMedications);
  register(MEDICATION_PRN_LOG, sendPrnDose, refreshMedications);
  register(INJECTION_LOG, sendInjection, refreshMedications);
  register(SYMPTOM_LOG, sendSymptom, refreshSymptoms);
  register(SYMPTOM_FREE_SET, sendSymptomFree, refreshSymptoms);
  registerMedicationSetupHandlers(refreshMedications);
}
