import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import {
  manualSyncTargets,
  runManualSync,
  sourceDisplayName,
  summarizeManualSync,
  type ManualSyncProviderType,
  type ManualSyncResult,
} from '@workspace/shared';
import {
  MANUAL_SYNC_SLOW_STATUS,
  manualSyncErrorOf,
  postManualSync,
} from '../services/api/manualSyncApi';
import {
  getActiveServerConfig,
  getActiveServerConfigId,
} from '../services/storage';
import {
  useManualSyncStatusStore,
  type ManualSyncStatus,
} from '../stores/manualSyncStatusStore';
import { useManualSyncProviders } from './useManualSyncProviders';
import { useServerConnection } from './useServerConnection';
import { refreshHealthSyncCache } from './refreshHealthSyncCache';
import { invalidateWaterIntakeQueries } from './invalidateWaterIntake';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import {
  bikesQueryKey,
  externalProvidersQueryKey,
  runProgramQueryKey,
} from './queryKeys';
import { getTodayDate } from '../utils/dateUtils';
import type { TranslateFn } from '../localization/translateFn';

/** The store key of a `Sync all` run. */
export const SYNC_ALL_KEY = 'syncAll';

function phaseName(phase: string, t: TranslateFn): string {
  switch (phase) {
    case 'health':
      return t('addSheet.syncPhaseHealth', { defaultValue: 'health' });
    case 'activities':
      return t('addSheet.syncPhaseActivities', { defaultValue: 'activities' });
    case 'nutrition':
      return t('addSheet.syncPhaseNutrition', { defaultValue: 'nutrition' });
    default:
      return phase;
  }
}

/** How a type's results (one row each) read as one item status; null when busy or timed out. */
function statusOfType(
  results: readonly ManualSyncResult[]
): ManualSyncStatus | null {
  const outcomes = results
    .filter((r) => r.outcome.status !== 'busy')
    .map((r) =>
      r.outcome.status === 'failed' &&
      r.outcome.httpStatus === MANUAL_SYNC_SLOW_STATUS
        ? null
        : r.outcome.status
    );
  if (outcomes.length === 0) return null;
  if (outcomes.includes('failed')) return 'failed';
  if (outcomes.includes('partial')) return 'partial';
  if (outcomes.includes(null)) return null;
  return 'ok';
}

function showSummaryToast(
  results: readonly ManualSyncResult[],
  t: TranslateFn
): void {
  const summary = summarizeManualSync(results);
  const names = (list: readonly ManualSyncResult[]) =>
    [...new Set(list.map((r) => sourceDisplayName(r.type)))].join(', ');

  const readOnly = summary.failed.find(
    (r) => r.outcome.status === 'failed' && r.outcome.httpStatus === 403
  );
  if (readOnly) {
    Toast.show({
      type: 'error',
      text1: t('addSheet.syncDoneTitle', { defaultValue: 'Sync finished' }),
      text2: t('addSheet.syncReadOnlyKey', {
        defaultValue: "This API key can only read, so it can't sync.",
      }),
    });
    return;
  }
  const slow = summary.failed.filter(
    (r) =>
      r.outcome.status === 'failed' &&
      r.outcome.httpStatus === MANUAL_SYNC_SLOW_STATUS
  );
  const hardFailed = summary.failed.filter((r) => !slow.includes(r));
  if (hardFailed.length > 0) {
    Toast.show({
      type: 'error',
      text1: t('addSheet.syncDoneTitle', { defaultValue: 'Sync finished' }),
      text2: t('addSheet.syncFailedBody', {
        defaultValue: "Couldn't sync {{providers}}.",
        providers: names(hardFailed),
      }),
    });
    return;
  }
  const partial = summary.partial[0]?.outcome;
  if (partial?.status === 'partial') {
    Toast.show({
      type: 'info',
      text1: t('addSheet.syncDoneTitle', { defaultValue: 'Sync finished' }),
      text2:
        partial.kind === 'garmin'
          ? partial.serviceUnreachable
            ? t('addSheet.syncGarminUnreachable', {
                defaultValue: "The Garmin service isn't reachable.",
              })
            : t('addSheet.syncPartialGarmin', {
                defaultValue: "Garmin synced, but {{phases}} didn't.",
                phases: partial.failedPhases
                  .map((phase) => phaseName(phase, t))
                  .join(', '),
              })
          : t('addSheet.syncPartialZepp', {
              defaultValue:
                'Zepp synced with problems ({{failed}} records failed).',
              failed:
                partial.result.failed + partial.result.workoutDetailsFailed,
            }),
    });
    return;
  }
  if (slow.length > 0) {
    Toast.show({
      type: 'info',
      text1: t('addSheet.syncDoneTitle', { defaultValue: 'Sync finished' }),
      text2: t('addSheet.syncSlow', {
        defaultValue: 'Still syncing on the server. Check back in a minute.',
      }),
    });
    return;
  }
  if (summary.busy.length > 0 && summary.ok === 0) {
    Toast.show({
      type: 'info',
      text1: t('addSheet.syncDoneTitle', { defaultValue: 'Sync finished' }),
      text2: t('addSheet.syncBusy', {
        defaultValue: '{{provider}} is already syncing.',
        provider: names(summary.busy),
      }),
    });
    return;
  }
  Toast.show({
    type: 'success',
    text1: t('addSheet.syncDoneTitle', { defaultValue: 'Sync finished' }),
    text2: t('addSheet.syncDoneBody', {
      count: summary.ok,
      defaultValue_one: '{{count}} service synced',
      defaultValue_other: '{{count}} services synced',
      defaultValue: '{{count}} services synced',
    }),
  });
}

