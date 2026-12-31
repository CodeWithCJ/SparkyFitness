import { HttpApiError } from '@/api/api';
import {
  linkFitbitAccount,
  linkOuraAccount,
  linkHuaweiAccount,
  linkDexcomAccount,
  linkGoogleHealthAccount,
  linkPolarFlowAccount,
  linkCorosAccount,
  linkWithingsAccount,
  linkStravaAccount,
  syncHevyData,
  syncLiftosaurData,
  LiftosaurSyncResult,
  syncIntervalsData,
  IntervalsSyncResult,
  setIntervalsNutritionPush,
  removeIntervalsPushedData,
  IntervalsRemoveResult,
  syncZeppBridgeData,
  testZeppBridge,
  ZeppBridgeSyncResult,
  loginGarmin,
  connectGarminPersonalApi,
  GarminLoginPayload,
} from '@/api/Integrations/integrations';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/hooks/use-toast';

import {
  handleConnectWithings,
  handleDisconnectWithings,
  handleManualSync,
  handleDisconnectGarmin,
  handleManualSyncGarmin,
  handleConnectFitbit,
  handleDisconnectFitbit,
  handleManualSyncFitbit,
  handleConnectOura,
  handleConnectHuawei,
  handleDisconnectOura,
  handleDisconnectHuawei,
  handleManualSyncOura,
  handleManualSyncHuawei,
  handleConnectDexcom,
  handleDisconnectDexcom,
  handleManualSyncDexcom,
  handleConnectPolar,
  handleDisconnectPolar,
  handleManualSyncPolar,
  handleConnectCoros,
  handleDisconnectCoros,
  handleManualSyncCoros,
  handleConnectGoogleHealth,
  handleDisconnectGoogleHealth,
  handleManualSyncGoogleHealth,
  handleConnectStrava,
  handleDisconnectStrava,
  handleManualSyncStrava,
  handleDisconnectLiftosaur,
  handleDisconnectIntervals,
  handleDisconnectZeppBridge,
  fetchGarminStatus,
  GarminMfaPayload,
  resumeGarminLogin,
} from '@/api/Settings/externalProviderService';
import { garminKeys } from '@/api/keys/integrations';
import { externalProviderKeys } from '@/api/keys/settings';
import {
  useDiaryInvalidation,
  useGarminStatusInvalidation,
} from '@/hooks/useInvalidateKeys';
import i18n from 'i18next';
import { garminSyncWarning } from '@/hooks/Integrations/garminSyncWarning';
export const useLinkFitbitMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkFitbitAccount,
    onSuccess: invalidate,
    meta: {
      errorMessage: t(
        'integrations.fitbitLinkError',
        'Failed to link Fitbit account.'
      ),
      successMessage: t(
        'integrations.fitbitLinkSuccess',
        'Fitbit account successfully linked!'
      ),
    },
  });
};

export const useLinkOuraMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkOuraAccount,
    onSuccess: invalidate,
    meta: {
      errorMessage: t(
        'integrations.ouraLinkError',
        'Failed to link Oura account.'
      ),
      successMessage: t(
        'integrations.ouraLinkSuccess',
        'Oura account successfully linked!'
      ),
    },
  });
};

export const useLinkHuaweiMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkHuaweiAccount,
    onSuccess: invalidate,
    meta: {
      errorMessage: t(
        'integrations.huaweiLinkError',
        'Failed to link Huawei Health account.'
      ),
      successMessage: t(
        'integrations.huaweiLinkSuccess',
        'Huawei Health account successfully linked!'
      ),
    },
  });
};

/**
 * True when the Dexcom callback was refused because an earlier callback already
 * claimed its state, not because the link was cancelled meanwhile. Pages route
 * on this instead of importing the API error class directly.
 */
export const isDexcomLinkAlreadyClaimedError = (error: unknown): boolean =>
  error instanceof HttpApiError && error.code === 'DEXCOM_LINK_REPEATED';

export const useLinkDexcomMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkDexcomAccount,
    onSuccess: invalidate,
    meta: {
      // DexcomCallback toasts real failures itself and stays quiet on a
      // repeated callback, whose link an earlier one already claimed.
      silentError: true,
      successMessage: t(
        'integrations.dexcomLinkSuccess',
        'Dexcom account successfully linked!'
      ),
    },
  });
};

