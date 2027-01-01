import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
  useQueries,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  assetKeys,
  exerciseEntryKeys,
  exerciseKeys,
} from '@/api/keys/exercises';
import {
  loadExercises,
  createExercise,
  updateExercise,
  deleteExercise,
  updateExerciseShareStatus,
  getExerciseDeletionImpact,
  updateExerciseEntriesSnapshot,
  importExercisesFromJson,
  importExerciseHistory,
  importFitFiles,
  getExerciseById,
  getBodyMapSvg,
  BODY_MAP_SVG_VERSION,
} from '@/api/Exercises/exerciseService';
import type { BodyFigure } from '@workspace/shared';
import type { HistoryImportEntry } from '@/types/exercises';
import i18n from '@/i18n';
import {
  getActivityDetails,
  getExerciseProgressData,
  fetchExerciseEntryById,
  getGroupedWorkoutSession,
} from '@/api/Exercises/exerciseEntryService';
import { ExerciseOwnershipFilter } from '@/types/exercises';
import type { ExerciseDeleteMode } from '@/types/exercises';
import { getComparisonDates } from '@/utils/reportUtil';
import { useMemo } from 'react';
import { useExerciseInvalidation } from '../useInvalidateKeys';

// --- Queries ---

export const useExercises = (
  searchTerm: string,
  categoryFilter: string,
  ownershipFilter: ExerciseOwnershipFilter,
  page: number,
  itemsPerPage: number,
  userId?: string,
  sortOrder: string = 'name:asc'
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: exerciseKeys.list(
      searchTerm,
      categoryFilter,
      ownershipFilter,
      page,
      itemsPerPage,
      sortOrder
    ),
    queryFn: () =>
      loadExercises(
        searchTerm,
        categoryFilter,
        ownershipFilter,
        page,
        itemsPerPage,
        sortOrder
      ),
    placeholderData: keepPreviousData,
    enabled: !!userId,
    meta: {
      errorMessage: t(
        'exercise.databaseManager.failedToLoadExercises',
        'Failed to load exercises'
      ),
    },
  });
};

export const exerciseDeletionImpactOptions = (exerciseId: string | null) => ({
  queryKey: exerciseId
    ? exerciseKeys.impact(exerciseId)
    : (['exercises', 'impact', 'disabled'] as const),
  queryFn: () => getExerciseDeletionImpact(exerciseId!),
  enabled: !!exerciseId,
  staleTime: 0,
  meta: {
    errorMessage: i18n.t(
      'hooks.useExercises.couldNotFetchDeletionImpact',
      'Could not fetch deletion impact. Please try again.'
    ),
  },
});
// --- Mutations ---

export const useCreateExerciseMutation = () => {
  const invalidateExercise = useExerciseInvalidation();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (payload: FormData) => createExercise(payload),
    onSuccess: () => {
      invalidateExercise();
    },
    meta: {
      successMessage: t('common.success', 'Success'),
      errorMessage: t('common.error', 'Error creating exercise'),
    },
  });
};

export const useUpdateExerciseMutation = () => {
  const queryClient = useQueryClient();
  const invalidateExercise = useExerciseInvalidation();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: FormData }) =>
      updateExercise(id, payload),
    onSuccess: (_data, variables) => {
      invalidateExercise();
      queryClient.invalidateQueries({
        queryKey: exerciseKeys.detail(variables.id),
      });
    },
    meta: {
      successMessage: t(
        'exercise.databaseManager.editSuccess',
        'Exercise edited successfully'
      ),
      errorMessage: t(
        'exercise.databaseManager.failedToEditExercise',
        'Failed to edit exercise'
      ),
    },
  });
};

export const useDeleteExerciseMutation = () => {
  const invalidateExercise = useExerciseInvalidation();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      id,
      mode = 'delete',
      clientDate,
    }: {
      id: string;
      mode?: ExerciseDeleteMode;
      clientDate?: string;
    }) => deleteExercise(id, mode, clientDate),
    onSuccess: () => {
      invalidateExercise();
    },
    meta: {
      errorMessage: t(
        'exercise.databaseManager.failedToDeleteExercise',
        'Failed to delete exercise.'
      ),
      successMessage: (data) => {
        const response = data as { message?: string; status?: string } | void;
        if (response && response.status === 'hidden') {
          return t(
            'exercise.databaseManager.hiddenSuccess',
            'Exercise hidden (marked as quick). Historical entries remain.'
          );
        }
        return t(
          'exercise.databaseManager.deleteSuccess',
          'Exercise deleted successfully.'
        );
      },
    },
  });
};

