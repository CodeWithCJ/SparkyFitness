import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  manualSyncTargets,
  runManualSync,
  summarizeManualSync,
  type ZeppBridgeSyncResult,
} from '@workspace/shared';
import { useToast } from '@/hooks/use-toast';
import { useTranslation } from 'react-i18next';
import { apiCall, HttpApiError } from '@/api/api';
import { handleManualSyncGoogleHealth } from '@/api/Settings/externalProviderService';
import { DataProvider } from '@/types/settings';
import {
  useDiaryInvalidation,
  useGarminStatusInvalidation,
} from '../useInvalidateKeys';
import { externalProviderKeys } from '@/api/keys/settings';
import { garminSyncWarning } from '@/hooks/Integrations/garminSyncWarning';
import { usePreferences } from '@/contexts/PreferencesContext';
import { error as logError } from '@/utils/logging';

/** Providers whose own row (a saved note or counter) moves when a sync runs. */
const REFRESHES_PROVIDER_LIST = new Set([
  'liftosaur',
  'intervals',
  'zeppbridge',
]);

export const useSyncAllMutation = () => {
  const { toast } = useToast();
  const { t } = useTranslation();
  const { loggingLevel } = usePreferences();
  const invalidateSyncData = useDiaryInvalidation();
  const invalidateGarminStatus = useGarminStatusInvalidation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (providers: DataProvider[]) => {
      const targets = manualSyncTargets(providers);

      if (targets.length === 0) {
        throw new Error('NO_PROVIDERS');
      }

      // One provider after another, as before: each answers 200 even when
      // part of it failed, so a partial result is neither a success nor a
      // failure. A 409 "already running" is busy, not a failure.
      const results = await runManualSync(
        targets,
        (request, target) =>
          // Google Health answers before it syncs; its helper waits for the
          // server to finish.
          target.provider_type === 'googlehealth'
            ? handleManualSyncGoogleHealth()
            : apiCall(request.path, {
                method: request.method,
                body: JSON.stringify(request.body),
                suppressErrorToast: true,
              }),
        (error) =>
          error instanceof HttpApiError
            ? { status: error.status, code: error.code }
            : error instanceof Error && /still be running/i.test(error.message)
              ? { status: 408 }
              : {}
      );
      for (const result of results) {
        if (result.outcome.status === 'failed') {
          logError(loggingLevel, 'Manual sync failed:', result);
        }
      }

      // The Garmin status may have moved on success, partial failure or error.
      if (results.some((r) => r.type === 'garmin')) invalidateGarminStatus();
      if (results.some((r) => REFRESHES_PROVIDER_LIST.has(r.type))) {
        queryClient.invalidateQueries({
          queryKey: externalProviderKeys.lists(),
        });
      }

      const summary = summarizeManualSync(results);
      // A later clean Garmin sync must not clear an earlier warning.
      let garminWarning: ReturnType<typeof garminSyncWarning> = null;
      // The last ZeppBridge sync that saved what it could but had records or
      // workout details it could not store; shown with its counts below.
      let zeppBridgeIncomplete: ZeppBridgeSyncResult | null = null;
      for (const result of summary.partial) {
        if (result.outcome.status !== 'partial') continue;
        if (result.outcome.kind === 'garmin') {
          garminWarning = garminSyncWarning(
            {
              failedPhases: result.outcome.failedPhases,
              serviceUnreachable: result.outcome.serviceUnreachable,
            },
            t
          );
        } else {
          zeppBridgeIncomplete = result.outcome.result;
        }
      }
      // An incomplete ZeppBridge sync also counts as a failure, as before.
      const zeppFailures = summary.partial.filter(
        (r) => r.outcome.status === 'partial' && r.outcome.kind === 'zeppbridge'
      ).length;
      const slow = summary.failed.filter(
        (r) => r.outcome.status === 'failed' && r.outcome.httpStatus === 408
      );
      const hardFailedCount = summary.failed.length - slow.length;

      return {
        successCount: summary.ok,
        failCount: hardFailedCount + zeppFailures,
        slow: slow.map(
          (result) =>
            providers.find((p) => p.id === result.providerId)?.provider_name ??
            result.type
        ),
        garminWarning,
        zeppBridgeIncomplete,
        busy: summary.busy.map(
          (result) =>
            providers.find((p) => p.id === result.providerId)?.provider_name ??
            result.type
        ),
      };
    },
    onSuccess: (data) => {
      invalidateSyncData();

      if (data.garminWarning) {
        toast(data.garminWarning);
      }

      if (data.zeppBridgeIncomplete) {
        const zepp = data.zeppBridgeIncomplete;
        toast({
          variant: 'destructive',
          title: t(
            'integrations.zeppbridgeSyncIncompleteTitle',
            'ZeppBridge synced with problems'
          ),
          description: t(
            'integrations.zeppbridgeSyncDetails',
            'Synced: {{sleepImported}} sleep sessions, {{workoutsImported}} workouts ({{workoutDetailsImported}} with route or heart rate), {{metricDays}} days of metrics ({{failed}} failed, {{workoutDetailsFailed}} workout details missing).',
            {
              sleepImported: zepp.sleepImported ?? 0,
              workoutsImported: zepp.workoutsImported ?? 0,
              workoutDetailsImported: zepp.workoutDetailsImported ?? 0,
              workoutDetailsFailed: zepp.workoutDetailsFailed ?? 0,
              metricDays: zepp.metricDays ?? 0,
              failed: zepp.failed ?? 0,
            }
          ),
        });
      }

      if (data.busy.length > 0) {
        toast({
          title: t('common.info', 'Info'),
          description: t('sync.alreadyRunning', {
            provider: [...new Set(data.busy)].join(', '),
            defaultValue: '{{provider}} is already syncing.',
          }),
        });
      }

      if (data.slow.length > 0) {
        toast({
          title: t('common.info', 'Info'),
          description: t(
            'sync.stillRunning',
            '{{provider}} may still be running on the server. Check back in a few minutes.',
            { provider: [...new Set(data.slow)].join(', ') }
          ),
        });
      }

      if (data.successCount > 0) {
        toast({
          title: t('common.success', 'Success'),
          description: t('sync.syncCompleted', {
            count: data.successCount,
            defaultValue: `Successfully synchronized ${data.successCount} provider(s).`,
          }),
        });
      }

      if (data.failCount > 0) {
        toast({
          title: t('common.error', 'Error'),
          description: t('sync.syncFailed', {
            count: data.failCount,
            defaultValue: `Failed to synchronize ${data.failCount} provider(s).`,
          }),
          variant: 'destructive',
        });
      }
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'NO_PROVIDERS') {
        toast({
          title: t('common.info', 'Info'),
          description: t(
            'sync.noActiveProviders',
            'No active providers found to sync.'
          ),
        });
      }
    },
  });
};
