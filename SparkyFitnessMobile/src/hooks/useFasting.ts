import { useEffect } from 'react';
import { useAppLocale } from '../localization';
import { AppState } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FastingOutcomeFields } from '@workspace/shared';

import {
  fetchCurrentFast,
  fetchFastingHistory,
  fetchFastingStats,
  fetchFastingPreferences,
  fetchFastingRange,
  updateFastingPreferences,
  startFast,
  endFast,
  addManualFast,
  updateFast,
  deleteFast,
} from '../services/api/fastingApi';
import {
  FASTING_GOAL_ALERT_KIND,
  FASTING_GOAL_CATEGORY,
  cancelScheduledNotification,
  cancelScheduledNotificationsMatching,
  dismissDeliveredFastGoalAlerts,
  dismissDeliveredNotification,
  hasNotificationPermission,
  scheduleFastGoalNotification,
  scheduleFastPreEndNotification,
} from '../services/notifications';
import { addLog } from '../services/LogService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { FeatureOnState } from '../utils/featureOnState';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import {
  fastingCurrentQueryKey,
  fastingHistoryQueryKey,
  fastingPreferencesQueryKey,
  fastingRangeQueryKey,
  fastingRootQueryKey,
  fastingStatsQueryKey,
} from './queryKeys';
import type { FastingLog, FastingPreferencesUpdate } from '../types/fasting';

// Fasting changes can shift the calorie picture, so mutations also nudge the
// dashboard's daily summary. `dailySummaryQueryKey` is `['dailySummary', date]`,
// so a prefix invalidation hits every cached day.
const dailySummaryRootKey = ['dailySummary'] as const;

interface QueryOptions {
  enabled?: boolean;
}

export function useCurrentFast(options?: QueryOptions) {
  const enabled = options?.enabled ?? true;
  const query = useQuery({
    queryKey: fastingCurrentQueryKey,
    queryFn: () => fetchCurrentFast(),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled, 0);
  return query;
}

export function useFastingStats(options?: QueryOptions) {
  const enabled = options?.enabled ?? true;
  const query = useQuery({
    queryKey: fastingStatsQueryKey,
    queryFn: fetchFastingStats,
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled, 0);
  return query;
}

export function useFastingHistory(
  limit = 1,
  offset = 0,
  options?: QueryOptions
) {
  const enabled = options?.enabled ?? true;
  const query = useQuery({
    queryKey: fastingHistoryQueryKey(limit, offset),
    queryFn: () => fetchFastingHistory({ limit, offset }),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);
  return query;
}

export function useFastingRange(
  startDate: string,
  endDate: string,
  options?: QueryOptions
) {
  const enabled = options?.enabled ?? true;
  return useQuery({
    queryKey: fastingRangeQueryKey(startDate, endDate),
    queryFn: () => fetchFastingRange(startDate, endDate),
    enabled,
  });
}

export function useFastingPreferences(options?: QueryOptions) {
  return useQuery({
    queryKey: fastingPreferencesQueryKey,
    queryFn: fetchFastingPreferences,
    enabled: options?.enabled ?? true,
  });
}

export function useUpdateFastingPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (updates: FastingPreferencesUpdate) =>
      updateFastingPreferences(updates),
    onSuccess: (saved) => {
      queryClient.setQueryData(fastingPreferencesQueryKey, saved);
      // Turning auto-calculate on/off or changing the protocol/threshold
      // changes what `/current`, history, stats and the report return.
      queryClient.invalidateQueries({ queryKey: fastingRootQueryKey });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootKey });
    },
  });
}

export function useStartFast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      startTime: string;
      targetEndTime: string;
      fastingType: string;
    }) => startFast(params),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: fastingRootQueryKey });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootKey });
    },
  });
}

export function useEndFast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      id: string;
      startTime: string;
      endTime: string;
      outcome?: FastingOutcomeFields;
    }) => endFast(params),
    onSuccess: () => {
      // Eagerly cancel the goal notification — the reconciler will also catch
      // this once `/current` refetches to null, but eager cancel is snappier.
      void cancelFastGoalNotification();
      queryClient.invalidateQueries({ queryKey: fastingRootQueryKey });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootKey });
    },
  });
}

