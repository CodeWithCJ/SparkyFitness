import { serverMayBeDown } from '../utils/serverErrors';
import {
  useQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  endSymptom,
  logSymptom,
  readOngoingEpisodes,
  readSymptomDefinitions,
  readSymptomEntries,
  readSymptomEntry,
  readSymptomFreeDays,
  removeSymptom,
  setSymptomFree,
  updateSymptom,
} from '../offline/symptomOffline';
import { isPendingEntryId } from '../offline/foodEntryHandOver';
import { useTranslation } from 'react-i18next';
import type {
  CreateSymptomDefinitionBody,
  CreateSymptomEntryBody,
  CreateSymptomOptionBody,
  EndSymptomEpisodeBody,
  SymptomDefinitionResponse,
  SymptomEntryResponse,
  SymptomFreeDayResponse,
  UpdateSymptomDefinitionBody,
  UpdateSymptomEntryBody,
} from '@workspace/shared';
import { withoutCycleHubSymptoms } from '@workspace/shared';
import { useMobileFeatures } from './useMobileFeatures';
import {
  deleteSymptomEntry,
  listSymptomEntries,
  createSymptomEntry,
  saveSymptomDefinition,
  updateSymptomDefinition,
  saveSymptomOption,
  addSymptomSeverity,
  uploadSymptomPhoto,
  type SymptomEntry,
} from '../services/api/symptomsApi';
import {
  scheduleOngoingEpisodeNudge,
  cancelOngoingEpisodeNudge,
} from '../services/symptomReminderService';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import type { ServerConfig } from '../services/storage';
import { serverOnScreen } from './serverOnScreen';
import { accountGeneration } from '../offline/accountGeneration';
import {
  symptomDefinitionsQueryKey,
  symptomEntriesDetailedQueryKey,
  symptomEntriesQueryKey,
  symptomEntriesRootQueryKey,
  symptomFreeDaysQueryKey,
  symptomOngoingQueryKey,
  symptomOptionsQueryKey,
} from './queryKeys';
import { addLog } from '../services/LogService';
import Toast from 'react-native-toast-message';

interface UseSymptomEntriesOptions {
  fromDate: string;
  toDate: string;
  enabled?: boolean;
}

export function useSymptomEntries({
  fromDate,
  toDate,
  enabled = true,
}: UseSymptomEntriesOptions) {
  const query = useQuery<SymptomEntry[]>({
    queryKey: symptomEntriesQueryKey(fromDate, toDate),
    queryFn: () => listSymptomEntries(fromDate, toDate),
    enabled,
  });

  useRefetchOnFocus(query.refetch, enabled);

  return {
    entries: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useSymptomMutations(fromDate: string, toDate: string) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = symptomEntriesQueryKey(fromDate, toDate);

  const createMutation = useMutation({
    mutationFn: (body: Partial<SymptomEntry>) => createSymptomEntry(body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      // Also invalidate cycle-related caches since symptoms can influence insights
      queryClient.invalidateQueries({ queryKey: ['cycleInsights'] });
    },
    onError: (err) => {
      addLog(`Failed to save symptom entry: ${err}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('symptoms.saveFailed', {
          defaultValue: 'Failed to save symptom',
        }),
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSymptomEntry(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      queryClient.invalidateQueries({ queryKey: ['cycleInsights'] });
    },
    onError: (err) => {
      addLog(`Failed to remove symptom entry: ${err}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('symptoms.removeFailed', {
          defaultValue: 'Failed to remove symptom',
        }),
      });
    },
  });

  return {
    createEntry: createMutation.mutate,
    createEntryAsync: createMutation.mutateAsync,
    isCreating: createMutation.isPending,
    deleteEntry: deleteMutation.mutate,
    deleteEntryAsync: deleteMutation.mutateAsync,
    isDeleting: deleteMutation.isPending,
  };
}

// --- Generic symptom tracking ------------------------------------------------

/**
 * Everything that reads an entry has to refresh when one changes: every cached
 * date range, the ongoing-episode banner, and the cycle hub, which reads
 * cycle-source entries from the same table.
 */
export const invalidateSymptomEntryCaches = (queryClient: QueryClient) => {
  queryClient.invalidateQueries({ queryKey: symptomEntriesRootQueryKey });
  queryClient.invalidateQueries({ queryKey: symptomOngoingQueryKey });
  queryClient.invalidateQueries({ queryKey: ['symptoms', 'entry'] });
  queryClient.invalidateQueries({ queryKey: ['cycleInsights'] });
};