export const useLinkGoogleHealthMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkGoogleHealthAccount,
    onSuccess: invalidate,
    meta: {
      errorMessage: t(
        'integrations.googleHealthLinkError',
        'Failed to link Google Health account.'
      ),
      successMessage: t(
        'integrations.googleHealthLinkSuccess',
        'Google Health account successfully linked!'
      ),
    },
  });
};

export const useLinkWithingsMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkWithingsAccount,
    onSuccess: invalidate,
    meta: {
      successMessage: t(
        'integrations.withingsSuccess',
        'Your Withings account has been successfully linked.'
      ),
      errorMessage: t(
        'integrations.withingsError',
        'Failed to link Withings account. Please try again.'
      ),
    },
  });
};

export const useLinkStravaMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkStravaAccount,
    onSuccess: invalidate,
    meta: {
      successMessage: t(
        'integrations.stravaSuccess',
        'Your Strava account has been successfully linked.'
      ),
      errorMessage: t(
        'integrations.stravaError',
        'Failed to link Strava account. Please try again.'
      ),
    },
  });
};

export const usePolarFlowMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();

  return useMutation({
    mutationFn: linkPolarFlowAccount,
    onSuccess: invalidate,
    meta: {
      successMessage: t(
        'integrations.polarSuccess',
        'Your Polar account has been successfully linked.'
      ),
      errorMessage: t(
        'integrations.polarError',
        'Failed to link Polar account. Please try again.'
      ),
    },
  });
};

export const useCorosMutation = () => {
  const { t } = useTranslation();
  const invalidate = useDiaryInvalidation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: linkCorosAccount,
    onSuccess: () => {
      invalidate();
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
    meta: {
      successMessage: t(
        'integrations.corosLinkSuccess',
        'Your COROS account has been successfully linked.'
      ),
      errorMessage: t(
        'integrations.corosLinkError',
        'Failed to link COROS account. Please try again.'
      ),
    },
  });
};

interface SyncHevyVariables {
  saveMockData?: boolean;
  dataSource?: string;
  fullSync?: boolean;
  providerId?: string;
  startDate?: string;
  endDate?: string;
}

export const useSyncHevyMutation = () => {
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      fullSync = false,
      providerId,
      startDate,
      endDate,
      ...mock
    }: SyncHevyVariables) =>
      syncHevyData(fullSync, providerId, startDate, endDate, mock),
    meta: {
      successMessage: t(
        'integrations.hevySyncSuccess',
        'Hevy data synced successfully.'
      ),
      errorMessage: t(
        'integrations.hevySyncError',
        'Hevy sync failed. Please check your API key in settings.'
      ),
    },
  });
};

interface SyncLiftosaurVariables {
  fullSync?: boolean;
  providerId?: string;
  startDate?: string;
  endDate?: string;
}

export const useSyncLiftosaurMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const invalidateDiary = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({
      fullSync = false,
      providerId,
      startDate,
      endDate,
    }: SyncLiftosaurVariables) =>
      syncLiftosaurData(fullSync, providerId, startDate, endDate),
    onSuccess: (data: LiftosaurSyncResult) => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
      invalidateDiary();

      const workoutsImp = data?.workoutsImported ?? data?.processedCount ?? 0;
      const measImp = data?.measurementsImported ?? 0;

      toast({
        title: t(
          'integrations.liftosaurSyncSuccessTitle',
          'Liftosaur synced successfully'
        ),
        description: t(
          'integrations.liftosaurSyncDetails',
          'Synced: {{workoutsImported}} workouts, {{measurementsImported}} measurements imported.',
          {
            workoutsImported: workoutsImp,
            measurementsImported: measImp,
          }
        ),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.liftosaurSyncError',
        'Liftosaur sync failed. Please check your API key in settings.'
      ),
    },
  });
};

export const useDisconnectLiftosaurMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (providerId?: string) => handleDisconnectLiftosaur(providerId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};
interface SyncIntervalsVariables {
  providerId?: string;
  startDate?: string;
  endDate?: string;
  saveMockData?: boolean;
  dataSource?: string;
}

