import { importDecision } from './shared/importDestination';
import { hasEnabledExports } from './shared/importMetricStates';
import { healthImportAccount } from './shared/writebackAccount';
import * as TaskManager from 'expo-task-manager';
import {
  cancelCoachNotifications,
  coachIdentityReadyVersion,
  notifyNewCoachMessages,
  waitForCoachIdentityReady,
} from './coachNotificationService';
import * as BackgroundTask from 'expo-background-task';
import type {
  ChoiceFeatureKey,
  FeatureChoicesResponse,
} from '@workspace/shared';
import { registerAllOutboxHandlers } from '../offline/handlers';
import { drainOutbox } from '../offline/syncEngine';
import { accountGeneration as currentAccountGeneration } from '../offline/accountGeneration';
import { remindAboutLongWaitingUploads } from '../offline/waitingReminder';
import { AppState, Platform } from 'react-native';
import { syncHealthData, HealthDataPayload } from './api/healthDataApi';
import { runWriteback } from './writeback';
import { addLog, _flushBuffer } from './LogService';
import { HEALTH_METRICS } from '../HealthMetrics';
import {
  initHealthConnect,
  loadHealthPreference,
  healthReadProvider,
  resetDatabaseInaccessibleCount,
  getDatabaseInaccessibleCount,
  getClientUnavailableCount,
} from './healthConnectService';
import {
  collectHealthData,
  sessionTelemetryOutcomesUsable,
  runSerializedSync,
} from './shared/healthSyncEngine';
import { markEnrichedSessions } from './shared/enrichedSessionCache';
import {
  buildBackgroundWindows,
  MAX_BACKGROUND_LOOKBACK_DAYS,
} from '../utils/syncUtils';
import {
  loadLastSyncedTime,
  saveLastSyncedTime,
  loadBackgroundSyncEnabled,
  savePendingHealthSyncCacheRefresh,
  consumePendingHealthSyncCacheRefresh,
  getActiveServerConfigId,
} from './storage';
import { queryClient } from '../hooks/queryClient';
import { noteFastingSeenOffInBackground } from '../hooks/fastingReadGate';
import { featureChoicesQueryKey } from '../hooks/queryKeys';
import { refreshHealthSyncCache } from '../hooks/refreshHealthSyncCache';
import { isBackfillRunning, markSyncInFlight } from './autoSyncCoordinator';
import { listMedications, listEntries } from './api/medicationsApi';
import { fetchFeatureChoices } from './api/featureChoicesApi';
import {
  cancelMedicationRemindersOfOtherServers,
  reconcileMedicationReminders,
} from './medicationReminderService';
import { retryPendingMedicationActions } from './medicationNotificationHandler';
import { reconcileOralCareReminders } from './oralCareReminderService';
import { syncBedtimeReminders } from './bedtimeReminderService';
import {
  hasScheduledSymptomNudges,
  stopSymptomNudges,
} from './symptomReminderService';
import {
  hasStoredFastGoalNotification,
  stopFastGoalNotifications,
} from '../hooks/useFasting';
import { ensureI18nInitialized } from '../localization/i18n';
import { featureOnState, type FeatureOnState } from '../utils/featureOnState';
import { getTodayDate } from '../utils/dateUtils';
import { hasNotificationPermission } from './notifications';
import { currentServerId } from './notificationServerScope';
import {
  useAppPreferencesStore,
  whenPreferencesHydrated,
} from '../stores/appPreferencesStore';
import {
  BACKGROUND_TELEMETRY_BUDGET,
  createTelemetryRunContext,
} from './shared/telemetryBudget';
import { refreshAndroidWidgetsFromServer } from './androidWidgetSyncService';
import { refreshTrackerWidgetsFromServer } from './trackerWidgetRefresh';

const isAppActive = (): boolean => AppState.currentState === 'active';

const BACKGROUND_TASK_NAME = 'healthDataSync';

// Guard against overlapping syncs from concurrent triggers (background task,
// manual trigger, HealthKit observer). Second caller awaits the in-flight run.
let inflightSync: Promise<void> | null = null;

async function refreshHealthSyncCacheWhenActive() {
  if (isAppActive()) {
    refreshHealthSyncCache(queryClient);
    return;
  }

  await savePendingHealthSyncCacheRefresh();
  if (isAppActive()) {
    await flushPendingHealthSyncCacheRefresh();
  }
}