export function useSymptomDefinitions() {
  const query = useQuery<SymptomDefinitionResponse[]>({
    queryKey: symptomDefinitionsQueryKey,
    queryFn: readSymptomDefinitions,
  });
  return {
    definitions: query.data ?? [],
    isLoading: query.isLoading,
    // False until the list has really arrived (a failed read is not loaded).
    isLoaded: query.isSuccess,
  };
}

/**
 * Symptoms logged in the cycle hub belong to cycle tracking: while the person
 * has turned it off on purpose (Settings → Features), lists outside the hub
 * leave them out. They stay stored and come back when cycle is turned on.
 * Not for `useSymptomEntries`, which the hub itself reads to save its picks.
 */
function useCycleHubSymptomsFilter() {
  return useMobileFeatures().isExplicitlyOff('cycle')
    ? withoutCycleHubSymptoms<SymptomEntryResponse>
    : undefined;
}

export function useOngoingEpisodes(enabled = true) {
  const query = useQuery<SymptomEntryResponse[]>({
    queryKey: symptomOngoingQueryKey,
    queryFn: readOngoingEpisodes,
    enabled,
    select: useCycleHubSymptomsFilter(),
  });
  useRefetchOnFocus(query.refetch, enabled);
  return { episodes: query.data ?? [], isLoading: query.isLoading };
}

