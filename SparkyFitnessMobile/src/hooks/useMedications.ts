import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import Toast from 'react-native-toast-message';

import { doseSlotKey } from '@workspace/shared';

import {
  addMedication,
  addSchedule,
  changeMedication,
  changeSchedule,
  removeMedication,
  removeSchedule,
  saveStock,
  type CatalogNames,
  type MedicationCreate,
} from '../offline/medicationSetup';
import { useKeptOnPhone } from '../offline/savedOnPhoneToast';
import {
  changeEntry,
  logEntry,
  readMedication,
  readMedicationEntries,
  readMedications,
  removeEntry,
} from '../offline/medicationOffline';
import {
  medicationsRootQueryKey,
  medicationsListQueryKey,
  medicationDetailQueryKey,
  medicationEntriesQueryKey,
  medicationEntriesRootQueryKey,
} from './queryKeys';
import { invalidateMedicationEntryCaches } from './invalidateMedicationEntryCaches';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { doseEntryLookup, type DueDose } from '../utils/medications';
import { useDeviceTimezone } from './useDeviceClock';
import { addLog } from '../services/LogService';
import type {
  UpdateMedicationInput,
  UpdateMedicationStockInput,
  CreateMedicationEntryInput,
  UpdateMedicationEntryInput,
  CreateScheduleInput,
  UpdateScheduleInput,
  Medication,
  MedicationDetail,
  MedicationEntry,
} from '@workspace/shared';

interface QueryOptions {
  enabled?: boolean;
}

interface EntriesQueryOptions extends QueryOptions {
  /** Keep the previous filter's entries on screen while a new range loads. */
  keepPrevious?: boolean;
}

export function useMedications(opts?: { activeOnly?: boolean } & QueryOptions) {
  const { enabled, ...filters } = opts ?? {};
  const query = useQuery({
    queryKey: medicationsListQueryKey(filters),
    queryFn: () => readMedications(filters),
    enabled: enabled ?? true,
  });
  useRefetchOnFocus(query.refetch, enabled ?? true);
  return query;
}

export function useMedicationDetail(id: string, options?: QueryOptions) {
  const query = useQuery({
    queryKey: medicationDetailQueryKey(id),
    queryFn: () => readMedication(id),
    enabled: options?.enabled ?? true,
  });
  useRefetchOnFocus(query.refetch, options?.enabled ?? true);
  return query;
}

export function useMedicationEntries(
  opts?: {
    fromDate?: string;
    toDate?: string;
    medicationId?: string;
  } & EntriesQueryOptions
) {
  const { enabled, keepPrevious, ...filters } = opts ?? {};
  const query = useQuery({
    queryKey: medicationEntriesQueryKey(filters),
    queryFn: () => readMedicationEntries(filters),
    enabled: enabled ?? true,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  });
  useRefetchOnFocus(query.refetch, enabled ?? true);
  return query;
}

export function useCreateMedication() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: (body: MedicationCreate) => addMedication(body),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      queryClient.invalidateQueries({ queryKey: medicationsRootQueryKey });
    },
  });
}

export function useUpdateMedication() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    onMutate: kept.onMutate,
    mutationFn: ({
      id,
      body,
      catalog,
    }: {
      id: string;
      body: UpdateMedicationInput;
      /** Catalog nutrients still to set up, when the server was not reached. */
      catalog?: CatalogNames;
    }) => changeMedication(id, body, catalog),
    onSuccess: (_data, variables, context) => {
      kept.onSuccess(context);
      queryClient.invalidateQueries({ queryKey: medicationsRootQueryKey });
      queryClient.invalidateQueries({
        queryKey: medicationDetailQueryKey(variables.id),
      });
    },
  });
}

