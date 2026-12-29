import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { startedOn } from '@/utils/queryOwner';
import * as cycleService from '@/api/Cycle/cycleService';
import type {
  CycleImportRequest,
  SharedCycleSettings,
  SharedCycleDailyLog,
  SharedCycle,
  CycleTestEntryBody,
} from '@workspace/shared';

import i18n from 'i18next';
import { moodKeys } from '@/api/keys/checkin';
export const cycleKeys = {
  settings: () => ['cycle-settings'] as const,
  overview: (date?: string) => ['cycle-overview', date ?? 'today'] as const,
  logs: (start: string, end: string) => ['cycle-logs', start, end] as const,
  log: (date: string) => ['cycle-log', date] as const,
  cycles: () => ['cycle-cycles'] as const,
  insights: () => ['cycle-insights'] as const,
  fertility: (date?: string) => ['cycle-fertility', date ?? 'today'] as const,
  tests: (start: string, end: string) => ['cycle-tests', start, end] as const,
  displayPreferences: (viewGroup: string, platform?: string) =>
    ['cycle-display-preferences', viewGroup, platform ?? 'web'] as const,
};

export const useCycleSettings = (options?: { enabled?: boolean }) =>
  useQuery({
    queryKey: cycleKeys.settings(),
    queryFn: () => cycleService.getSettings(),
    enabled: options?.enabled ?? true,
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadCycleSettings',
        'Failed to load cycle settings.'
      ),
    },
  });

export const useCycleOverview = (date?: string) =>
  useQuery({
    queryKey: cycleKeys.overview(date),
    queryFn: () => cycleService.getOverview(date),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadCycleOverview',
        'Failed to load cycle overview.'
      ),
    },
  });

export const useCycleHistory = (limit?: number) =>
  useQuery({
    queryKey: cycleKeys.cycles(),
    queryFn: () => cycleService.listCycles(limit),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadCycleHistory',
        'Failed to load cycle history.'
      ),
    },
  });

export const useCycleLogs = (start: string, end: string) =>
  useQuery({
    queryKey: cycleKeys.logs(start, end),
    queryFn: () => cycleService.listLogs(start, end),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadCycleLogs',
        'Failed to load cycle logs.'
      ),
    },
  });

// Settings writes run one at a time, so a quick off and on lands in order.
const CYCLE_SETTINGS_SCOPE = { id: 'cycle-settings' };

const showSavedCycleSettings = (
  queryClient: QueryClient,
  data: SharedCycleSettings
) => {
  queryClient.setQueryData(cycleKeys.settings(), data);
  queryClient.invalidateQueries({ queryKey: cycleKeys.settings() });
  queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
  queryClient.invalidateQueries({ queryKey: ['cycle-fertility'] });
  // A symptom's context carries its cycle phase only while cycle is on.
  queryClient.invalidateQueries({ queryKey: ['symptom-context'] });
};

/** A settings write's answer is shown only for the account it was made for
 * (`startedOn`); returned from `onMutate`. */
const startCycleSettingsWrite = (queryClient: QueryClient) =>
  startedOn(queryClient, cycleKeys.settings());

export const useUpsertCycleSettingsMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    scope: CYCLE_SETTINGS_SCOPE,
    mutationFn: (
      body: Partial<SharedCycleSettings> & {
        mark_onboarded?: boolean;
        reset_onboarding?: boolean;
      }
    ) => cycleService.putSettings(body),
    onMutate: () => startCycleSettingsWrite(queryClient),
    onSuccess: (data, _body, started) => {
      if (started.isCurrent()) showSavedCycleSettings(queryClient, data);
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotSaveCycleSettings',
        'Could not save cycle settings.'
      ),
      successMessage: i18n.t('hooks.useCycle.settingsSaved', 'Settings saved.'),
    },
  });
};

/**
 * Turns cycle tracking on or off: only `enabled`, never `mark_onboarded`, so
 * the first time cycle is on its tab opens the setup wizard. Cycle is one
 * switch for the whole account, so this also shows or hides it in the app.
 * An answer for an account no longer on screen is not shown, and what
 * `onMutate` returns carries that check (`isCurrent`) for callers that act on
 * the answer.
 */