export function useSymptomEntriesDetailed({
  fromDate,
  toDate,
  overlapping = false,
  enabled = true,
}: {
  fromDate: string;
  toDate: string;
  /** Also the episodes that overlap the range without being logged in it. */
  overlapping?: boolean;
  enabled?: boolean;
}) {
  const query = useQuery<SymptomEntryResponse[]>({
    queryKey: symptomEntriesDetailedQueryKey(fromDate, toDate, overlapping),
    queryFn: () => readSymptomEntries(fromDate, toDate, { overlapping }),
    enabled,
    select: useCycleHubSymptomsFilter(),
  });
  useRefetchOnFocus(query.refetch, enabled);
  return {
    entries: query.data ?? [],
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export function useSymptomEntry(id: string | null | undefined) {
  const query = useQuery<SymptomEntryResponse>({
    queryKey: ['symptoms', 'entry', id],
    queryFn: () => readSymptomEntry(id!),
    enabled: Boolean(id),
  });
  return { entry: query.data ?? null, isLoading: query.isLoading };
}

export function useSymptomFreeDays({
  fromDate,
  toDate,
  enabled = true,
}: {
  fromDate: string;
  toDate: string;
  enabled?: boolean;
}) {
  const query = useQuery<SymptomFreeDayResponse[]>({
    queryKey: symptomFreeDaysQueryKey(fromDate, toDate),
    queryFn: () => readSymptomFreeDays(fromDate, toDate),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);
  return { freeDays: query.data ?? [], isLoading: query.isLoading };
}

/** The actions the symptom screens take, each refreshing what depends on it. */
export function useSymptomActions() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const onError = (message: string) => (err: unknown) => {
    addLog(`${message}: ${err}`, 'ERROR');
    Toast.show({ type: 'error', text1: message });
  };

  const saveDefinition = useMutation({
    mutationFn: ({
      quietWhenUnreachable: _quiet,
      serverConfig,
      ...body
    }: CreateSymptomDefinitionBody & {
      serverConfig?: ServerConfig;
      /** The caller queues it with a log when the server cannot be reached. */
      quietWhenUnreachable?: boolean;
    }) => saveSymptomDefinition(body, serverConfig),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: symptomDefinitionsQueryKey }),
    onError: (err, variables) => {
      if (variables.quietWhenUnreachable && serverMayBeDown(err)) return;
      onError(
        t('symptoms.saveDefinitionFailed', {
          defaultValue: 'Could not save the symptom',
        })
      )(err);
    },
  });

  const updateDefinition = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: UpdateSymptomDefinitionBody;
    }) => updateSymptomDefinition(id, body),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: symptomDefinitionsQueryKey }),
    onError: onError(
      t('symptoms.saveDefinitionFailed', {
        defaultValue: 'Could not save the symptom',
      })
    ),
  });

  const saveOption = useMutation({
    mutationFn: (body: CreateSymptomOptionBody) => saveSymptomOption(body),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: symptomOptionsQueryKey }),
    onError: onError(
      t('symptoms.saveOptionFailed', {
        defaultValue: 'Could not save the option',
      })
    ),
  });

  const logEntry = useMutation({
    mutationFn: ({
      definition,
      queueOnly,
      startedUnder,
      serverConfig,
      ...body
    }: CreateSymptomEntryBody & {
      /** The server the save's first request went to. */
      serverConfig?: ServerConfig;
      /** The server was just found unreachable. */
      queueOnly?: boolean;
      /** `accountGeneration()` from before the save's first request. */
      startedUnder?: number;
      /** A built-in being logged for the first time. */
      definition?: CreateSymptomDefinitionBody;
    }) =>
      logSymptom(body, definition, { queueOnly, startedUnder, serverConfig }),
    // The account and the server the episode is logged under, taken when the
    // save starts. An account change while it is on its way cancels every
    // nudge and clears the cache, so its answer must not schedule one
    // afterwards for the next account's server.
    onMutate: () => ({
      account: accountGeneration(),
      serverId: serverOnScreen(queryClient)?.id,
    }),
    onSuccess: (data, _body, started) => {
      invalidateSymptomEntryCaches(queryClient);
      if (_body.definition) {
        void queryClient.invalidateQueries({
          queryKey: symptomDefinitionsQueryKey,
        });
      }
      // A log kept on the phone gets its nudge when it uploads.
      if (
        data?.id &&
        !isPendingEntryId(data.id) &&
        data.started_at &&
        !data.ended_at &&
        started?.account === accountGeneration()
      ) {
        // The nudge waits in the nudges' queue, so it takes the server the
        // episode was logged on rather than whichever is active later.
        void scheduleOngoingEpisodeNudge(
          data.id,
          data.symptom_name_snapshot ?? 'Symptom',
          data.started_at,
          { serverId: started.serverId }
        );
      }
    },
    onError: onError(
      t('symptoms.saveFailed', { defaultValue: 'Failed to save symptom' })
    ),
  });

  const updateEntry = useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateSymptomEntryBody }) =>
      updateSymptom(id, body),
    onSuccess: (data) => {
      invalidateSymptomEntryCaches(queryClient);
      if (data?.id && data.ended_at) {
        void cancelOngoingEpisodeNudge(data.id);
      }
    },
    onError: onError(
      t('symptoms.updateFailed', {
        defaultValue: 'Could not update the symptom log',
      })
    ),
  });

  const endEpisode = useMutation({
    mutationFn: ({ id, body }: { id: string; body: EndSymptomEpisodeBody }) =>
      endSymptom(id, body),
    onSuccess: (_data, variables) => {
      invalidateSymptomEntryCaches(queryClient);
      void cancelOngoingEpisodeNudge(variables.id);
    },
    onError: onError(
      t('symptoms.endFailed', { defaultValue: 'Could not end the episode' })
    ),
  });

  const addSeverity = useMutation({
    mutationFn: ({ id, severity }: { id: string; severity: number }) =>
      addSymptomSeverity(id, severity),
    onSuccess: () => invalidateSymptomEntryCaches(queryClient),
    onError: onError(
      t('symptoms.severityFailed', {
        defaultValue: 'Could not update severity',
      })
    ),
  });

  const removeEntry = useMutation({
    mutationFn: (id: string) => removeSymptom(id),
    onSuccess: (_data, id) => {
      invalidateSymptomEntryCaches(queryClient);
      void cancelOngoingEpisodeNudge(id);
    },
    onError: onError(
      t('symptoms.removeFailed', { defaultValue: 'Failed to remove symptom' })
    ),
  });

  const markFree = useMutation({
    mutationFn: (entryDate: string) => setSymptomFree(entryDate, true),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['symptomFreeDays'] }),
    onError: onError(
      t('symptoms.freeFailed', {
        defaultValue: 'Could not update symptom-free status',
      })
    ),
  });

  const unmarkFree = useMutation({
    mutationFn: (entryDate: string) => setSymptomFree(entryDate, false),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['symptomFreeDays'] }),
    onError: onError(
      t('symptoms.freeFailed', {
        defaultValue: 'Could not update symptom-free status',
      })
    ),
  });

  const uploadPhoto = useMutation({
    mutationFn: (params: { entryId: string; uri: string }) =>
      uploadSymptomPhoto(params),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: symptomEntriesRootQueryKey }),
    onError: onError(
      t('symptoms.photoFailed', { defaultValue: 'Could not upload the photo' })
    ),
  });

  return {
    saveDefinition,
    updateDefinition,
    saveOption,
    logEntry,
    updateEntry,
    endEpisode,
    addSeverity,
    removeEntry,
    markFree,
    unmarkFree,
    uploadPhoto,
  };
}