export const flushPendingHealthSyncCacheRefresh =
  async (): Promise<boolean> => {
    if (!isAppActive()) {
      return false;
    }

    const shouldRefresh = await consumePendingHealthSyncCacheRefresh();
    if (!shouldRefresh) {
      return false;
    }

    refreshHealthSyncCache(queryClient);
    return true;
  };

export const performBackgroundSync = async (taskId: string): Promise<void> => {
  if (inflightSync) {
    addLog(
      `[Background Sync] Sync already in progress, waiting for it to finish (triggered by ${taskId})`,
      'DEBUG'
    );
    return inflightSync;
  }

  const syncDone = markSyncInFlight();
  inflightSync = performBackgroundSyncInternal(taskId).finally(() => {
    inflightSync = null;
    syncDone();
  });
  return inflightSync;
};

/**
 * taskId 'manual-sync' is triggerManualSync — a user explicitly tapping a
 * button while looking at the app (currently only the Dev Tools "Trigger
 * Sync" action). Everything else that reaches this function (the real OS
 * background task, and the iOS 'healthkit-observer' silent-delivery callback)
 * runs with no user present and must stay capped/non-interactive: a route
 * consent dialog cannot be shown headless, and an unbounded per-workout
 * telemetry read has no time budget to respect.
 */
const isForegroundTriggeredSync = (taskId: string): boolean =>
  taskId === 'manual-sync';

const performBackgroundSyncInternal = async (taskId: string): Promise<void> => {
  if (isBackfillRunning()) {
    addLog(
      `[Background Sync] Skipping ${taskId} — history import is running`,
      'INFO'
    );
    return;
  }

  addLog(`[Background Sync] Starting background sync task: ${taskId}`, 'INFO');

  // A health sync that fails (an upload that throws) is rethrown once the
  // reminders below are done, as before.
  let healthSyncFailure: { error: unknown } | null = null;
  try {
    await runBackgroundSync(taskId);
  } catch (error) {
    healthSyncFailure = { error };
  }
  // Once per run, whatever the health sync did: it returns early with no
  // metric on, when the health provider cannot start, on a locked device and
  // after an account change, or fails, and the reminders follow the feature
  // switches all the same.
  try {
    await reconcileRemindersInBackground();
    // Tonight's suggestion follows new sleep and workouts; it logs its own
    // failures, and cancels the reminders when they are off.
    // Its own i18n setup: the reminders above return early with nothing on.
    await whenPreferencesHydrated();
    const bedtimePrefs = useAppPreferencesStore.getState();
    if (bedtimePrefs.bedtimeReminderEnabled) {
      // Not before an identity change has cleared the previous session.
      await waitForCoachIdentityReady();
      await ensureI18nInitialized(bedtimePrefs.languagePreference);
    }
    await syncBedtimeReminders();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await addLog(
      `[Background Sync] Reminder reconciliation failed: ${message}`,
      'ERROR'
    );
  }
  if (healthSyncFailure) throw healthSyncFailure.error;
  // Best effort: the OS decides when this task runs, so uploads of work
  // logged offline also go out on reconnect and when the app opens.
  registerAllOutboxHandlers();
  await drainOutbox('background');
  await remindAboutLongWaitingUploads().catch(() => undefined);
  if (Platform.OS === 'android') {
    try {
      await refreshAndroidWidgetsFromServer();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(
        `[Background Sync] Android widget refresh failed: ${message}`,
        'ERROR'
      );
    }
    try {
      await refreshTrackerWidgetsFromServer();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addLog(
        `[Background Sync] Fasting and medication widget refresh failed: ${message}`,
        'ERROR'
      );
    }
  }
};