export const useSetCycleEnabledMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    scope: CYCLE_SETTINGS_SCOPE,
    mutationFn: (enabled: boolean) => cycleService.putSettings({ enabled }),
    onMutate: () => startCycleSettingsWrite(queryClient),
    onSuccess: (data, _enabled, started) => {
      if (started.isCurrent()) showSavedCycleSettings(queryClient, data);
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotSaveCycleSettings',
        'Could not save cycle settings.'
      ),
    },
  });
};

export const useUpsertDailyLogMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      date,
      body,
    }: {
      date: string;
      body: Partial<SharedCycleDailyLog>;
    }) => cycleService.putLog(date, body),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-logs'] });
      queryClient.invalidateQueries({
        queryKey: cycleKeys.log(variables.date),
      });
      queryClient.invalidateQueries({ queryKey: cycleKeys.cycles() });
      queryClient.invalidateQueries({ queryKey: cycleKeys.insights() });
      queryClient.invalidateQueries({ queryKey: ['cycle-correlations'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-fertility'] });
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotSaveYourLog',
        'Could not save your log.'
      ),
    },
  });
};

export const useDismissPromptMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => cycleService.dismissPrompt(key),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: cycleKeys.settings() });
      queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotUpdate',
        'Could not update.'
      ),
    },
  });
};

export const useCycleInsights = () =>
  useQuery({
    queryKey: cycleKeys.insights(),
    queryFn: () => cycleService.getInsights(),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadCycleInsights',
        'Failed to load cycle insights.'
      ),
    },
  });

export const useBulkUpsertDailyLogMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Array<{ date: string; flow_level: string | null }>) =>
      cycleService.bulkPutLogs(body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-logs'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-log'] });
      queryClient.invalidateQueries({ queryKey: cycleKeys.cycles() });
      queryClient.invalidateQueries({ queryKey: cycleKeys.insights() });
      queryClient.invalidateQueries({ queryKey: ['cycle-fertility'] });
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotPaintPeriodDates',
        'Could not paint period dates.'
      ),
    },
  });
};

export const useCreateManualCycleMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<SharedCycle>) =>
      cycleService.createManualCycle(body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-logs'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-log'] });
      queryClient.invalidateQueries({ queryKey: cycleKeys.cycles() });
      queryClient.invalidateQueries({ queryKey: cycleKeys.insights() });
      queryClient.invalidateQueries({ queryKey: ['cycle-fertility'] });
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotCreateManualCycle',
        'Could not create manual cycle.'
      ),
    },
  });
};

export const useUpdateCycleMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<SharedCycle> }) =>
      cycleService.updateCycle(id, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-logs'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-log'] });
      queryClient.invalidateQueries({ queryKey: cycleKeys.cycles() });
      queryClient.invalidateQueries({ queryKey: cycleKeys.insights() });
      queryClient.invalidateQueries({ queryKey: ['cycle-fertility'] });
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotUpdateCycle',
        'Could not update cycle.'
      ),
    },
  });
};

export const useDeleteCycleMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => cycleService.deleteCycle(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-logs'] });
      queryClient.invalidateQueries({ queryKey: ['cycle-log'] });
      queryClient.invalidateQueries({ queryKey: cycleKeys.cycles() });
      queryClient.invalidateQueries({ queryKey: cycleKeys.insights() });
      queryClient.invalidateQueries({ queryKey: ['cycle-fertility'] });
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotDeleteCycle',
        'Could not delete cycle.'
      ),
    },
  });
};

export const useFertilityQuery = (date?: string) =>
  useQuery({
    queryKey: cycleKeys.fertility(date),
    queryFn: () => cycleService.getFertility(date),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadFertilityDetails',
        'Failed to load fertility details.'
      ),
    },
  });