// Edits/deletes target a specific past (or active) fasting log, distinct from
// the start/end flows above. Both invalidate the same fasting + daily-summary
// roots so the history sheet, card, and detail screen all refresh together.
export function useUpdateFast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      updates,
    }: {
      id: string;
      updates: Partial<FastingLog>;
    }) => updateFast(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: fastingRootQueryKey });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootKey });
    },
  });
}

/** Adds a fast that already happened (#2502). */
export function useAddManualFast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      startTime: string;
      endTime: string;
      fastingType?: string;
      outcome?: FastingOutcomeFields;
    }) => addManualFast(params),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: fastingRootQueryKey });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootKey });
    },
  });
}

export function useDeleteFast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteFast(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: fastingRootQueryKey });
      queryClient.invalidateQueries({ queryKey: dailySummaryRootKey });
    },
  });
}

// ---------------------------------------------------------------------------
// Goal-notification reconciliation
//
// The goal notification is driven by *observed* active-fast state (not just the
// start mutation) so a fast started on the web / another device still notifies.
// Reconciliation must run in exactly ONE mounted place — the always-mounted
// `FastingGoalReconciler` in `App.tsx` via `useFastingGoalReconciler` — so
// the card and detail consumers never race to double-schedule. A single record
// (keyed by fast id + target time) is persisted; every change to the alerts
// runs one after another (see `enqueueGoalChange`).
// ---------------------------------------------------------------------------

const DEFAULT_PRE_END_ALERT_MINUTES = 30;
const GOAL_NOTIF_STORAGE_KEY = '@Fasting:goalNotificationId';

/** How the alerts are reconciled: `on` schedules them for the active fast;
 * `keep` is for while it is not known whether fasting is on (#3487): it keeps
 * alerts already scheduled in step with the fast (cancelled once it has ended,
 * moved when its goal changed) and never schedules where none are, so it
 * never asks for notification permission. */
export type FastGoalReconcileMode = 'on' | 'keep';

// Changes to the alerts run one after another, for the app and the background
// task alike: turning fasting off while an alert is being scheduled (behind a
// permission prompt, say) then cancels it once it is there instead of missing
// it, and two reconciles cannot schedule the same alert twice.
let goalQueue: Promise<void> = Promise.resolve();

function enqueueGoalChange(change: () => Promise<void>): Promise<void> {
  const run = goalQueue.then(change);
  goalQueue = run.catch(() => undefined);
  return run;
}

interface StoredGoalNotification {
  fastId: string;
  target: string | null;
  notificationId: string;
  preEndNotificationId?: string | null;
  preEndMinutes?: number | null;
  language?: string | null;
}