const runBackgroundSync = async (taskId: string): Promise<void> => {
  const owner = await healthImportAccount();
  if (!owner) {
    addLog(
      '[Background Sync] Skipping sync because the account could not be verified.',
      'WARNING'
    );
    return;
  }
  const importScope = owner.importKey('');
  // Limits are carried per run rather than via module state so a capped
  // headless run overlapping a foreground sync cannot strip the foreground
  // run's budget or its route-consent UI; see telemetryBudget.ts. Foreground
  // triggers get no cap and may show UI (the user is present to answer a route
  // consent prompt); everything else is capped and headless.
  const telemetry = isForegroundTriggeredSync(taskId)
    ? createTelemetryRunContext({ importScope })
    : createTelemetryRunContext({
        importScope,
        budget: BACKGROUND_TELEMETRY_BUDGET,
        interactive: false,
      });
  return runSerializedSync(async () => {
    if (!owner.current()) return;
    resetDatabaseInaccessibleCount();

    // Approval can arrive between individual switch reads. A paused run must
    // leave the whole selection (and its shared cursor) for the next sync.
    const decision = await importDecision(owner.importKey(''));
    const enabledMetrics: (typeof HEALTH_METRICS)[number][] = [];
    for (const metric of decision === 'allowed' ? HEALTH_METRICS : []) {
      const isEnabled = await loadHealthPreference<boolean>(
        owner.importKey(metric.preferenceKey),
        'permission'
      );
      if (isEnabled === true) {
        enabledMetrics.push(metric);
      }
    }
    const enabledMetricCount = enabledMetrics.length;
    addLog(
      `[Background Sync] Found ${enabledMetricCount} enabled metrics`,
      'INFO'
    );

    const exportEnabledMetrics = async () => {
      if (!owner.current()) return;
      try {
        await runWriteback();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await addLog(
          `[Background Sync] Writeback phase failed: ${message}`,
          'ERROR'
        );
      }
    };

    // Upload consent is destination-specific. An address change resets it
    // without revoking this profile's independent native export choices.
    if (enabledMetricCount === 0) {
      if (
        (await hasEnabledExports(owner)) &&
        owner.current() &&
        (await initHealthConnect())
      )
        await exportEnabledMetrics();
      return;
    }

    // The import cursor is irrelevant to export-only profiles.
    if (!owner.current()) return;
    const lastSyncedTimeStr = await loadLastSyncedTime(owner.importKey(''));
    // Only a confirmed first sync may fall back to the 24-hour window.
    if (lastSyncedTimeStr === undefined) {
      addLog(
        '[Background Sync] Could not read the sync timestamp. Will retry next cycle.',
        'WARNING'
      );
      return;
    }
    addLog(
      `[Background Sync] Last synced: ${lastSyncedTimeStr ?? 'never (defaulting to 24h ago)'}`,
      'INFO'
    );

    // Session reads use the cursor minus a 6h overlap so late-arriving records are
    // still picked up; day-aggregated reads align to start-of-day so complete daily
    // values are sent, never partial-window slices (see buildBackgroundWindows).
    const windows = buildBackgroundWindows(lastSyncedTimeStr);

    addLog(
      `[Background Sync] Syncing sessions from ${windows.sessionStart.toISOString()}, aggregated from ${windows.aggregatedStart.toISOString()} to ${windows.end.toISOString()}`,
      'INFO'
    );

    // The clamp stops a stuck cursor from widening the window every cycle until
    // it can never finish, but the span it drops is genuinely not read by the
    // background task — say so rather than silently skipping it (#2191).
    if (windows.clampedFrom) {
      const skippedDays = Math.round(
        (windows.sessionStart.getTime() - windows.clampedFrom.getTime()) /
          (24 * 60 * 60 * 1000)
      );
      addLog(
        `[Background Sync] Last sync was ${MAX_BACKGROUND_LOOKBACK_DAYS}+ days ago — reading only the last ` +
          `${MAX_BACKGROUND_LOOKBACK_DAYS} days. About ${skippedDays} earlier day(s) ` +
          `(${windows.clampedFrom.toISOString()} to ${windows.sessionStart.toISOString()}) are NOT covered here. ` +
          `Run History Import, or a manual sync with a wider time range, to bring them in.`,
        'WARNING'
      );
    }

    const allData: HealthDataPayload = [];
    const collectedCounts: string[] = [];
    let syncErrors = 0;

    if (!owner.current()) return;
    const healthConnectInitialized = await initHealthConnect();
    if (!healthConnectInitialized) {
      await addLog(
        '[Background Sync] Health provider initialization failed — skipping health reads and timestamp update; will retry next cycle. Check provider availability and health permissions in Settings.',
        'WARNING'
      );
      return;
    }

    const configId =
      typeof getActiveServerConfigId === 'function'
        ? await getActiveServerConfigId()
        : null;
    if (!owner.current()) return;
    const runId =
      typeof healthReadProvider.beginRun === 'function'
        ? (healthReadProvider.beginRun(owner.importKey('')) ?? undefined)
        : undefined;

    try {
      const outcomes = await collectHealthData(
        healthReadProvider,
        enabledMetrics,
        windows,
        {
          timeoutLabelPrefix: 'Background query',
          telemetry,
          current: owner.current,
          configId: owner.importKey(''),
          runId,
        }
      );

      // Staged telemetry keys are only committable when the session read itself
      // completed; see sessionTelemetryOutcomesUsable.
      const telemetryUsable = sessionTelemetryOutcomesUsable(outcomes);

      for (const outcome of outcomes) {
        const metric = outcome.metric;

        if (outcome.status === 'skipped') {
          syncErrors++;
          addLog(
            `[Background Sync] Skipping ${metric.defaultLabel} because an earlier metric timed out; will retry next cycle`,
            'WARNING'
          );
        } else if (outcome.status === 'fulfilled') {
          if (outcome.data.length > 0) {
            // Per-record push: spreading a day of per-sample records (e.g.
            // continuous heart rate) into one call can exceed the engine's
            // argument limit and throw RangeError.
            for (const record of outcome.data) {
              allData.push(record);
            }
            collectedCounts.push(`${metric.id}: ${outcome.data.length}`);
          }
          if (outcome.error) {
            syncErrors++;
            addLog(
              `[Background Sync] ${metric.defaultLabel} completed with read errors: ${outcome.error}`,
              'WARNING'
            );
          }
        } else {
          syncErrors++;
          addLog(
            `[Background Sync] Error syncing ${metric.defaultLabel}: ${outcome.error}`,
            'ERROR'
          );
        }
      }

      const inaccessibleCount = getDatabaseInaccessibleCount();

      // One line for the whole run instead of one error per metric. The reads
      // already surfaced errors, which hold the cursor — this just makes the cause
      // legible in the exported diagnostic (#2191).
      const clientUnavailableCount = getClientUnavailableCount();
      if (clientUnavailableCount > 0) {
        addLog(
          `[Background Sync] Health Connect was unavailable for ${clientUnavailableCount} metric read(s) ` +
            `(the client disconnects when the app is backgrounded or the provider updates). ` +
            `Reconnect was attempted once; unread metrics hold the sync timestamp and retry next cycle.`,
          'WARNING'
        );
      }

      if (inaccessibleCount > 0 && allData.length === 0) {
        await addLog(
          `[Background Sync] Device appears locked — ${inaccessibleCount} HealthKit query(s) returned database inaccessible ` +
            `(${enabledMetricCount} metric(s) enabled). Skipping timestamp update; will retry next cycle.`,
          'WARNING'
        );
        return;
      }

      if (inaccessibleCount > 0) {
        addLog(
          `[Background Sync] Partial data collected — ${inaccessibleCount} query(s) hit database inaccessible, ` +
            `but ${allData.length} records were still collected. Proceeding with sync.`,
          'WARNING'
        );
      }

      const currentConfigId =
        typeof getActiveServerConfigId === 'function'
          ? await getActiveServerConfigId()
          : null;
      if (!owner.current() || currentConfigId !== configId) {
        healthReadProvider.cancelWaterDeletionRun?.(runId);
        await addLog(
          '[Background Sync] Active account changed during sync; aborted.',
          'WARNING'
        );
        return;
      }

      if (allData.length > 0) {
        addLog(
          `[Background Sync] Collected ${allData.length} records (${collectedCounts.join(', ')})`,
          'INFO'
        );
        addLog(
          `[Background Sync] Sending ${allData.length} records to server`,
          'INFO'
        );
        const uploadSummary = await syncHealthData(allData, owner);
        // Only a fully accepted upload commits the telemetry reuse cache; see the
        // invariant on markEnrichedSessions.
        if ((uploadSummary?.recordErrors?.length ?? 0) === 0) {
          if (telemetryUsable) {
            await markEnrichedSessions(
              telemetry.importScope,
              telemetry.drainCollected()
            );
          }
          await healthReadProvider.commitRun?.(runId);
        }
        await refreshHealthSyncCacheWhenActive();

        if (syncErrors > 0) {
          addLog(
            `[Background Sync] Skipping timestamp update — ${syncErrors} metric(s) had errors, will retry from same window`,
            'WARNING'
          );
        } else {
          await saveLastSyncedTime(owner.importKey(''));
        }

        await addLog(
          `[Background Sync] Sync completed successfully${syncErrors > 0 ? ` (${syncErrors} metric(s) had errors)` : ''}`,
          'INFO'
        );
      } else {
        await healthReadProvider.commitRun?.(runId);
        await addLog(
          `[Background Sync] No health data collected to sync${syncErrors > 0 ? ` (${syncErrors} metric(s) had errors)` : ''}`,
          'INFO'
        );
      }

      // Outbound phase: SparkyFitness diary → OS health store (Health Connect on
      // Android, HealthKit on iOS; resolved via ./writeback). Runs regardless of
      // inbound results and in its own try/catch so a writeback failure never affects
      // the inbound sync or its cursor above.
      await exportEnabledMetrics();
    } finally {
      if (runId != null) {
        healthReadProvider.cancelWaterDeletionRun?.(runId);
      }
    }
  });
};