export const useUpdateExerciseShareStatusMutation = () => {
  const queryClient = useQueryClient();
  const invalidateExercise = useExerciseInvalidation();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      id,
      sharedWithPublic,
    }: {
      id: string;
      sharedWithPublic: boolean;
    }) => updateExerciseShareStatus(id, sharedWithPublic),
    onSuccess: (_data, variables) => {
      invalidateExercise();
      queryClient.invalidateQueries({
        queryKey: exerciseKeys.detail(variables.id),
      });
    },
    meta: {
      errorMessage: t(
        'exercise.databaseManager.failedToShareExercise',
        'Failed to share exercise'
      ),
      successMessage: (_data, variables) => {
        const typedVars = variables as {
          id: string;
          sharedWithPublic: boolean;
        };
        return t('exercise.databaseManager.shareStatusSuccess', {
          shareStatus: typedVars.sharedWithPublic ? 'shared' : 'unshared',
        });
      },
    },
  });
};

export const useUpdateExerciseEntriesSnapshotMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (exerciseId: string) =>
      updateExerciseEntriesSnapshot(exerciseId),
    onSuccess: () => {
      return queryClient.invalidateQueries({ queryKey: exerciseKeys.lists() });
    },
    meta: {
      successMessage: t(
        'exercise.databaseManager.syncSuccess',
        'Past diary entries have been updated.'
      ),
      errorMessage: t(
        'exercise.databaseManager.syncError',
        'Failed to update past diary entries.'
      ),
    },
  });
};
export const useImportExercisesJsonMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: importExercisesFromJson,
    // Settled, not success: a large file goes in several requests, and rows
    // from earlier ones are saved even when a later one fails.
    onSettled: () => {
      return queryClient.invalidateQueries({ queryKey: exerciseKeys.lists() });
    },
    meta: {
      successMessage: t(
        'exercise.addExerciseDialog.importSuccess',
        'Exercise data imported successfully'
      ),
    },
  });
};

export const useImportExerciseHistoryMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (vars: {
      entries: HistoryImportEntry[];
      ownerUserId?: string | null;
    }) => importExerciseHistory(vars.entries, vars.ownerUserId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: exerciseKeys.all });
      queryClient.invalidateQueries({ queryKey: exerciseEntryKeys.all });
    },
    meta: {
      // Batch retries are handled by the import loop; only its outer catch
      // raising a terminal failure should toast.
      silentError: true,
      successMessage: t(
        'exercise.importHistoryCSV.importSuccess',
        'Historical exercise entries imported successfully.'
      ),
    },
  });
};

export const useImportFitFilesMutation = () => {
  const queryClient = useQueryClient();

  // Success/partial-failure toasts are composed from the per-file results in
  // useFitImport, so no meta messages here.
  return useMutation({
    mutationFn: importFitFiles,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: exerciseKeys.all });
      queryClient.invalidateQueries({ queryKey: exerciseEntryKeys.all });
    },
  });
};

export const exerciseByIdOptions = (id: string) => ({
  queryKey: exerciseKeys.detail(id),
  queryFn: () => getExerciseById(id),
  enabled: !!id,
  meta: {
    errorMessage: i18n.t(
      'exercise.failedToFetchById',
      'Could not load exercise details.'
    ),
  },
});
/** The exercise's own movement type, for windows that only hold a diary copy. */
export const useStoredMovementType = (id: string) =>
  useQuery(exerciseByIdOptions(id)).data?.movement_type;