export const useSyncIntervalsMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const invalidateDiary = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({
      providerId,
      startDate,
      endDate,
      ...mock
    }: SyncIntervalsVariables) =>
      syncIntervalsData(providerId, startDate, endDate, mock),
    onSuccess: (data: IntervalsSyncResult) => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
      invalidateDiary();
      toast({
        // Some activities could not be saved; the next sync covering their day retries them.
        variant: data?.activitiesFailed ? 'destructive' : 'default',
        title: t(
          'integrations.intervalsSyncSuccessTitle',
          'Intervals.icu synced successfully'
        ),
        description: t(
          'integrations.intervalsSyncDetails',
          'Synced: {{activitiesImported}} activities ({{activitiesSkipped}} skipped, {{activitiesFailed}} failed), {{wellnessDays}} wellness days.',
          {
            activitiesImported: data?.activitiesImported ?? 0,
            activitiesSkipped: data?.activitiesSkipped ?? 0,
            activitiesFailed: data?.activitiesFailed ?? 0,
            wellnessDays: data?.wellnessDays ?? 0,
          }
        ),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.intervalsSyncError',
        'Intervals.icu sync failed. Please check your athlete ID and API key in settings.'
      ),
    },
  });
};

export const useSetIntervalsNutritionPushMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (enabled: boolean) => setIntervalsNutritionPush(enabled),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.intervalsPushToggleError',
        'Could not save the Intervals.icu nutrition push setting.'
      ),
    },
  });
};

export const useRemoveIntervalsPushedDataMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (providerId?: string) => removeIntervalsPushedData(providerId),
    // The server turns pushing off even when clearing then fails.
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
    onSuccess: (data: IntervalsRemoveResult) => {
      toast({
        variant: data.failed > 0 ? 'destructive' : 'default',
        title: t(
          'integrations.intervalsRemoveTitle',
          'Pushed nutrition data removed'
        ),
        description: t(
          'integrations.intervalsRemoveDetails',
          'Cleared {{cleared}} days, left {{kept}} days another app had changed, {{failed}} failed.',
          { cleared: data.cleared, kept: data.kept, failed: data.failed }
        ),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.intervalsRemoveError',
        'Could not remove the pushed nutrition data. Please try again.'
      ),
    },
  });
};

export const useDisconnectIntervalsMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (providerId?: string) => handleDisconnectIntervals(providerId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};
interface SyncZeppBridgeVariables {
  providerId?: string;
  startDate?: string;
  endDate?: string;
}

export const useSyncZeppBridgeMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const invalidateDiary = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({ providerId, startDate, endDate }: SyncZeppBridgeVariables) =>
      syncZeppBridgeData(providerId, startDate, endDate),
    // A long sync is written span by span, so a later span can fail after the
    // earlier ones were saved: refresh the data whether or not it finished.
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
      invalidateDiary();
    },
    onSuccess: (data: ZeppBridgeSyncResult) => {
      toast({
        // Some records could not be saved; the next sync covering their day retries them.
        variant:
          data?.failed || data?.workoutDetailsFailed
            ? 'destructive'
            : 'default',
        title: t(
          'integrations.zeppbridgeSyncSuccessTitle',
          'ZeppBridge synced successfully'
        ),
        description: t(
          'integrations.zeppbridgeSyncDetails',
          'Synced: {{sleepImported}} sleep sessions, {{workoutsImported}} workouts ({{workoutDetailsImported}} with route or heart rate), {{metricDays}} days of metrics ({{failed}} failed, {{workoutDetailsFailed}} workout details missing).',
          {
            sleepImported: data?.sleepImported ?? 0,
            workoutsImported: data?.workoutsImported ?? 0,
            workoutDetailsImported: data?.workoutDetailsImported ?? 0,
            workoutDetailsFailed: data?.workoutDetailsFailed ?? 0,
            metricDays: data?.metricDays ?? 0,
            failed: data?.failed ?? 0,
          }
        ),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.zeppbridgeSyncError',
        'ZeppBridge sync failed. Check the ZeppBridge URL and pull token in settings, and that the ZeppBridge server is running.'
      ),
    },
  });
};

export const useTestZeppBridgeMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();

  return useMutation({
    mutationFn: (providerId?: string) => testZeppBridge(providerId),
    onSuccess: (data) => {
      toast({
        title: t(
          'integrations.zeppbridgeTestSuccessTitle',
          'ZeppBridge connection works'
        ),
        description: t(
          'integrations.zeppbridgeTestSuccessDetails',
          'ZeppBridge {{version}} answered.',
          { version: data.version ?? '' }
        ),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.zeppbridgeTestError',
        'Could not connect to ZeppBridge. Check the URL (include http://) and the pull token.'
      ),
    },
  });
};

export const useDisconnectZeppBridgeMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (providerId?: string) => handleDisconnectZeppBridge(providerId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};
export const useLoginGarminMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: GarminLoginPayload) => loginGarmin(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: garminKeys.status });
      return queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.garminLoginError',
        'Failed to connect to Garmin.'
      ),
      successMessage: t(
        'integrations.garminLoginSuccess',
        'Garmin connected successfully.'
      ),
    },
  });
};

export const useConnectGarminPersonalApiMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (apiKey: string) => connectGarminPersonalApi(apiKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: garminKeys.status });
      return queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
    meta: {
      errorMessage: t(
        'integrations.garminPersonalApiConnectError',
        'Garmin did not accept this Personal API key.'
      ),
      successMessage: t(
        'integrations.garminLoginSuccess',
        'Garmin connected successfully.'
      ),
    },
  });
};

export const useConnectWithingsMutation = () => {
  return useMutation({
    mutationFn: handleConnectWithings,
  });
};

export const useDisconnectWithingsMutation = () => {
  return useMutation({
    mutationFn: handleDisconnectWithings,
  });
};

interface SyncVariables {
  startDate?: string;
  endDate?: string;
  // Troubleshooting options, only present when an admin enabled them.
  saveMockData?: boolean;
  dataSource?: string;
}

export const useManualSyncWithingsMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSync(startDate, endDate, mock),
    onSuccess: () => {
      invalidateSyncData();
    },
  });
};

export const useDisconnectGarminMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: handleDisconnectGarmin,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: garminKeys.status });
      void queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};

export const useManualSyncGarminMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const invalidateSyncData = useDiaryInvalidation();
  const invalidateGarminStatus = useGarminStatusInvalidation();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSyncGarmin(startDate, endDate, mock),
    onSuccess: (result) => {
      invalidateSyncData();
      const warning = garminSyncWarning(result, t);
      if (warning) toast(warning);
    },
    // A failed sync can change the status too (e.g. the service went down).
    onSettled: () => {
      invalidateGarminStatus();
    },
  });
};

export const useConnectFitbitMutation = () => {
  return useMutation({
    mutationFn: handleConnectFitbit,
  });
};

export const useDisconnectFitbitMutation = () => {
  return useMutation({
    mutationFn: handleDisconnectFitbit,
  });
};

export const useManualSyncFitbitMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSyncFitbit(startDate, endDate, mock),
    onSuccess: () => {
      invalidateSyncData();
    },
  });
};

export const useConnectOuraMutation = () => {
  return useMutation({
    mutationFn: handleConnectOura,
  });
};

export const useConnectHuaweiMutation = () => {
  return useMutation({
    mutationFn: handleConnectHuawei,
  });
};

export const useDisconnectOuraMutation = () => {
  return useMutation({
    mutationFn: handleDisconnectOura,
  });
};

export const useDisconnectHuaweiMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: handleDisconnectHuawei,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      }),
  });
};

export const useManualSyncOuraMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSyncOura(startDate, endDate, mock),
    onSuccess: () => {
      invalidateSyncData();
    },
  });
};

export const useManualSyncHuaweiMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSyncHuawei(startDate, endDate, mock),
    // A sync that failed part way may still have saved data.
    onSettled: () => {
      invalidateSyncData();
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};

export const useConnectDexcomMutation = () => {
  return useMutation({
    mutationFn: handleConnectDexcom,
  });
};

export const useDisconnectDexcomMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: handleDisconnectDexcom,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      }),
  });
};

export const useManualSyncDexcomMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSyncDexcom(startDate, endDate, mock),
    // A sync that failed part way may still have saved readings, and a refused
    // token leaves the card needing Connect, so both refresh on any outcome.
    onSettled: () => {
      invalidateSyncData();
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};

export const useConnectPolarMutation = () => {
  return useMutation({
    mutationFn: (providerId: string) => handleConnectPolar(providerId),
  });
};

export const useDisconnectPolarMutation = () => {
  return useMutation({
    mutationFn: handleDisconnectPolar,
  });
};

interface SyncPolarVariables extends SyncVariables {
  providerId: string;
}