/**
 * Whether a newer read of the feature choices than the one this run started at
 * `readStartedAt` says something else about `feature`: the app, running in
 * the same JS runtime (a HealthKit observer run, or a manual sync), learned
 * it meanwhile and reconciles the reminders itself. A headless run has an
 * empty query cache, so its own read stands.
 */
const featureStateChangedSince = (
  feature: ChoiceFeatureKey,
  readStartedAt: number,
  featureState: FeatureOnState
): boolean => {
  const cached = queryClient.getQueryState<FeatureChoicesResponse | null>(
    featureChoicesQueryKey
  );
  if (!cached || cached.data === undefined) return false;
  if (cached.dataUpdatedAt <= readStartedAt) return false;
  return featureOnState(feature, cached.data) !== featureState;
};

/** One read of the feature choices, shared by the reminder passes of a run:
 * the answer (null from a server older than Features), or undefined with why
 * there is none. */
interface FeatureChoicesRead {
  response: FeatureChoicesResponse | null | undefined;
  failure: string;
  startedAt: number;
}

const readFeatureChoices = async (): Promise<FeatureChoicesRead> => {
  const startedAt = Date.now();
  try {
    return {
      response: await fetchFeatureChoices(),
      failure: 'empty answer',
      startedAt,
    };
  } catch (error) {
    return {
      response: undefined,
      failure: error instanceof Error ? error.message : String(error),
      startedAt,
    };
  }
};