export function useUpdateMedicationStock() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    onMutate: kept.onMutate,
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: UpdateMedicationStockInput;
    }) => saveStock(id, body),
    // Also after a failure: the change may have been saved and only the answer
    // lost, so show the current amount before it is sent again.
    onSuccess: (_data, _variables, context) => kept.onSuccess(context),
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: medicationsRootQueryKey });
      queryClient.invalidateQueries({
        queryKey: medicationDetailQueryKey(variables.id),
      });
    },
  });
}

export function useDeleteMedication() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    onMutate: kept.onMutate,
    mutationFn: (id: string) => removeMedication(id),
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      queryClient.invalidateQueries({ queryKey: medicationsRootQueryKey });
    },
  });
}

export function useCreateMedicationSchedule() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    onMutate: kept.onMutate,
    mutationFn: ({
      medicationId,
      body,
    }: {
      medicationId: string;
      body: CreateScheduleInput;
    }) => addSchedule(medicationId, body),
    onSuccess: (_data, variables, context) => {
      kept.onSuccess(context);
      queryClient.invalidateQueries({ queryKey: medicationsRootQueryKey });
      queryClient.invalidateQueries({
        queryKey: medicationDetailQueryKey(variables.medicationId),
      });
    },
  });
}

export function useUpdateMedicationSchedule() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    onMutate: kept.onMutate,
    mutationFn: ({
      id,
      medicationId,
      body,
    }: {
      id: string;
      medicationId: string;
      body: UpdateScheduleInput;
    }) => changeSchedule(id, medicationId, body),
    onSuccess: (_data, variables, context) => {
      kept.onSuccess(context);
      queryClient.invalidateQueries({ queryKey: medicationsRootQueryKey });
      queryClient.invalidateQueries({
        queryKey: medicationDetailQueryKey(variables.medicationId),
      });
    },
  });
}

export function useDeleteMedicationSchedule() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    onMutate: kept.onMutate,
    mutationFn: ({ id, medicationId }: { id: string; medicationId: string }) =>
      removeSchedule(id, medicationId),
    onSuccess: (_data, variables, context) => {
      kept.onSuccess(context);
      queryClient.invalidateQueries({ queryKey: medicationsRootQueryKey });
      queryClient.invalidateQueries({
        queryKey: medicationDetailQueryKey(variables.medicationId),
      });
    },
  });
}