/** Targets being started right now, so a quick second tap is ignored at once. */
const starting = new Set<string>();

/**
 * Syncs connected services from the + sheet (#3621): one type, or all of them
 * one after another. Offline it explains itself and queues nothing. The
 * result lands in the status store (the sheet's spinner and badge), one toast,
 * and a refresh of everything a sync can change.
 */
export function useManualSync() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { isConnected } = useServerConnection();
  const { rows } = useManualSyncProviders();

  const runSync = useCallback(
    async (target: ManualSyncProviderType | typeof SYNC_ALL_KEY) => {
      if (!isConnected) {
        Toast.show({
          type: 'info',
          text1: t('addSheet.syncOffline', {
            defaultValue: 'Syncing needs a connection to your server.',
          }),
        });
        return;
      }
      const serverConfig = await getActiveServerConfig();
      const serverId = serverConfig?.id ?? (await getActiveServerConfigId());
      if (!serverId) return;
      const store = useManualSyncStatusStore.getState();
      const startEpoch = store.epoch;
      const startServerEpoch = store.serverEpoch[serverId] ?? 0;
      const lockKey = `${serverId}:${startEpoch}:${startServerEpoch}:${target}`;
      if (starting.has(lockKey)) return;
      starting.add(lockKey);
      try {
        const runId = `${Date.now()}-${Math.random()}`;
        const records = store.byServer[serverId] ?? {};
        const isRunning = (key: string) => records[key]?.running === true;
        if (isRunning(target)) return;

        const rowsToSync =
          target === SYNC_ALL_KEY
            ? manualSyncTargets(rows).filter(
                (row) => !isRunning(row.provider_type)
              )
            : manualSyncTargets(rows, target);
        if (rowsToSync.length === 0) return;

        const typesRunning = [
          ...new Set(rowsToSync.map((r) => r.provider_type)),
        ];
        store.begin(
          serverId,
          [...typesRunning, ...(target === SYNC_ALL_KEY ? [SYNC_ALL_KEY] : [])],
          runId
        );
        const settledAt = new Map<string, number>();
        let accountChanged = false;
        const hasContextChanged = async () => {
          const current = useManualSyncStatusStore.getState();
          return (
            current.epoch !== startEpoch ||
            (current.serverEpoch[serverId] ?? 0) !== startServerEpoch ||
            (await getActiveServerConfigId()) !== serverId
          );
        };
        let results: ManualSyncResult[] = [];
        let identityChanged = true;
        let syncCompleted = false;
        try {
          results = await runManualSync(
            rowsToSync,
            async (request, item) => {
              if (accountChanged || (await hasContextChanged())) {
                accountChanged = true;
                throw new Error('SERVER_CHANGED');
              }
              try {
                return await postManualSync(
                  request,
                  item,
                  serverConfig ?? undefined
                );
              } finally {
                settledAt.set(item.provider_type, Date.now());
              }
            },
            manualSyncErrorOf
          );
          identityChanged = accountChanged || (await hasContextChanged());
          syncCompleted = true;
        } finally {
          const batchFinishedAt = Date.now();
          const finish = useManualSyncStatusStore.getState().finish;
          for (const type of typesRunning) {
            finish(
              serverId,
              type,
              identityChanged || !syncCompleted
                ? null
                : statusOfType(results.filter((r) => r.type === type)),
              settledAt.get(type) ?? batchFinishedAt,
              runId
            );
          }
          if (target === SYNC_ALL_KEY) {
            const hasTimedOut = results.some(
              (r) =>
                r.outcome.status === 'failed' &&
                r.outcome.httpStatus === MANUAL_SYNC_SLOW_STATUS
            );
            const statuses = typesRunning.map((type) =>
              statusOfType(results.filter((r) => r.type === type))
            );
            finish(
              serverId,
              SYNC_ALL_KEY,
              identityChanged ||
                !syncCompleted ||
                hasTimedOut ||
                statuses.every((s) => s == null)
                ? null
                : statuses.includes('failed')
                  ? 'failed'
                  : statuses.includes('partial')
                    ? 'partial'
                    : 'ok',
              batchFinishedAt,
              runId
            );
          }
        }
        if (identityChanged) return;

        showSummaryToast(results, t);
        // What a sync can change: health data, workouts, drinks, bikes and the
        // providers' own last-sync times.
        const today = getTodayDate();
        refreshHealthSyncCache(queryClient);
        invalidateWaterIntakeQueries(queryClient, today);
        invalidateExerciseCache(queryClient, today);
        void queryClient.invalidateQueries({ queryKey: bikesQueryKey });
        // A synced Garmin run can complete a program workout.
        void queryClient.invalidateQueries({ queryKey: runProgramQueryKey });
        void queryClient.invalidateQueries({
          queryKey: externalProvidersQueryKey,
        });
      } finally {
        starting.delete(lockKey);
      }
    },
    [isConnected, queryClient, rows, t]
  );

  const sync = useCallback(
    async (target: ManualSyncProviderType | typeof SYNC_ALL_KEY) => {
      await runSync(target);
    },
    [runSync]
  );

  return { sync };
}