/**
 * Reconciles the reminders that follow a feature switch (#3487): medication
 * and brushing reminders, and the fasting goal alerts and symptom episode
 * nudges (only stopped here). The choices are read once, and only when one of
 * them is wanted; each pass runs even when another fails.
 */
const reconcileRemindersInBackground = async (): Promise<void> => {
  await whenPreferencesHydrated();
  const prefs = useAppPreferencesStore.getState();
  const medicationsWanted =
    prefs.medicationRemindersEnabled && prefs.notificationsEnabled;
  // With brushing reminders off, the app cancelled them when the setting
  // changed; nothing here schedules them.
  const brushingWanted =
    prefs.oralCareRemindersEnabled && prefs.notificationsEnabled;
  // Only the app schedules the fasting goal alerts, from the fast it reads; a
  // run can only stop them, so it looks only while one is on record.
  const fastingAlertStored =
    prefs.fastingGoalNotificationsEnabled &&
    prefs.notificationsEnabled &&
    (await hasStoredFastGoalNotification());
  // Only the app brings symptom nudges back (it reads the ongoing episodes);
  // a run can only stop them, so it looks only while one is scheduled.
  // Scheduling one never checked a preference, so neither does this.
  const symptomNudgeScheduled = await hasScheduledSymptomNudges();
  const coachesEnabled =
    prefs.coachNotificationsEnabled && prefs.notificationsEnabled;
  const coachServerId = coachesEnabled ? await currentServerId() : null;
  const coachesWanted =
    coachesEnabled &&
    Boolean(coachServerId) &&
    (await hasNotificationPermission());

  const logFailure = async (kind: string, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    await addLog(
      `[Background Sync] ${kind} reminder reconciliation failed: ${message}`,
      'ERROR'
    );
  };

  if (!medicationsWanted) {
    // The fetches are skipped but the reconcile still runs, so any pending
    // reminders get cancelled.
    try {
      await reconcileMedicationReminders([], [], { active: false });
    } catch (error) {
      await logFailure('Medication', error);
    }
  }
  if (!coachesEnabled) {
    try {
      await cancelCoachNotifications();
    } catch (error) {
      await logFailure('Coach', error);
    }
  }
  if (
    !medicationsWanted &&
    !brushingWanted &&
    !fastingAlertStored &&
    !symptomNudgeScheduled &&
    !coachesWanted
  )
    return;
  // A run with the app closed has not set up i18n, so the reminders below
  // (and their Android channel names) would be written in English, or with
  // empty texts.
  await ensureI18nInitialized(prefs.languagePreference);

  // The medication passes are bound to the account signed in now and to the
  // server active now. One read before an account change (another server, or
  // another account on the same one) is dropped when it reaches the queue,
  // and one that runs after a switch to another server does nothing (an
  // unreadable id binds nothing). The reads below follow whichever account
  // is signed in when each one is sent, so the account is taken before them.
  // Wait for any in-flight identity change / cookie sweep before capturing the
  // account scope and reading feature choices once for the reminder passes.
  await waitForCoachIdentityReady();
  const coachIdentityVersion = coachIdentityReadyVersion();
  const accountGeneration = currentAccountGeneration();
  let serverId: string | null | undefined;
  try {
    serverId =
      typeof getActiveServerConfigId === 'function'
        ? await getActiveServerConfigId()
        : undefined;
  } catch {
    serverId = undefined;
  }
  const read = await readFeatureChoices();

  if (medicationsWanted) {
    try {
      await reconcileMedicationRemindersInBackground(read, {
        accountGeneration,
        serverId,
      });
    } catch (error) {
      await logFailure('Medication', error);
    }
  }
  if (brushingWanted) {
    try {
      await reconcileBrushingRemindersInBackground(read, accountGeneration);
    } catch (error) {
      await logFailure('Brushing', error);
    }
  }
  if (fastingAlertStored) {
    try {
      await stopFastingGoalAlertsInBackground(read, accountGeneration);
    } catch (error) {
      await logFailure('Fasting goal', error);
    }
  }
  if (symptomNudgeScheduled) {
    try {
      await stopSymptomNudgesInBackground(read, accountGeneration);
    } catch (error) {
      await logFailure('Symptom nudge', error);
    }
  }
  if (coachesWanted && coachServerId) {
    try {
      await notifyCoachesInBackground(read, {
        accountGeneration,
        serverId: coachServerId,
        coachIdentityVersion,
      });
    } catch (error) {
      await logFailure('Coach', error);
    }
  }
};

