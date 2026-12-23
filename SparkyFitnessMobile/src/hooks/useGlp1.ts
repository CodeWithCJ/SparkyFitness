import { useMemo, useRef } from 'react';
import { accountGeneration } from '../offline/accountGeneration';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  addPen,
  addTitrationStep,
  changePen,
  changeTitrationStep,
  removePen,
  removeTitrationStep,
  type PenBody,
} from '../offline/medicationSetup';
import { useKeptOnPhone } from '../offline/savedOnPhoneToast';
import { saveScore } from '../offline/wellnessWrites';
import {
  addInjection,
  changeInjection,
  readInjections,
  readPens,
  readSerumCurve,
  readSiteSuggestion,
  readTitration,
  removeInjection,
} from '../offline/medicationOffline';
import {
  glp1PensQueryKey,
  glp1InjectionsQueryKey,
  glp1TitrationQueryKey,
  glp1SerumCurveQueryKey,
  glp1SiteSuggestionQueryKey,
  customCategoriesQueryKey,
  customMeasurementsByDateQueryKey,
  latestManualCustomEntriesRootQueryKey,
} from './queryKeys';
import {
  useCustomCategories,
  useCustomMeasurementsByDate,
} from './useCustomMeasurements';
import { invalidateMedicationEntryCaches } from './invalidateMedicationEntryCaches';
import { refreshHealthSyncCache } from './refreshHealthSyncCache';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import {
  GLP1_CHECKIN_METRICS,
  GLP1_CHECKIN_DEFAULT,
  type Glp1CheckInMetricKey,
} from '../utils/glp1';
import type { CustomCategory } from '../types/customMeasurements';
import type {
  LogInjectionInput,
  UpdateInjectionInput,
  TitrationStep,
  UpdateTitrationStepInput,
} from '@workspace/shared';

export function useMedicationPens(medicationId: string) {
  const query = useQuery({
    queryKey: glp1PensQueryKey(medicationId),
    queryFn: () => readPens(medicationId),
    enabled: !!medicationId,
  });
  useRefetchOnFocus(query.refetch, !!medicationId);
  return query;
}

export function useInjections(medicationId: string) {
  const query = useQuery({
    queryKey: glp1InjectionsQueryKey(medicationId),
    queryFn: () => readInjections(medicationId),
    enabled: !!medicationId,
  });
  useRefetchOnFocus(query.refetch, !!medicationId);
  return query;
}

export function useTitrationSteps(medicationId: string) {
  const query = useQuery({
    queryKey: glp1TitrationQueryKey(medicationId),
    queryFn: () => readTitration(medicationId),
    enabled: !!medicationId,
  });
  useRefetchOnFocus(query.refetch, !!medicationId);
  return query;
}

export function useSerumCurve(medicationId: string) {
  return useQuery({
    queryKey: glp1SerumCurveQueryKey(medicationId),
    queryFn: () => readSerumCurve(medicationId),
    enabled: !!medicationId,
  });
}

export function useSiteSuggestion(medicationId: string) {
  return useQuery({
    queryKey: glp1SiteSuggestionQueryKey(medicationId),
    queryFn: () => readSiteSuggestion(medicationId),
    enabled: !!medicationId,
  });
}

export function useLogInjection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, ...body }: LogInjectionInput & { name?: string }) =>
      addInjection(body, name),
    onSuccess: () => invalidateMedicationEntryCaches(queryClient),
  });
}

export function useUpdateInjection() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateInjectionInput }) =>
      changeInjection(id, body),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useDeleteInjection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => removeInjection(id),
    // Deleting credits the dose back to its pen, so the pens refresh as well;
    // they sit under the medications root with everything else.
    onSuccess: () => invalidateMedicationEntryCaches(queryClient),
  });
}

export function useCreatePen() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: ({
      medicationId,
      body,
    }: {
      medicationId: string;
      body: PenBody;
    }) => addPen(medicationId, body),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useUpdatePen() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: ({
      id,
      medicationId,
      body,
    }: {
      id: string;
      medicationId: string;
      body: PenBody;
    }) => changePen(id, medicationId, body),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useDeletePen() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: ({ id, medicationId }: { id: string; medicationId: string }) =>
      removePen(id, medicationId),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useCreateTitrationStep() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: ({
      medicationId,
      body,
    }: {
      medicationId: string;
      body: UpdateTitrationStepInput & { dose_mg: number };
    }) => addTitrationStep(medicationId, body),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useUpdateTitrationStep() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: ({
      id,
      medicationId,
      body,
    }: {
      id: string;
      medicationId: string;
      body: UpdateTitrationStepInput;
    }) => changeTitrationStep(id, medicationId, body),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