export const useManualSyncPolarMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();
  const { toast } = useToast();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      providerId,
      startDate,
      endDate,
      ...mock
    }: SyncPolarVariables) =>
      handleManualSyncPolar(providerId, startDate, endDate, mock),
    onSuccess: (data) => {
      invalidateSyncData();
      if (data?.warnings?.length) {
        toast({
          title: t('warning', 'Warning'),
          description: data.warnings.join('\n'),
          variant: 'destructive',
        });
      }
    },
  });
};

export const useConnectCorosMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (providerId?: string) => handleConnectCoros(providerId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};

export const useDisconnectCorosMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (providerId?: string) => handleDisconnectCoros(providerId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
  });
};

interface SyncCorosVariables extends SyncVariables {
  providerId?: string;
}

export const useManualSyncCorosMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();
  const { toast } = useToast();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: ({
      providerId,
      startDate,
      endDate,
      ...mock
    }: SyncCorosVariables) =>
      handleManualSyncCoros({ providerId, startDate, endDate, mock }),
    onSuccess: (data) => {
      invalidateSyncData();
      if (data) {
        const parts: string[] = [];
        if (data.imported > 0)
          parts.push(
            t('integrations.syncImported', 'Imported {{count}}', {
              count: data.imported,
            })
          );
        if (data.updated > 0)
          parts.push(
            t('integrations.syncUpdated', 'Updated {{count}}', {
              count: data.updated,
            })
          );
        if (data.skippedExisting > 0)
          parts.push(
            t('integrations.syncSkipped', 'Skipped {{count}} existing', {
              count: data.skippedExisting,
            })
          );
        if (data.deferred > 0)
          parts.push(
            t('integrations.syncDeferred', 'Deferred {{count}}', {
              count: data.deferred,
            })
          );
        if (data.summaryOnly > 0)
          parts.push(
            t('integrations.syncSummaryOnly', 'Summary only: {{count}}', {
              count: data.summaryOnly,
            })
          );
        const summary =
          parts.length > 0
            ? parts.join(', ')
            : t('integrations.corosNoNew', 'No new activities found.');
        toast({
          title: t('integrations.corosSyncSuccess', 'COROS Sync Completed'),
          description: summary,
        });
        if (data.warnings && data.warnings.length > 0) {
          toast({
            title: t('warning', 'Warning'),
            description: data.warnings.join('\n'),
            variant: 'destructive',
          });
        }
      }
    },
  });
};

export const useConnectStravaMutation = () => {
  return useMutation({
    mutationFn: handleConnectStrava,
  });
};

export const useDisconnectStravaMutation = () => {
  return useMutation({
    mutationFn: handleDisconnectStrava,
  });
};

export const useManualSyncStravaMutation = () => {
  const invalidateSyncData = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSyncStrava(startDate, endDate, mock),
    onSuccess: () => {
      invalidateSyncData();
    },
  });
};

export const useConnectGoogleHealthMutation = () => {
  return useMutation({
    mutationFn: handleConnectGoogleHealth,
  });
};

export const useDisconnectGoogleHealthMutation = () => {
  return useMutation({
    mutationFn: handleDisconnectGoogleHealth,
  });
};

export const useManualSyncGoogleHealthMutation = () => {
  const { t } = useTranslation();
  const invalidateSyncData = useDiaryInvalidation();

  return useMutation({
    mutationFn: ({ startDate, endDate, ...mock }: SyncVariables) =>
      handleManualSyncGoogleHealth(startDate, endDate, mock),
    onSuccess: () => {
      invalidateSyncData();
    },
    meta: {
      errorMessage: t(
        'integrations.googleHealthSyncError',
        'Google Health sync did not finish.'
      ),
    },
  });
};

export const useGarminStatus = (userId?: string) => {
  return useQuery({
    queryKey: garminKeys.status,
    queryFn: fetchGarminStatus,
    enabled: !!userId,
  });
};

export const useResumeGarminLoginMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: GarminMfaPayload) => resumeGarminLogin(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: garminKeys.status });
      queryClient.invalidateQueries({
        queryKey: externalProviderKeys.lists(),
      });
    },
    meta: {
      successMessage: i18n.t(
        'hooks.useIntegrations.garminConnectLinkedSuccessfully',
        'Garmin Connect linked successfully!'
      ),
      errorMessage: i18n.t(
        'hooks.useIntegrations.failedToSubmitMFACode',
        'Failed to submit MFA code. Please try again.'
      ),
    },
  });
};