/**
 * Checks unread coach messages with the run's shared feature-choice read,
 * yielding to the app whenever the choices changed or the active account/server
 * switched while earlier reminder passes ran.
 */
const notifyCoachesInBackground = async (
  read: FeatureChoicesRead,
  bound: {
    accountGeneration: number;
    serverId: string;
    coachIdentityVersion: number;
  }
): Promise<void> => {
  const featureState = featureOnState('aiCoaches', read.response);
  if (featureState === 'unknown') {
    await addLog(
      `[Background Sync] Coach notifications skipped: feature choices could not be read (${read.failure})`,
      'WARNING'
    );
    return;
  }
  if (
    currentAccountGeneration() !== bound.accountGeneration ||
    (await currentServerId()) !== bound.serverId
  ) {
    await addLog(
      '[Background Sync] Coach notifications left to the app: the account changed during the run',
      'DEBUG'
    );
    return;
  }
  if (featureStateChangedSince('aiCoaches', read.startedAt, featureState)) {
    const activeServerId = await currentServerId();
    const cached = queryClient.getQueryState<FeatureChoicesResponse | null>(
      featureChoicesQueryKey
    );
    if (
      cached?.data !== undefined &&
      featureOnState('aiCoaches', cached.data) === 'off' &&
      currentAccountGeneration() === bound.accountGeneration &&
      activeServerId === bound.serverId
    ) {
      await cancelCoachNotifications(bound.serverId, bound.accountGeneration);
    }
    await addLog(
      '[Background Sync] Coach notifications left to the app: it read the feature choices again meanwhile',
      'DEBUG'
    );
    return;
  }
  await notifyNewCoachMessages({
    featureChoices: read.response,
    expectedAccountGeneration: bound.accountGeneration,
    expectedServerId: bound.serverId,
    expectedIdentityReadyVersion: bound.coachIdentityVersion,
  });
};