export const exerciseProgressOptions = (
  exerciseId: string,
  startDate: string,
  endDate: string,
  aggregationLevel: string = 'daily'
) => ({
  queryKey: exerciseEntryKeys.progress(
    exerciseId,
    startDate,
    endDate,
    aggregationLevel
  ),
  queryFn: () =>
    getExerciseProgressData(exerciseId, startDate, endDate, aggregationLevel),
  enabled: !!exerciseId && !!startDate && !!endDate,
  meta: {
    errorMessage: i18n.t(
      'exercise.progress.loadError',
      'Failed to load exercise progress data.'
    ),
  },
});

export const activityDetailsOptions = (
  exerciseEntryId: string,
  providerName: string
) => ({
  queryKey: exerciseEntryKeys.activityDetails(exerciseEntryId, providerName),
  queryFn: () => getActivityDetails(exerciseEntryId, providerName),
  enabled: Boolean(exerciseEntryId && providerName),
  meta: {
    errorMessage: i18n.t(
      'hooks.useExercises.failedToFetchActivityDetails',
      'Failed to fetch {{providerName}} activity details.',
      { providerName }
    ),
  },
});

export const useActivityDetailsQuery = (
  exerciseEntryId: string,
  providerName: string
) => {
  return useQuery(activityDetailsOptions(exerciseEntryId, providerName));
};

export const useBodyMapSvgQuery = (figure: BodyFigure = 'male') => {
  return useQuery({
    queryKey: assetKeys.svg(`muscle-${figure}-${BODY_MAP_SVG_VERSION[figure]}`),
    queryFn: () => getBodyMapSvg(figure),
    staleTime: Infinity,
    meta: {
      errorMessage: i18n.t(
        'hooks.useExercises.errorFetchingBodyMapSVG',
        'Error fetching body map SVG'
      ),
    },
  });
};

interface ExerciseQueryProps {
  selectedExercisesForChart: string[];
  startDate: string | null;
  endDate: string | null;
  aggregationLevel: string;
  comparisonPeriod: string | null;
}

export const useExerciseProgressQueries = ({
  selectedExercisesForChart,
  startDate,
  endDate,
  aggregationLevel,
  comparisonPeriod,
}: ExerciseQueryProps) => {
  const { t } = useTranslation();
  const compDates = useMemo(
    () =>
      comparisonPeriod && startDate && endDate
        ? getComparisonDates(startDate, endDate, comparisonPeriod)
        : null,
    [startDate, endDate, comparisonPeriod]
  );

  const mainQueries = useQueries({
    queries: selectedExercisesForChart.map((exerciseId) => ({
      ...exerciseProgressOptions(
        exerciseId,
        startDate ?? '',
        endDate ?? '',
        aggregationLevel
      ),
      enabled: Boolean(
        startDate && endDate && selectedExercisesForChart.length > 0
      ),
      meta: {
        errorMessage: t(
          'exerciseReportsDashboard.failedToLoadExerciseProgressData',
          'Failed to load exercise progress data.'
        ),
      },
    })),
  });

  const comparisonQueries = useQueries({
    queries: selectedExercisesForChart.map((exerciseId) => ({
      ...exerciseProgressOptions(
        exerciseId,
        compDates?.[0] ?? '',
        compDates?.[1] ?? '',
        aggregationLevel
      ),
      enabled: Boolean(compDates && selectedExercisesForChart.length > 0),
      meta: {
        errorMessage: t(
          'exerciseReportsDashboard.failedToLoadComparisonData',
          'Failed to load comparison data.'
        ),
      },
    })),
  });

  return { mainQueries, comparisonQueries };
};

export const useExerciseEntryById = (entryId: string) => {
  return useQuery({
    queryKey: exerciseEntryKeys.detail(entryId),
    queryFn: () => fetchExerciseEntryById(entryId),
    enabled: Boolean(entryId),
  });
};

/**
 * Fetches the full grouped workout session (all child exercises, their sets, and their
 * relational muscle snapshots) for a preset-backed session, e.g. a multi-exercise Garmin
 * strength workout. Relational replacement for parsing exercise_sets out of the raw
 * provider JSON blob.
 */
export const useGroupedWorkoutSession = (presetEntryId: string | undefined) => {
  return useQuery({
    queryKey: exerciseEntryKeys.groupedSession(presetEntryId || ''),
    queryFn: () => getGroupedWorkoutSession(presetEntryId as string),
    enabled: Boolean(presetEntryId),
  });
};