async function readStoredGoalNotification(): Promise<StoredGoalNotification | null> {
  try {
    const raw = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGoalNotification>;
    if (
      typeof parsed?.fastId === 'string' &&
      (typeof parsed?.notificationId === 'string' ||
        typeof parsed?.preEndNotificationId === 'string')
    ) {
      return {
        fastId: parsed.fastId,
        // `target` was added later; a missing/invalid value reads as null so an
        // upgraded record is treated as stale and rescheduled, not orphaned.
        target: typeof parsed.target === 'string' ? parsed.target : null,
        notificationId: parsed.notificationId ?? '',
        preEndNotificationId:
          typeof parsed.preEndNotificationId === 'string'
            ? parsed.preEndNotificationId
            : null,
        preEndMinutes:
          typeof parsed.preEndMinutes === 'number'
            ? parsed.preEndMinutes
            : null,
        language: typeof parsed.language === 'string' ? parsed.language : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function clearStoredGoalNotification(
  notificationId: string | null,
  preEndNotificationId?: string | null
): Promise<void> {
  if (notificationId) {
    await cancelScheduledNotification(notificationId);
  }
  if (preEndNotificationId) {
    await cancelScheduledNotification(preEndNotificationId);
  }
  try {
    await AsyncStorage.removeItem(GOAL_NOTIF_STORAGE_KEY);
  } catch {
    // best-effort
  }
}

/**
 * Cancels and forgets any scheduled goal notification. When `fastId` is
 * provided, only cancels if the stored notification belongs to that exact
 * fast so ending an older fast or switching accounts cannot clear a newer
 * fast's reminder.
 */
export function cancelFastGoalNotification(fastId?: string): Promise<void> {
  return enqueueGoalChange(async () => {
    const stored = await readStoredGoalNotification();
    if (stored && (fastId === undefined || stored.fastId === fastId)) {
      await clearStoredGoalNotification(
        stored.notificationId,
        stored.preEndNotificationId
      );
    }
    await cancelScheduledNotificationsMatching((n) => {
      const isFastingGoal =
        n.content.data?.kind === FASTING_GOAL_ALERT_KIND ||
        n.content.categoryIdentifier === FASTING_GOAL_CATEGORY;
      if (!isFastingGoal) return false;
      if (fastId === undefined) return true;
      return (
        n.content.data?.fastId === undefined ||
        n.content.data?.fastId === fastId
      );
    });
  });
}

/**
 * Fasting turned off in Settings → Features (#3487): cancels the goal and
 * pre-goal alerts, clears every one already shown from the notification tray
 * (an ended fast's too), and forgets them, so turning fasting back on
 * schedules them again for a fast still running. The notification
 * preferences are never written.
 */
export function stopFastGoalNotifications(): Promise<void> {
  return enqueueGoalChange(async () => {
    const stored = await readStoredGoalNotification();
    if (stored) {
      await clearStoredGoalNotification(
        stored.notificationId,
        stored.preEndNotificationId
      );
      // A delivered notification keeps the id it was scheduled with; this
      // also clears one an older app version scheduled without its kind.
      for (const id of [stored.notificationId, stored.preEndNotificationId]) {
        if (id) await dismissDeliveredNotification(id);
      }
    }
    await cancelScheduledNotificationsMatching(
      (n) =>
        n.content.data?.kind === FASTING_GOAL_ALERT_KIND ||
        n.content.categoryIdentifier === FASTING_GOAL_CATEGORY
    );
    await dismissDeliveredFastGoalAlerts();
  });
}

/** Whether a goal alert is on record, so the background task reads the
 * feature choices for fasting only when there is something to stop. */
export async function hasStoredFastGoalNotification(): Promise<boolean> {
  return (await readStoredGoalNotification()) !== null;
}

/**
 * Reconciles the scheduled goal notification against the observed active fast.
 * Idempotent: re-running with the same active fast is a no-op (the persisted
 * record keyed by fast id + target time short-circuits). A changed target
 * reschedules. Never schedules when the target is null or already past (the
 * latter is guarded inside `scheduleFastGoalNotification`). Without
 * `preEndMinutes`, `on` uses the default and `keep` the stored alert's own.
 */
export function reconcileFastGoalNotification(
  currentFast: FastingLog | null,
  language?: string,
  preEndMinutes?: number,
  mode: FastGoalReconcileMode = 'on'
): Promise<void> {
  return enqueueGoalChange(() =>
    reconcileNow(currentFast, language, preEndMinutes, mode)
  );
}

async function reconcileNow(
  currentFast: FastingLog | null,
  language: string | undefined,
  wantedPreEndMinutes: number | undefined,
  mode: FastGoalReconcileMode
): Promise<void> {
  // Callers fire this with `void`, so a thrown error (from notification
  // scheduling or AsyncStorage) would surface as an unhandled rejection.
  // Contain it here.
  try {
    let stored = await readStoredGoalNotification();
    // Not known whether fasting is on: nothing is scheduled where nothing was.
    if (mode === 'keep' && !stored) return;
    const preEndMinutes =
      wantedPreEndMinutes ??
      (mode === 'keep' ? stored?.preEndMinutes : null) ??
      DEFAULT_PRE_END_ALERT_MINUTES;

    // No active fast or currently in eating window → cancel any scheduled goal notification.
    if (
      !currentFast ||
      currentFast.status !== 'ACTIVE' ||
      currentFast.is_eating_window
    ) {
      if (stored) {
        await clearStoredGoalNotification(
          stored.notificationId,
          stored.preEndNotificationId
        );
      }
      await cancelScheduledNotificationsMatching(
        (n) =>
          n.content.data?.kind === FASTING_GOAL_ALERT_KIND ||
          n.content.categoryIdentifier === FASTING_GOAL_CATEGORY
      );
      return;
    }

    // A stored notification belonging to a different fast is stale — drop it.
    if (stored && stored.fastId !== currentFast.id) {
      const staleFastId = stored.fastId;
      await clearStoredGoalNotification(
        stored.notificationId,
        stored.preEndNotificationId
      );
      await cancelScheduledNotificationsMatching(
        (n) =>
          (n.content.data?.kind === FASTING_GOAL_ALERT_KIND ||
            n.content.categoryIdentifier === FASTING_GOAL_CATEGORY) &&
          (n.content.data?.fastId === undefined ||
            n.content.data?.fastId === staleFastId)
      );
      stored = null;
      // Its fast is over; a fast started since gets none until fasting is
      // known to be on.
      if (mode === 'keep') return;
    }

    const target = currentFast.target_end_time;

    // Elapsed-only fast (no goal) → never schedule; drop a lingering id if the
    // target was cleared on this same fast.
    if (!target) {
      if (stored) {
        await clearStoredGoalNotification(
          stored.notificationId,
          stored.preEndNotificationId
        );
      }
      return;
    }

    // A stored notification whose target no longer matches the active fast's
    // target (e.g. the goal was edited on web / another device) is stale — drop
    // it so we reschedule for the new target time.
    // Changing the pre-goal warning in Fasting Settings reschedules the same way.
    if (
      stored &&
      (stored.target !== target ||
        stored.language !== (language ?? null) ||
        (stored.preEndMinutes ?? DEFAULT_PRE_END_ALERT_MINUTES) !==
          preEndMinutes)
    ) {
      await clearStoredGoalNotification(
        stored.notificationId,
        stored.preEndNotificationId
      );
      stored = null;
    }

    // Already scheduled for this exact fast + target → idempotent no-op.
    if (stored && stored.fastId === currentFast.id && stored.target === target)
      return;

    // `keep` gets here only to move an alert it just cancelled, and it never
    // asks for permission: without it the moved alert is not scheduled.
    if (mode === 'keep' && !(await hasNotificationPermission())) return;

    const [notificationId, preEndNotificationId] = await Promise.all([
      scheduleFastGoalNotification(target, currentFast.id),
      preEndMinutes > 0
        ? scheduleFastPreEndNotification(target, preEndMinutes, currentFast.id)
        : Promise.resolve(null),
    ]);
    if (notificationId || preEndNotificationId) {
      await AsyncStorage.setItem(
        GOAL_NOTIF_STORAGE_KEY,
        JSON.stringify({
          fastId: currentFast.id,
          target,
          notificationId: notificationId ?? '',
          preEndNotificationId: preEndNotificationId ?? null,
          preEndMinutes,
          ...(language !== undefined ? { language } : {}),
        })
      );
    }
  } catch (error) {
    addLog(`Failed to reconcile fast goal notification: ${error}`, 'ERROR');
  }
}

interface FastingGoalReconcilerInput {
  /** The active fast, null when there is none, undefined while no read of it
   * has answered (loading, failed, offline, or not read at all). */
  currentFast: FastingLog | null | undefined;
  /** True from when fasting is turned off until a read of the fast started
   * after it came back on has answered. Until then nothing is scheduled: a
   * fast cached, or read by a read started before, may have ended meanwhile
   * (on the web or another phone). */
  awaitingRead?: boolean;
  /** The saved pre-goal warning, undefined while the fasting preferences are
   * not known. */
  preEndMinutes: number | undefined;
  /** Fasting's switch in Settings → Features (#3487). */
  featureState: FeatureOnState;
  /** When the feature choices were last read (the query's `dataUpdatedAt`,
   * 0 before any answer). A fresh answer reconciles again even when the
   * switch reads the same. Alerts the background task stopped meanwhile
   * (fasting turned off, then on again, on another phone) do not come back
   * from it: they wait for the fast to be read again (`awaitingRead`). */
  choicesReadAt?: number;
  /** Reads the active fast again; the caller makes it do nothing while the
   * fast must not be read (fasting off, no server connection). */
  refetch: () => void;
}

/**
 * Single-owner reconciler. Mount this in exactly one always-present place
 * (`FastingGoalReconciler` in `App.tsx`). Reconciles whenever the observed
 * active-fast identity/target/status or fasting's switch changes, and again
 * on app resume (refetching so a fast started elsewhere is seen). With
 * fasting off the alerts stop and those shown are cleared; while it is not
 * known they are only kept in step (`keep`); the preferences are never
 * written, so turning it back on schedules them again.
 */
export function useFastingGoalReconciler({
  currentFast,
  awaitingRead = false,
  preEndMinutes,
  featureState,
  choicesReadAt = 0,
  refetch,
}: FastingGoalReconcilerInput): void {
  const notificationsEnabled = useAppPreferencesStore(
    (s) => s.notificationsEnabled
  );
  const fastingGoalNotificationsEnabled = useAppPreferencesStore(
    (s) => s.fastingGoalNotificationsEnabled
  );
  const goalNotificationsActive =
    notificationsEnabled && fastingGoalNotificationsEnabled;
  const appLocale = useAppLocale();
  // No answer yet (or a failed read, or offline) is not "no active fast":
  // nothing is cancelled because a read has not answered.
  const fastKnown = currentFast !== undefined;

  useEffect(() => {
    // Fasting turned off stops the alerts and clears those shown, whatever
    // the alert preferences say. It needs no read, so it never waits for one:
    // the queries are off then.
    if (featureState === 'off') {
      void stopFastGoalNotifications();
      return;
    }
    // Disabling the toggle cancels a goal ping that may be scheduled days out;
    // re-enabling reschedules it for the still-active fast.
    if (!goalNotificationsActive) {
      void cancelFastGoalNotification();
      return;
    }
    if (currentFast === undefined) return;
    // While it is not known whether fasting is on, or while the preferences
    // are not known (a failed load with nothing cached would otherwise
    // schedule the 30-minute default pre-goal warning), or until the fast is
    // read again after fasting was off, an alert already set still follows
    // its fast (cancelled when it ends, moved when its goal changes) but none
    // is scheduled.
    if (
      featureState === 'unknown' ||
      preEndMinutes === undefined ||
      awaitingRead
    ) {
      void reconcileFastGoalNotification(
        currentFast,
        appLocale,
        preEndMinutes,
        'keep'
      );
      return;
    }
    void reconcileFastGoalNotification(currentFast, appLocale, preEndMinutes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    goalNotificationsActive,
    featureState,
    fastKnown,
    currentFast?.id,
    currentFast?.target_end_time,
    currentFast?.status,
    currentFast?.is_eating_window,
    appLocale,
    preEndMinutes,
    choicesReadAt,
    awaitingRead,
  ]);

  // On resume, refetch so a fast started/edited on another device is seen; the
  // fresh data then flows through the effect above. The effect also runs once
  // more once the feature choices read on resume have answered (see
  // `choicesReadAt`), and once the fast has been read again after fasting was
  // seen off (`awaitingRead`), never on the cached switch alone.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refetch();
    });
    return () => subscription.remove();
  }, [refetch]);
}

/** Test-only helper — starts the alert changes on a fresh queue. */
export function __resetFastingReconcileStateForTests(): void {
  goalQueue = Promise.resolve();
}