/**
 * Reconciles medication reminders against fresh server schedules, while the
 * reminder preferences want them. Medications turned off in Settings →
 * Features (#3487) cancels them. When the choices cannot be read the active
 * server's reminders are left exactly as they are: a run that cannot tell
 * must not cancel reminders the person wants, nor bring back ones they turned
 * off. Those of a server switched away from still stop, and waiting Taken /
 * Skip presses are replayed. A reconcile is the last caller's (see
 * `reconcileMedicationReminders`), so this run never reconciles on a state
 * the app has read differently since: the app owns that one.
 */
const reconcileMedicationRemindersInBackground = async (
  read: FeatureChoicesRead,
  bound: { accountGeneration: number; serverId: string | null | undefined }
): Promise<void> => {
  const featureState = featureOnState('medications', read.response);
  if (featureState === 'unknown') {
    await addLog(
      `[Background Sync] Medication reminders left as they are: feature choices could not be read (${read.failure})`,
      'WARNING'
    );
    // The reconcile that would replay waiting presses is not run; the replay
    // checks whose they are and does nothing when none wait.
    await retryPendingMedicationActions();
    await cancelMedicationRemindersOfOtherServers();
    return;
  }

  const deferToNewerRead = async (): Promise<boolean> => {
    if (
      !featureStateChangedSince('medications', read.startedAt, featureState)
    ) {
      return false;
    }
    await addLog(
      '[Background Sync] Medication reminders left to the app: it read the feature choices again meanwhile',
      'DEBUG'
    );
    return true;
  };

  if (featureState === 'off') {
    if (await deferToNewerRead()) return;
    await reconcileMedicationReminders([], [], {
      active: false,
      serverId: bound.serverId,
      accountGeneration: bound.accountGeneration,
    });
    return;
  }

  const today = getTodayDate();
  const [medications, entries] = await Promise.all([
    listMedications({ activeOnly: true }),
    listEntries({ fromDate: today, toDate: today }),
  ]);
  if (await deferToNewerRead()) return;
  await reconcileMedicationReminders(medications, entries, {
    active: true,
    serverId: bound.serverId,
    accountGeneration: bound.accountGeneration,
  });
};

/**
 * Brushing reminders follow Oral care in Settings → Features (#3487), so a
 * switch made on another phone applies here without opening the app: off
 * cancels them and clears those shown; on schedules the preference times,
 * unless the scheduled ones are already those times in today's language
 * (`skipWhenCurrent`), so a run does not rewrite them every time. When the
 * choices cannot be read they are left exactly as they are, and a state the
 * app has read differently since (checked again right before the reconcile)
 * is the app's to apply, as is everything after an account change during the
 * run: the choices belong to the account the run started for. They hold no
 * account data, so they are not bound to a server.
 */
const reconcileBrushingRemindersInBackground = async (
  read: FeatureChoicesRead,
  accountGeneration: number
): Promise<void> => {
  const featureState = featureOnState('oralCare', read.response);
  if (featureState === 'unknown') {
    await addLog(
      `[Background Sync] Brushing reminders left as they are: feature choices could not be read (${read.failure})`,
      'WARNING'
    );
    return;
  }
  if (featureStateChangedSince('oralCare', read.startedAt, featureState)) {
    await addLog(
      '[Background Sync] Brushing reminders left to the app: it read the feature choices again meanwhile',
      'DEBUG'
    );
    return;
  }
  // The choices were read for the account signed in when the run started;
  // after a switch they say nothing about the one signed in now.
  if (currentAccountGeneration() !== accountGeneration) {
    await addLog(
      '[Background Sync] Brushing reminders left to the app: the account changed during the run',
      'DEBUG'
    );
    return;
  }
  const prefs = useAppPreferencesStore.getState();
  if (!prefs.oralCareRemindersEnabled || !prefs.notificationsEnabled) return;
  await reconcileOralCareReminders({
    mode: featureState === 'on' ? 'on' : 'off',
    times: prefs.oralCareReminderTimes,
    dismissDelivered: featureState === 'off',
    skipWhenCurrent: true,
  });
};

/**
 * The fasting goal alerts follow Fasting in Settings → Features (#3487), so
 * turning it off on another phone stops them without opening the app: they
 * are cancelled and those shown are cleared. A run never schedules them, so
 * on, a state not known, a state the app has read differently since and an
 * account change during the run all leave them to the app.
 */
