import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import Toast from 'react-native-toast-message';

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

/**
 * Dose-logging actions shared by every surface that acts on dose slots.
 *
 * Semantics: repeating the same action undoes the log instead of
 * re-creating it; acting on a slot that already has a schedule-less
 * (web-logged) entry re-attributes that entry to the slot via update
 * rather than creating a duplicate. All actions show their own success
 * and error toasts.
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
  const createEntryMutation = useCreateMedicationEntry();
  const updateEntryMutation = useUpdateMedicationEntry();
  const deleteEntryMutation = useDeleteMedicationEntry();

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
        deleteEntryMutation.mutate(existing, {
          onSuccess: () => Toast.show({ type: 'info', text1: undoneMessage }),
          onError: (error) =>
            showEntryError(
              t('medications.dose.failedUnmark', {
                defaultValue: 'Failed to unmark {{name}}',
                name: due.medication.name,
              }),
              error
            ),
        });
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
      const showLoggedToast = () =>
        Toast.show({
          type: isTaken ? 'success' : 'info',
          text1: loggedMessage,
        });

      if (existing) {
        // Re-attributes schedule-less (web-logged) entries to the slot being
        // acted on; taken_at records when the current status was set.
        updateEntryMutation.mutate(
          {
            id: existing.id,
            entry: existing,
            body: {
              schedule_id: due.schedule.id,
              status,
              taken_at: new Date().toISOString(),
            },
          },
          {
            onSuccess: showLoggedToast,
            onError: (error) =>
              showEntryError(
                t('medications.dose.failedUpdate', {
                  defaultValue: 'Failed to update {{name}}',
                  name: due.medication.name,
                }),
                error
              ),
          }
        );
      } else {
        createEntryMutation.mutate(
          {
            medication_id: due.medication.id,
            schedule_id: due.schedule.id,
            status,
            entry_date: selectedDate,
            taken_at: isTaken ? new Date().toISOString() : undefined,
            name: due.medication.name,
          },
          {
            onSuccess: showLoggedToast,
            onError: (error) =>
              showEntryError(
                t('medications.dose.failedLog', {
                  defaultValue: 'Failed to log {{name}}',
                  name: due.medication.name,
                }),
                error
              ),
          }
        );
      }
    },
    [
      entryForDue,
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
      const existing = entryForDue(due);
      if (existing) {
        deleteEntryMutation.mutate(existing, {
          onError: (error) =>
            showEntryError(
              t('medications.dose.failedUnmark', {
                defaultValue: 'Failed to unmark {{name}}',
                name: due.medication.name,
              }),
              error
            ),
        });
        return;
      }
      logDose(due, 'taken');
    },
    [entryForDue, deleteEntryMutation, logDose, showEntryError, t]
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

  return { entryForDue, logDose, toggleTaken, logPrn };
}