export function useDeleteTitrationStep() {
  const queryClient = useQueryClient();
  const kept = useKeptOnPhone();
  return useMutation({
    mutationFn: (step: Pick<TitrationStep, 'id' | 'medication_id'>) =>
      removeTitrationStep(step.id, step.medication_id),
    onMutate: kept.onMutate,
    onSuccess: (_data, _variables, context) => {
      kept.onSuccess(context);
      invalidateMedicationEntryCaches(queryClient);
    },
  });
}

/**
 * GLP-1 daily check-in. The four metrics are stored as `GLP *` daily custom
 * measurement categories (the same ones web writes), so they also show in
 * Check-in and Reports. A category is created on first save when missing.
 */
export function useGlp1CheckIn(date: string) {
  const queryClient = useQueryClient();
  const categoriesQuery = useCustomCategories();
  const entriesQuery = useCustomMeasurementsByDate(date);

  const loadedValues = useMemo(() => {
    const values = {} as Record<Glp1CheckInMetricKey, number>;
    for (const metric of GLP1_CHECKIN_METRICS) {
      const category = categoriesQuery.data?.find(
        (c) => c.name === metric.categoryName
      );
      const entry = category
        ? entriesQuery.data?.find(
            (e) => String(e.category_id) === String(category.id)
          )
        : undefined;
      const parsed = entry ? Number(entry.value) : NaN;
      values[metric.key] = Number.isFinite(parsed)
        ? parsed
        : GLP1_CHECKIN_DEFAULT;
    }
    return values;
  }, [categoriesQuery.data, entriesQuery.data]);

  const hasSavedValues = useMemo(
    () =>
      GLP1_CHECKIN_METRICS.some((metric) => {
        const category = categoriesQuery.data?.find(
          (c) => c.name === metric.categoryName
        );
        return (
          !!category &&
          !!entriesQuery.data?.some(
            (e) => String(e.category_id) === String(category.id)
          )
        );
      }),
    [categoriesQuery.data, entriesQuery.data]
  );

  // IDs added by a save that then failed. The categories query still has the
  // older list until it refetches, and an older server would add them again.
  // Kept per account: another one's ids mean nothing to the server.
  const createdCategories = useRef({
    account: accountGeneration(),
    ids: new Map<string, string>(),
  });

  const kept = useKeptOnPhone();
  const save = useMutation({
    mutationFn: async (values: Record<Glp1CheckInMetricKey, number>) => {
      // Sequential on purpose: two parallel first saves could each create the
      // same category.
      const known = queryClient.getQueryData<CustomCategory[]>(
        customCategoriesQueryKey
      );
      // One account for every metric: a switch partway stops the rest.
      const startedUnder = accountGeneration();
      if (createdCategories.current.account !== startedUnder) {
        createdCategories.current = { account: startedUnder, ids: new Map() };
      }
      const createdIds = createdCategories.current.ids;
      for (const metric of GLP1_CHECKIN_METRICS) {
        await saveScore({
          startedUnder,
          entryDate: date,
          categoryId:
            createdIds.get(metric.categoryName) ??
            known?.find((c) => c.name === metric.categoryName)?.id,
          onCategory: (id) => createdIds.set(metric.categoryName, id),
          category: {
            name: metric.categoryName,
            display_name: metric.defaultLabel,
            measurement_type: 'score (0–10)',
            frequency: 'Daily',
            data_type: 'numeric',
          },
          value: String(values[metric.key]),
        });
      }
    },
    onMutate: kept.onMutate,
    onSuccess: (_data, _values, context) => {
      kept.onSuccess(context);
      void queryClient.invalidateQueries({
        queryKey: customMeasurementsByDateQueryKey(date),
      });
      void queryClient.invalidateQueries({
        queryKey: latestManualCustomEntriesRootQueryKey,
      });
      refreshHealthSyncCache(queryClient);
    },
    // A failure partway through has already created categories. Invalidate
    // here, not only on success, so the next save sees them once the refetch
    // lands. The ref above covers the gap before that refetch returns.
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: customCategoriesQueryKey,
      });
    },
  });

  return {
    loadedValues,
    hasSavedValues,
    isLoading: categoriesQuery.isLoading || entriesQuery.isLoading,
    save,
  };
}