const stopFastingGoalAlertsInBackground = async (
  read: FeatureChoicesRead,
  accountGeneration: number
): Promise<void> => {
  const featureState = featureOnState('fasting', read.response);
  if (featureState === 'unknown') {
    await addLog(
      `[Background Sync] Fasting goal alerts left as they are: feature choices could not be read (${read.failure})`,
      'WARNING'
    );
    return;
  }
  if (featureState === 'on') return;
  if (featureStateChangedSince('fasting', read.startedAt, featureState)) {
    await addLog(
      '[Background Sync] Fasting goal alerts left to the app: it read the feature choices again meanwhile',
      'DEBUG'
    );
    return;
  }
  // The choices were read for the account signed in when the run started.
  if (currentAccountGeneration() !== accountGeneration) {
    await addLog(
      '[Background Sync] Fasting goal alerts left to the app: the account changed during the run',
      'DEBUG'
    );
    return;
  }
  // The app, if it runs in this JS runtime, may still have fasting as on in
  // its cache: it schedules nothing until it has read fasting on again and
  // then the fast.
  noteFastingSeenOffInBackground();
  await stopFastGoalNotifications();
};

/**
 * The ongoing symptom episode nudges follow Symptoms in Settings → Features
 * (#3487), so turning it off on another phone stops them without opening the
 * app: they are kept on the phone, cancelled, and those shown are cleared. A
 * run never brings them back (that needs the ongoing episodes, which the app
 * reads), so on, a state not known, a state the app has read differently
 * since and an account change during the run all leave them to the app.
 */
const stopSymptomNudgesInBackground = async (
  read: FeatureChoicesRead,
  accountGeneration: number
): Promise<void> => {
  const featureState = featureOnState('symptoms', read.response);
  if (featureState === 'unknown') {
    await addLog(
      `[Background Sync] Symptom nudges left as they are: feature choices could not be read (${read.failure})`,
      'WARNING'
    );
    return;
  }
  if (featureState === 'on') return;
  if (featureStateChangedSince('symptoms', read.startedAt, featureState)) {
    await addLog(
      '[Background Sync] Symptom nudges left to the app: it read the feature choices again meanwhile',
      'DEBUG'
    );
    return;
  }
  // The choices were read for the account signed in when the run started.
  if (currentAccountGeneration() !== accountGeneration) {
    await addLog(
      '[Background Sync] Symptom nudges left to the app: the account changed during the run',
      'DEBUG'
    );
    return;
  }
  await stopSymptomNudges();
};

TaskManager.defineTask(BACKGROUND_TASK_NAME, async () => {
  addLog('[Background Sync] Task invoked by OS', 'INFO');
  try {
    await performBackgroundSync(BACKGROUND_TASK_NAME);
    // Flush logs before returning — iOS may suspend the app immediately after
    // the task completes, before the 5-second flush timer fires.
    await _flushBuffer();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await addLog(`[Background Sync] Task failed: ${message}`, 'ERROR');
    await _flushBuffer();
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export const configureBackgroundSync = async (): Promise<void> => {
  try {
    const enabled = await loadBackgroundSyncEnabled();
    if (!enabled) {
      await BackgroundTask.unregisterTaskAsync(BACKGROUND_TASK_NAME).catch(
        () => {}
      );
      // Disabled temporarily due to log flooding
      // addLog('[Background Sync] Background sync disabled, task unregistered', 'DEBUG');
      return;
    }

    await BackgroundTask.registerTaskAsync(BACKGROUND_TASK_NAME, {
      minimumInterval: 240, // minutes; Android respects this roughly, iOS treats it as a hint
    });
    // const status = await BackgroundTask.getStatusAsync();
    // // if (status === BackgroundTask.BackgroundTaskStatus.Available) {
    // //   addLog('[Background Sync] Background task registered successfully', 'INFO');
    // // } else {
    // //   addLog('[Background Sync] Background task registration skipped (restricted environment)', 'WARNING');
    // // }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[Background Sync] Failed to register background task: ${message}`,
      'ERROR'
    );
  }
};

export const stopBackgroundSync = async (): Promise<void> => {
  try {
    await BackgroundTask.unregisterTaskAsync(BACKGROUND_TASK_NAME);
    addLog('[Background Sync] Background task unregistered', 'INFO');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[Background Sync] Background task failed to stop: ${message}`,
      'ERROR'
    );
  }
};

export const triggerManualSync = async (): Promise<void> => {
  addLog('[Background Sync] Manual sync triggered', 'INFO');
  await performBackgroundSync('manual-sync');
};