export function useCreateMedicationEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      name,
      ...body
    }: CreateMedicationEntryInput & { name?: string }) => logEntry(body, name),
    onSuccess: () => {
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useUpdateMedicationEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body,
      entry,
    }: {
      id: string;
      body: UpdateMedicationEntryInput;
      /** What is shown, so a slot's change can be kept with no connection. */
      entry?: MedicationEntry;
    }) => changeEntry(id, body, entry),
    onSuccess: () => {
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useDeleteMedicationEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entry: MedicationEntry) => removeEntry(entry),
    onSuccess: () => {
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

// Per-slot write lock shared by every mounted useLogDose instance: the
// Dashboard card, the Adherence screen and the Detail screen each mount the
// hook, and a slot written on one surface must stay inert to the others until
// that write has reconciled. The Set is the synchronous truth (two taps in
// the same tick must not both pass the check); the snapshot feeds
// useSyncExternalStore so every instance re-renders when it changes.
const inFlightSlotKeys = new Set<string>();
let inFlightSlotSnapshot: ReadonlySet<string> = new Set();
const inFlightSlotListeners = new Set<() => void>();

function emitInFlightSlotChange() {
  inFlightSlotSnapshot = new Set(inFlightSlotKeys);
  inFlightSlotListeners.forEach((listener) => listener());
}

function markSlotsInFlight(keys: readonly string[]) {
  if (keys.length === 0) return;
  keys.forEach((key) => inFlightSlotKeys.add(key));
  emitInFlightSlotChange();
}

function clearSlotsInFlight(keys: readonly string[]) {
  keys.forEach((key) => inFlightSlotKeys.delete(key));
  emitInFlightSlotChange();
}

function subscribeInFlightSlots(listener: () => void) {
  inFlightSlotListeners.add(listener);
  return () => {
    inFlightSlotListeners.delete(listener);
  };
}

function getInFlightSlotSnapshot() {
  return inFlightSlotSnapshot;
}

// Date-scoped: the same medication+schedule on two different selected days
// are two different slots (the Dashboard shows today while the Adherence
// screen can show a past day), and a write for one day must not inert the
// other.
const slotKeyOf = (selectedDate: string, due: DueDose) =>
  `${selectedDate}|${doseSlotKey(due.medication.id, due.schedule.id)}`;

/**
 * Dose-logging actions shared by every surface that acts on dose slots.
 *
 * Semantics: repeating the same action undoes the log instead of
 * re-creating it; acting on a slot that already has a schedule-less
 * (web-logged) entry re-attributes that entry to the slot via update
 * rather than creating a duplicate. All actions show their own success
 * and error toasts.
 *
 * Every action shares one per-slot write lock: a slot being written by any
 * action (batch or individual) is inert to the others until that write has
 * reconciled, so two surfaces can never create or update the same dose at
 * the same time. The batch additionally refuses to act while the entry
 * snapshot is unknown, states the status it observed as a server-side
 * precondition for each update, and reconciles the snapshot before its
 * slots become actionable again.
 *
 * `entries` must cover `selectedDate` for the medications being acted on, and
 * `medications` must hold those medications: a dose logged without a slot is
 * matched to one slot among them (see `doseEntryLookup`).
 */
export function useLogDose(
  selectedDate: string,
  entries: MedicationEntry[] | undefined,
  medications: readonly MedicationDetail[] | undefined
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const createEntryMutation = useCreateMedicationEntry();
  const updateEntryMutation = useUpdateMedicationEntry();
  const deleteEntryMutation = useDeleteMedicationEntry();

  const inFlightSlots = useSyncExternalStore(
    subscribeInFlightSlots,
    getInFlightSlotSnapshot
  );
  const isSlotInFlight = useCallback(
    (due: DueDose) => inFlightSlots.has(slotKeyOf(selectedDate, due)),
    [inFlightSlots, selectedDate]
  );
  // Release a slot only after the entries refetch has reconciled committed
  // writes, so the next action cannot act on a stale pending snapshot.
  const reconcileAndRelease = useCallback(
    async (keys: readonly string[]) => {
      try {
        await queryClient.invalidateQueries({
          queryKey: medicationEntriesRootQueryKey,
        });
      } catch {
        // A failed refetch must not wedge the slot; the next focus or user
        // action reconciles the snapshot.
      }
      clearSlotsInFlight(keys);
    },
    [queryClient]
  );

  // The timezone decides which slot a dose logged without one fills, so a change
  // of it (travel, an automatic switch) must recompute the match.
  const timezone = useDeviceTimezone();
  const lookup = useMemo(
    () => doseEntryLookup(medications, entries, selectedDate, timezone),
    [medications, entries, selectedDate, timezone]
  );
  const entryForDue = useCallback(
    (due: DueDose) => lookup(due.medication.id, due.schedule.id),
    [lookup]
  );

  const showEntryError = useCallback((message: string, error: Error) => {
    addLog(`${message}: ${error.message}`, 'ERROR');
    Toast.show({ type: 'error', text1: message });
  }, []);

  const logDose = useCallback(
    (due: DueDose, status: 'taken' | 'skipped') => {
      const slotKey = slotKeyOf(selectedDate, due);
      // A batch (or another action, on any mounted surface) is writing this
      // slot: its decision wins, this tap is dropped instead of racing it.
      if (inFlightSlotKeys.has(slotKey)) return;
      const isTaken = status === 'taken';
      const existing = entryForDue(due);

      // Repeating the same action undoes the log instead of re-creating it.
      const undone = isTaken
        ? existing?.status === 'taken' || existing?.status === 'prn_taken'
        : existing?.status === 'skipped';
      const undoneMessage = isTaken
        ? t('medications.dose.unmarked', {
            defaultValue: '{{name}} unmarked',
            name: due.medication.name,
          })
        : t('medications.dose.unskipped', {
            defaultValue: '{{name}} unskipped',
            name: due.medication.name,
          });
      if (existing && undone) {
        markSlotsInFlight([slotKey]);
        // mutateAsync settles per invocation even if the component unmounts
        // or a second action starts on the same mutation observer, so the
        // slot lock always releases - after reconciliation. removeEntry
        // takes the row itself: the offline queue replays the dose from it.
        deleteEntryMutation
          .mutateAsync(existing)
          .then(() => Toast.show({ type: 'info', text1: undoneMessage }))
          .catch((error) => {
            // 404: another surface already removed this dose. The slot is
            // already unmarked - the state this tap asked for - and
            // reconciliation shows the stored truth.
            const statusCode = (error as { statusCode?: unknown })?.statusCode;
            if (statusCode === 404) return;
            showEntryError(
              t('medications.dose.failedUnmark', {
                defaultValue: 'Failed to unmark {{name}}',
                name: due.medication.name,
              }),
              error
            );
          })
          .finally(() => void reconcileAndRelease([slotKey]));
        return;
      }

      const loggedMessage = isTaken
        ? t('medications.dose.takenToast', {
            defaultValue: '{{name}} taken',
            name: due.medication.name,
          })
        : t('medications.dose.skippedToast', {
            defaultValue: '{{name}} skipped',
            name: due.medication.name,
          });

      if (existing) {
        // Re-attributes schedule-less (web-logged) entries to the slot being
        // acted on; taken_at records when the current status was set. The
        // observed status/day/slot travel as preconditions: a decision stored
        // in between (e.g. by a batch) makes this write a conflict instead of
        // an overwrite.
        markSlotsInFlight([slotKey]);
        updateEntryMutation
          .mutateAsync({
            id: existing.id,
            entry: existing,
            body: {
              schedule_id: due.schedule.id,
              status,
              taken_at: new Date().toISOString(),
              expected_status: existing.status,
              expected_entry_date: existing.entry_date,
              expected_schedule_id: existing.schedule_id,
            },
          })
          .then(() =>
            Toast.show({
              type: isTaken ? 'success' : 'info',
              text1: loggedMessage,
            })
          )
          .catch((error) => {
            // 409: another writer decided this dose first; 404: it is gone.
            // The slot is unchanged - reconciliation shows the stored truth.
            const statusCode = (error as { statusCode?: unknown })?.statusCode;
            if (statusCode === 409 || statusCode === 404) return;
            showEntryError(
              t('medications.dose.failedUpdate', {
                defaultValue: 'Failed to update {{name}}',
                name: due.medication.name,
              }),
              error
            );
          })
          .finally(() => void reconcileAndRelease([slotKey]));
      } else {
        markSlotsInFlight([slotKey]);
        createEntryMutation
          .mutateAsync({
            medication_id: due.medication.id,
            schedule_id: due.schedule.id,
            status,
            entry_date: selectedDate,
            taken_at: isTaken ? new Date().toISOString() : undefined,
            // The offline queue shows the queued dose by name when the
            // server was not reached.
            name: due.medication.name,
          })
          .then((created) => {
            // A replay returns the stored row unchanged when another writer
            // decided this slot first (e.g. skipped it): the requested
            // transition did not land, so do not claim success.
            if (created && created.status !== status) return;
            Toast.show({
              type: isTaken ? 'success' : 'info',
              text1: loggedMessage,
            });
          })
          .catch((error) =>
            showEntryError(
              t('medications.dose.failedLog', {
                defaultValue: 'Failed to log {{name}}',
                name: due.medication.name,
              }),
              error
            )
          )
          .finally(() => void reconcileAndRelease([slotKey]));
      }
    },
    [
      entryForDue,
      reconcileAndRelease,
      createEntryMutation,
      updateEntryMutation,
      deleteEntryMutation,
      selectedDate,
      showEntryError,
      t,
    ]
  );

  const toggleTaken = useCallback(
    (due: DueDose) => {
      const slotKey = slotKeyOf(selectedDate, due);
      if (inFlightSlotKeys.has(slotKey)) return;
      const existing = entryForDue(due);
      if (existing) {
        markSlotsInFlight([slotKey]);
        deleteEntryMutation
          .mutateAsync(existing)
          .catch((error) => {
            // 404: another surface already removed this dose. The slot is
            // already unmarked - the state this tap asked for - and
            // reconciliation shows the stored truth.
            const statusCode = (error as { statusCode?: unknown })?.statusCode;
            if (statusCode === 404) return;
            showEntryError(
              t('medications.dose.failedUnmark', {
                defaultValue: 'Failed to unmark {{name}}',
                name: due.medication.name,
              }),
              error
            );
          })
          .finally(() => void reconcileAndRelease([slotKey]));
        return;
      }
      logDose(due, 'taken');
    },
    [
      entryForDue,
      reconcileAndRelease,
      deleteEntryMutation,
      logDose,
      selectedDate,
      showEntryError,
      t,
    ]
  );

  /**
   * Batch-logs a group of dose slots in one user action (e.g. every
   * pending dose at a given time). Slots that already carry a terminal
   * entry (taken/skipped) are left untouched, and slots another action
   * is writing are left to that action. Resolves with the number of
   * slots changed; failures surface as a single error toast rather
   * than one per dose.
   */
  const logDosesBatch = useCallback(
    async (dues: DueDose[], status: 'taken' | 'skipped'): Promise<number> => {
      // An entry read that failed or never ran leaves the history unknown;
      // "pending" would be a guess, and guessing is how a decided slot gets
      // overwritten. Nothing is offered until the snapshot is known.
      if (entries === undefined) return 0;
      const actionable = dues.filter(
        (due) => !inFlightSlotKeys.has(slotKeyOf(selectedDate, due))
      );
      if (actionable.length === 0) return 0;
      const slotKeys = actionable.map((due) => slotKeyOf(selectedDate, due));
      markSlotsInFlight(slotKeys);
      let changed = 0;
      try {
        const now = new Date().toISOString();
        // `entryForDue` resolves each slot through the shared assignment
        // (`assignEntriesToDues`), which matches each entry to at most one
        // slot, so two slots in one batch can never claim the same entry; a
        // slot with no match creates a new entry instead.
        const results = await Promise.allSettled(
          actionable.map(async (due) => {
            const existing = entryForDue(due);
            if (
              existing &&
              (existing.status === 'taken' ||
                existing.status === 'prn_taken' ||
                existing.status === 'skipped')
            ) {
              return false;
            }
            if (existing) {
              try {
                // Re-attributes schedule-less (web-logged) entries to the
                // slot, mirroring the single-dose path. The observed
                // status/day/slot travel as preconditions: the server
                // rechecks them at commit time, so a decision recorded
                // between this read and the write - or a row moved to
                // another day or slot - makes the write a conflict, never
                // an overwrite.
                await updateEntryMutation.mutateAsync({
                  id: existing.id,
                  body: {
                    schedule_id: due.schedule.id,
                    status,
                    taken_at: status === 'taken' ? now : undefined,
                    expected_status: existing.status,
                    expected_entry_date: existing.entry_date,
                    expected_schedule_id: existing.schedule_id,
                  },
                });
              } catch (error) {
                // 409: another writer changed the row; 404: it is gone.
                // Either way the slot is unchanged, not a failed mark — the
                // stored decision stands and is never overwritten.
                const statusCode = (error as { statusCode?: unknown })
                  ?.statusCode;
                if (statusCode === 409 || statusCode === 404) return false;
                throw error;
              }
            } else {
              const created = await createEntryMutation.mutateAsync({
                medication_id: due.medication.id,
                schedule_id: due.schedule.id,
                status,
                entry_date: selectedDate,
                taken_at: status === 'taken' ? now : undefined,
                // The offline queue shows the queued dose by name when the
                // server was not reached, as the single-dose path does.
                name: due.medication.name,
              });
              // A replay returns the stored row unchanged when another
              // writer decided this slot first (e.g. skipped it): the
              // requested mark did not land, so do not count it.
              if (created && created.status !== status) return false;
            }
            return true;
          })
        );
        changed = results.filter(
          (r) => r.status === 'fulfilled' && r.value === true
        ).length;
        if (results.some((r) => r.status === 'rejected')) {
          const reason = (
            results.find(
              (r) => r.status === 'rejected'
            ) as PromiseRejectedResult
          ).reason;
          addLog(
            `Batch dose log failed: ${reason instanceof Error ? reason.message : String(reason)}`,
            'ERROR'
          );
          Toast.show({
            type: 'error',
            text1:
              status === 'taken'
                ? t('medications.timeGroups.takenFailed', {
                    defaultValue: 'Failed to mark some doses as taken',
                  })
                : t('medications.timeGroups.skippedFailed', {
                    defaultValue: 'Failed to mark some doses as skipped',
                  }),
          });
        } else if (changed > 0) {
          Toast.show({
            type: status === 'taken' ? 'success' : 'info',
            text1:
              status === 'taken'
                ? t('medications.timeGroups.takenToast', {
                    defaultValue: 'Marked {{count}} doses as taken',
                    defaultValue_one: 'Marked {{count}} dose as taken',
                    count: changed,
                  })
                : t('medications.timeGroups.skippedToast', {
                    defaultValue: 'Marked {{count}} doses as skipped',
                    defaultValue_one: 'Marked {{count}} dose as skipped',
                    count: changed,
                  }),
          });
        }
      } finally {
        // Reconcile before the slots become actionable again: a create that
        // committed but whose response was lost is now in the refetched
        // snapshot, so a retry cannot insert a second row for the slot.
        await reconcileAndRelease(slotKeys);
      }
      return changed;
    },
    [
      entries,
      entryForDue,
      reconcileAndRelease,
      createEntryMutation,
      updateEntryMutation,
      selectedDate,
      t,
    ]
  );

  // Unlike scheduled slots, a PRN log has no toggle surface to undo a
  // mis-tap, so the success toast itself is the undo affordance.
  const logPrn = useCallback(
    (med: Medication) => {
      createEntryMutation.mutate(
        {
          medication_id: med.id,
          status: 'prn_taken',
          entry_date: selectedDate,
          taken_at: new Date().toISOString(),
          name: med.name,
        },
        {
          onSuccess: (created) =>
            Toast.show({
              type: 'success',
              text1: t('medications.dose.logged', {
                defaultValue: '{{name}} logged',
                name: med.name,
              }),
              text2: t('medications.dose.tapUndo', {
                defaultValue: 'Tap to undo',
              }),
              props: {
                onPress: () => {
                  Toast.hide();
                  deleteEntryMutation.mutate(created, {
                    onSuccess: () =>
                      Toast.show({
                        type: 'info',
                        text1: t('medications.dose.removed', {
                          defaultValue: '{{name}} dose removed',
                          name: med.name,
                        }),
                      }),
                    onError: (error) =>
                      showEntryError(
                        t('medications.dose.failedRemoveDose', {
                          defaultValue: 'Failed to remove {{name}} dose',
                          name: med.name,
                        }),
                        error
                      ),
                  });
                },
              },
            }),
          onError: (error) =>
            showEntryError(
              t('medications.dose.failedLog', {
                defaultValue: 'Failed to log {{name}}',
                name: med.name,
              }),
              error
            ),
        }
      );
    },
    [createEntryMutation, deleteEntryMutation, selectedDate, showEntryError, t]
  );

  return {
    entryForDue,
    logDose,
    toggleTaken,
    logDosesBatch,
    logPrn,
    isSlotInFlight,
  };
}