export const useTestEntriesQuery = (start: string, end: string) =>
  useQuery({
    queryKey: cycleKeys.tests(start, end),
    queryFn: () => cycleService.listTestEntries(start, end),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadTestEntries',
        'Failed to load test entries.'
      ),
    },
  });

// A test moves the ovulation estimate, so everything built on it reloads.
const invalidateTestQueries = (queryClient: QueryClient) => {
  queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
  queryClient.invalidateQueries({ queryKey: ['cycle-fertility'] });
  queryClient.invalidateQueries({ queryKey: ['cycle-tests'] });
  queryClient.invalidateQueries({ queryKey: cycleKeys.cycles() });
  queryClient.invalidateQueries({ queryKey: cycleKeys.insights() });
};

export const useCreateTestEntry = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CycleTestEntryBody) =>
      cycleService.createTestEntry(body),
    onSuccess: () => invalidateTestQueries(queryClient),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotLogTestEntry',
        'Could not log test entry.'
      ),
    },
  });
};

export const useUpdateTestEntry = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: CycleTestEntryBody }) =>
      cycleService.updateTestEntry(id, body),
    onSuccess: () => invalidateTestQueries(queryClient),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotSaveTestEntry',
        'Could not save test entry.'
      ),
    },
  });
};

export const useDeleteTestEntry = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => cycleService.deleteTestEntry(id),
    onSuccess: () => invalidateTestQueries(queryClient),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotDeleteTestEntry',
        'Could not delete test entry.'
      ),
    },
  });
};

export const useCycleCorrelations = () =>
  useQuery({
    queryKey: ['cycle-correlations'],
    queryFn: () => cycleService.getCorrelations(),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadCorrelations',
        'Failed to load correlations.'
      ),
    },
  });

export const useCycleExportMutation = () =>
  useMutation({
    mutationFn: () => cycleService.getExport(),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotExportYourData',
        'Could not export your data.'
      ),
    },
  });

export const useDisplayPreferences = (viewGroup: string, platform = 'web') =>
  useQuery({
    queryKey: cycleKeys.displayPreferences(viewGroup, platform),
    queryFn: () => cycleService.getDisplayPreferences(viewGroup, platform),
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.failedToLoadDisplayPreferences',
        'Failed to load display preferences.'
      ),
    },
  });

export const useUpsertDisplayPreferencesMutation = (
  viewGroup: string,
  platform = 'web'
) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: cycleService.DisplayPreferences) =>
      cycleService.putDisplayPreferences(viewGroup, body, platform),
    onSuccess: (data) => {
      queryClient.setQueryData(
        cycleKeys.displayPreferences(viewGroup, platform),
        data
      );
      queryClient.invalidateQueries({
        queryKey: cycleKeys.displayPreferences(viewGroup, platform),
      });
      queryClient.invalidateQueries({ queryKey: ['cycle-overview'] });
    },
    meta: {
      errorMessage: i18n.t(
        'hooks.useCycle.couldNotSaveDisplayPreferences',
        'Could not save display preferences.'
      ),
    },
  });
};

export type {
  FertilityDetails,
  DisplayPreferences,
} from '@/api/Cycle/cycleService';

/**
 * Imports period history (#1819). Everything an import can touch is read
 * again: the cycle screens, the symptoms and moods it may have added.
 */
export const useImportCycleHistoryMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CycleImportRequest) =>
      cycleService.importCycleHistory(body),
    // Also after a failure: the days are saved before cycles are worked out
    // again, so a request can fail with them already in.
    onSettled: () => {
      for (const key of [
        'cycle-overview',
        'cycle-logs',
        'cycle-log',
        'cycle-tests',
        'cycle-fertility',
        'cycle-correlations',
        'symptom-entries',
        'symptom-free-days',
        // Holds the cycle phase of saved episodes, worked out from periods.
        'symptom-context',
      ]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      queryClient.invalidateQueries({ queryKey: cycleKeys.cycles() });
      queryClient.invalidateQueries({ queryKey: cycleKeys.insights() });
      queryClient.invalidateQueries({ queryKey: moodKeys.all });
    },
  });
};
