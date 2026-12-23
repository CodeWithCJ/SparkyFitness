import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  coachTemplateKey,
  coachTemplateParams,
  coachTemplateText,
  isFeatureEnabled,
  type CoachUnreadMessages,
  type FeatureChoicesResponse,
} from '@workspace/shared';
import i18n, { ensureI18nInitialized } from '../localization/i18n';
import { accountGeneration } from '../offline/accountGeneration';
import { fetchUnreadCoachMessages } from './api/coachesApi';
import { fetchFeatureChoices } from './api/featureChoicesApi';
import { addLog } from './LogService';
import {
  belongsToOtherServer,
  currentServerId,
} from './notificationServerScope';
import {
  COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY,
  getSavedActiveServerConfigId,
  hasActiveServerConfigTransition,
} from './storage';
import {
  COACHES_CHANNEL_ID,
  COACH_NUDGE_CATEGORY,
  COACH_MESSAGE_KIND,
  cancelScheduledNotificationsMatching,
  ensureCoachesChannel,
  hasNotificationPermission,
} from './notifications';
import {
  useAppPreferencesStore,
  whenPreferencesHydrated,
} from '../stores/appPreferencesStore';

/** `data.kind` of a notification for a coach's message. */
export { COACH_MESSAGE_KIND };

const STATE_KEY_PREFIX = '@SparkyFitness/coachNotifications:';
const ACCOUNT_SESSION_KEY = '@SparkyFitness/coachNotificationsSession';
const ACCOUNT_CLEANUP_PENDING_KEY = COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY;
const MAX_REMEMBERED_IDS = 100;
const MAX_NOTIFICATIONS_PER_RUN = 3;
/** Messages older than this stay unread in chat rather than popping a late
 * local notification whose snapshot numbers are likely out of date. */
const MAX_NOTIFICATION_AGE_MS = 2 * 60 * 60 * 1000;

const inflightNotifyByScope = new Map<string, Promise<number>>();
const inflightSchedules = new Set<Promise<unknown>>();
let accountCleanupTail: Promise<void> = Promise.resolve();
let pendingAccountCleanupVersion = 0;
let clearedAccountCleanupVersion = 0;
let identityReadyVersion = 0;
let sessionNonceCounter = 0;

function generateAccountSessionId(): string {
  sessionNonceCounter += 1;
  return `${Date.now().toString(36)}-${sessionNonceCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readActiveAccountSessionId(): Promise<string | null> {
  const stored = await AsyncStorage.getItem(ACCOUNT_SESSION_KEY);
  return typeof stored === 'string' && stored.length > 0 ? stored : null;
}

async function ensureAccountSessionId(
  startedGeneration: number
): Promise<string | null> {
  const existing = await readActiveAccountSessionId();
  if (accountGeneration() !== startedGeneration) return null;
  if (existing) return existing;
  const created = generateAccountSessionId();
  await AsyncStorage.setItem(ACCOUNT_SESSION_KEY, created);
  if (accountGeneration() !== startedGeneration) return null;
  return created;
}

function isCoachNotificationContent(
  content: Notifications.NotificationContent | undefined,
  identifier?: string
): boolean {
  return (
    content?.data?.kind === COACH_MESSAGE_KIND ||
    content?.categoryIdentifier === COACH_NUDGE_CATEGORY ||
    Boolean(identifier?.startsWith('coach_'))
  );
}

interface CoachNotificationState {
  /** The newest message already looked at, as the server's ISO time. */
  since: string | null;
  /** Ids already shown, so a message never notifies twice. */
  shown: string[];
}

async function readState(serverId: string): Promise<CoachNotificationState> {
  try {
    const raw = await AsyncStorage.getItem(`${STATE_KEY_PREFIX}${serverId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CoachNotificationState>;
      return {
        since: typeof parsed.since === 'string' ? parsed.since : null,
        shown: Array.isArray(parsed.shown)
          ? parsed.shown.filter((id): id is string => typeof id === 'string')
          : [],
      };
    }
  } catch {
    // A damaged record starts over; the shown list only prevents repeats.
  }
  return { since: null, shown: [] };
}

async function writeState(serverId: string, state: CoachNotificationState) {
  await AsyncStorage.setItem(
    `${STATE_KEY_PREFIX}${serverId}`,
    JSON.stringify({
      since: state.since,
      shown: state.shown.slice(-MAX_REMEMBERED_IDS),
    })
  );
}

function fallbackCoachTitle(key: string): string {
  const words = key.replace(/_/g, ' ').trim();
  if (!words || words === 'custom') return 'Coach';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isRecentEnoughToNotify(createdAt: string, nowMs: number): boolean {
  const createdAtMs = Date.parse(createdAt);
  if (!Number.isFinite(createdAtMs)) return true;
  return nowMs - createdAtMs <= MAX_NOTIFICATION_AGE_MS;
}

/** A coach message as notification text: the translated fixed text when no AI
 * wrote it, else the text the AI wrote. A translation that still needs a
 * number the message does not carry gives way to the saved text. Never returns
 * an empty title, which Android would replace with a generic placeholder. */
export function coachNotificationText(message: CoachUnreadMessages[number]): {
  title: string;
  body: string;
} {
  const key = message.builtin_key ?? 'custom';
  const explicitName = message.coach_name?.trim();
  let title = explicitName || '';
  if (!title) {
    const fallback = fallbackCoachTitle(key);
    // i18n-audit-ignore-next-line dynamic-i18n-key -- keys come from the shared coach catalog.
    const translated = i18n.t(`coaches.names.${key}`, {
      defaultValue: fallback,
    });
    title =
      typeof translated === 'string' && translated.trim().length > 0
        ? translated
        : fallback;
  }
  if (!message.template_key) return { title, body: message.text };
  const templateKey = coachTemplateKey(
    message.template_key,
    message.template_params
  );
  // i18n-audit-ignore-next-line dynamic-i18n-key -- keys come from the server's coach templates.
  const translated = i18n.t(templateKey, {
    ...coachTemplateParams(message.template_params),
    defaultValue: message.text,
  });
  return { title, body: coachTemplateText(translated) ?? message.text };
}

/**
 * Shows a local notification for each new unread coach message (at most three
 * a run), once each. Runs from the background sync and when the app opens.
 * Never prompts for permission and never throws: a failure is logged and the
 * messages are tried again next time.
 *
 * iOS decides when background tasks run, so a message can notify later than
 * its check-in time; opening the app always shows it while it is still fresh.
 */
export function coachIdentityReadyVersion(): number {
  return identityReadyVersion;
}

export function waitForCoachIdentityReady(): Promise<void> {
  return accountCleanupTail.catch(() => undefined);
}

export async function cancelCoachNotifications(
  serverId?: string,
  expectedAccountGeneration?: number
): Promise<void> {
  await cancelScheduledNotificationsMatching((n) => {
    if (
      expectedAccountGeneration !== undefined &&
      accountGeneration() !== expectedAccountGeneration
    ) {
      return false;
    }
    if (!isCoachNotificationContent(n.content, n.identifier)) return false;
    if (!serverId) return true;
    return n.content.data?.serverId === serverId;
  });
}

async function clearScheduledCoachNotifications(): Promise<boolean> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const list = Array.isArray(scheduled) ? scheduled : [];
    const results = await Promise.allSettled(
      list
        .filter((n) => isCoachNotificationContent(n.content, n.identifier))
        .map((n) =>
          Notifications.cancelScheduledNotificationAsync(n.identifier)
        )
    );
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failed) {
      addLog(
        `Scheduled coach notifications could not be cancelled after an account change: ${failed.reason instanceof Error ? failed.reason.message : String(failed.reason)}`,
        'WARNING'
      );
      return false;
    }
    return true;
  } catch (error) {
    addLog(
      `Scheduled coach notifications could not be cancelled after an account change: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return false;
  }
}

async function dismissDeliveredCoachNotifications(): Promise<boolean> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    const list = Array.isArray(presented) ? presented : [];
    const results = await Promise.allSettled(
      list
        .filter((n) =>
          isCoachNotificationContent(n.request.content, n.request.identifier)
        )
        .map((n) =>
          Notifications.dismissNotificationAsync(n.request.identifier)
        )
    );
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failed) {
      addLog(
        `Delivered coach notifications could not be dismissed after an account change: ${failed.reason instanceof Error ? failed.reason.message : String(failed.reason)}`,
        'WARNING'
      );
      return false;
    }
    return true;
  } catch (error) {
    addLog(
      `Delivered coach notifications could not be dismissed after an account change: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return false;
  }
}

async function clearStoredCoachState(): Promise<boolean> {
  try {
    const keysToRemove = (await AsyncStorage.getAllKeys()).filter(
      (key) => key.startsWith(STATE_KEY_PREFIX) || key === ACCOUNT_SESSION_KEY
    );
    if (keysToRemove.length > 0) await AsyncStorage.multiRemove(keysToRemove);
    return true;
  } catch (error) {
    addLog(
      `Coach notification state could not be cleared after an account change: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return false;
  }
}

async function completePendingAccountCleanup(): Promise<boolean> {
  if (hasActiveServerConfigTransition()) return false;
  const targetVersion = pendingAccountCleanupVersion;
  await Promise.allSettled([...inflightSchedules]);
  const scheduledCleared = await clearScheduledCoachNotifications();
  const deliveredCleared = await dismissDeliveredCoachNotifications();
  const storageCleared = await clearStoredCoachState();
  if (!scheduledCleared || !deliveredCleared || !storageCleared) {
    return false;
  }
  if (
    hasActiveServerConfigTransition() ||
    targetVersion !== pendingAccountCleanupVersion
  ) {
    return false;
  }
  try {
    await AsyncStorage.removeItem(ACCOUNT_CLEANUP_PENDING_KEY);
  } catch (error) {
    addLog(
      `Coach notification cleanup marker could not be cleared after an account change: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return false;
  }
  if (
    hasActiveServerConfigTransition() ||
    targetVersion !== pendingAccountCleanupVersion
  ) {
    return false;
  }
  clearedAccountCleanupVersion = targetVersion;
  return true;
}

async function hasPendingAccountCleanup(): Promise<boolean> {
  if (
    hasActiveServerConfigTransition() ||
    clearedAccountCleanupVersion < pendingAccountCleanupVersion
  ) {
    return true;
  }
  return (await AsyncStorage.getItem(ACCOUNT_CLEANUP_PENDING_KEY)) === '1';
}

function retryPendingAccountCleanup(): Promise<boolean> {
  const run = accountCleanupTail
    .catch(() => undefined)
    .then(async () => {
      try {
        if (!(await hasPendingAccountCleanup())) return true;
      } catch {
        return false;
      }
      return completePendingAccountCleanup();
    });
  accountCleanupTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Schedules a coach notification request while verifying account/server/session
 * scope right up to native submission and registering the in-flight promise so
 * account-change cleanup waits for it before cancelling and dismissing.
 *
 * Returns false for definitive scope/preference refusals (account switch,
 * different/signed-out server, stale account session, pending cleanup, or
 * disabled toggle). Throws on transient storage or native scheduling errors so
 * callers can preserve the original banner instead of silently dropping it.
 */
export async function scheduleScopedCoachNotification(
  request: Notifications.NotificationRequestInput,
  scope: {
    accountGeneration: number;
    serverId: string | null;
    accountSessionId: string | null;
    isStillEnabled?: () => boolean;
  }
): Promise<boolean> {
  await accountCleanupTail.catch(() => undefined);
  if (accountGeneration() !== scope.accountGeneration) return false;
  if (hasActiveServerConfigTransition()) {
    throw new Error('Server configuration transition in progress');
  }

  const needsCleanup = await hasPendingAccountCleanup();
  if (needsCleanup) {
    await retryPendingAccountCleanup();
    return false;
  }

  const activeServerId = await getSavedActiveServerConfigId();
  const activeSessionId = await readActiveAccountSessionId();
  if (hasActiveServerConfigTransition()) {
    throw new Error('Server configuration transition in progress');
  }
  if (
    !activeServerId ||
    belongsToOtherServer(scope.serverId, activeServerId) ||
    !scope.accountSessionId ||
    !activeSessionId ||
    scope.accountSessionId !== activeSessionId ||
    accountGeneration() !== scope.accountGeneration ||
    clearedAccountCleanupVersion < pendingAccountCleanupVersion ||
    (scope.isStillEnabled && !scope.isStillEnabled())
  ) {
    return false;
  }
  const schedulePromise = Notifications.scheduleNotificationAsync(request);
  inflightSchedules.add(schedulePromise);
  try {
    await schedulePromise;
  } finally {
    inflightSchedules.delete(schedulePromise);
  }
  return true;
}

/**
 * Another account signed in, or the same one signed in again. Coach
 * notifications and cursor keys are keyed by saved server, so any outgoing
 * submission is awaited first, then scheduled and delivered coach banners are
 * cleared and saved cursors and session tokens are dropped so a different
 * account on the same server never inherits the previous cursor or snoozes a
 * previous account's banner.
 */
export function cancelCoachNotificationsForAccountChange(
  waitUntilReady?: Promise<unknown>
): Promise<void> {
  pendingAccountCleanupVersion += 1;
  const pendingSchedules = [...inflightSchedules];
  const next = accountCleanupTail
    .catch(() => undefined)
    .then(async () => {
      // Written before clearing (and also durably written by storage before
      // credentials or active-server changes commit) and removed only once
      // scheduled cancellation, delivered dismissal, and cursor/session
      // deletion all succeed: if any step fails or the app exits first, the
      // next run retries all cleanup sweeps before admitting replacement
      // banners or snoozes.
      try {
        await AsyncStorage.setItem(ACCOUNT_CLEANUP_PENDING_KEY, '1');
      } catch {
        // Cleanup still runs; storage.ts already persisted the marker before
        // committing config changes, and the in-memory version still retries.
      }
      await Promise.allSettled(pendingSchedules);
      await completePendingAccountCleanup();
      if (waitUntilReady) {
        await waitUntilReady.catch(() => undefined);
      }
      identityReadyVersion += 1;
    });
  accountCleanupTail = next;
  return next;
}

interface NotifyCoachMessagesOptions {
  /** Pre-fetched feature choices (from a shared background-sync read). */
  featureChoices?: FeatureChoicesResponse | null;
  /** Account generation that `featureChoices` was read under. */
  expectedAccountGeneration?: number;
  /** Active server id that `featureChoices` was read under. */
  expectedServerId?: string;
  /** Coach identity-readiness version captured when `featureChoices` was read. */
  expectedIdentityReadyVersion?: number;
  now?: Date;
}

async function isSameAccountScope(
  startedGeneration: number,
  serverId: string
): Promise<boolean> {
  const activeServerId = await currentServerId();
  return (
    !hasActiveServerConfigTransition() &&
    activeServerId === serverId &&
    accountGeneration() === startedGeneration
  );
}

async function notifyNewCoachMessagesForScope(
  serverId: string,
  startedGeneration: number,
  options?: NotifyCoachMessagesOptions
): Promise<number> {
  const cleanupBeforeRun = accountCleanupTail;
  await cleanupBeforeRun.catch(() => undefined);
  if (!(await isSameAccountScope(startedGeneration, serverId))) return 0;
  let needsAccountCleanup = false;
  try {
    needsAccountCleanup = await hasPendingAccountCleanup();
  } catch {
    // Storage unreadable; do not risk reusing a previous account's cursor or
    // admitting banners before cleanup status can be verified.
    return 0;
  }
  if (needsAccountCleanup) {
    if (!(await retryPendingAccountCleanup())) return 0;
    if (!(await isSameAccountScope(startedGeneration, serverId))) return 0;
  }

  // Coaches are off unless the person turned them on in this app.
  const choices =
    options && 'featureChoices' in options
      ? options.featureChoices
      : await fetchFeatureChoices();
  if (!(await isSameAccountScope(startedGeneration, serverId))) return 0;
  if (
    !isFeatureEnabled('aiCoaches', 'mobile', {
      choices: choices?.feature_choices,
      cycleEnabled: null,
    })
  ) {
    await cancelCoachNotifications(serverId, startedGeneration);
    return 0;
  }

  const state = await readState(serverId);
  const messages = await fetchUnreadCoachMessages(state.since);
  if (!(await isSameAccountScope(startedGeneration, serverId))) return 0;
  if (messages.length === 0) return 0;

  const prefs = useAppPreferencesStore.getState();
  const nowMs = (options?.now ?? new Date()).getTime();
  const muted = new Set(prefs.mutedCoachNotificationIds);
  const fresh = messages
    .filter(
      (message) =>
        !state.shown.includes(message.nudge_id) &&
        !muted.has(message.coach_id) &&
        isRecentEnoughToNotify(message.created_at, nowMs)
    )
    .slice(0, MAX_NOTIFICATIONS_PER_RUN);

  const shown = [...state.shown];
  if (fresh.length > 0) {
    const accountSessionId = await ensureAccountSessionId(startedGeneration);
    if (!accountSessionId) return 0;
    // A headless background task has not initialized i18n yet; set it up
    // before building the Android channel name and notification titles.
    await ensureI18nInitialized(prefs.languagePreference);
    await ensureCoachesChannel();
    for (const message of fresh) {
      if (!(await isSameAccountScope(startedGeneration, serverId))) return 0;
      const currentPrefs = useAppPreferencesStore.getState();
      if (
        !currentPrefs.notificationsEnabled ||
        !currentPrefs.coachNotificationsEnabled
      ) {
        const scheduledCount = shown.length - state.shown.length;
        if (
          scheduledCount > 0 &&
          (await isSameAccountScope(startedGeneration, serverId))
        ) {
          await writeState(serverId, { since: state.since, shown });
        }
        return scheduledCount;
      }
      // Re-check account generation and cleanup state synchronously in the
      // same turn as Notifications.scheduleNotificationAsync and
      // inflightSchedules.add so no account switch can land between the async
      // scope check and native submission registration.
      if (
        accountGeneration() !== startedGeneration ||
        clearedAccountCleanupVersion < pendingAccountCleanupVersion ||
        hasActiveServerConfigTransition()
      ) {
        return 0;
      }
      const { title, body } = coachNotificationText(message);
      const schedulePromise = Notifications.scheduleNotificationAsync({
        identifier: `coach_${message.nudge_id}`,
        content: {
          title,
          body,
          sound: true,
          categoryIdentifier: COACH_NUDGE_CATEGORY,
          data: {
            kind: COACH_MESSAGE_KIND,
            coachId: message.coach_id,
            nudgeId: message.nudge_id,
            serverId,
            accountSessionId,
          },
        },
        trigger:
          Platform.OS === 'android' ? { channelId: COACHES_CHANNEL_ID } : null,
      });
      inflightSchedules.add(schedulePromise);
      try {
        await schedulePromise;
      } finally {
        inflightSchedules.delete(schedulePromise);
      }
      shown.push(message.nudge_id);
    }
  }
  if (!(await isSameAccountScope(startedGeneration, serverId))) return 0;
  // Everything seen is not looked at again, notified, muted, or stale.
  await writeState(serverId, {
    since: messages[0]?.created_at ?? state.since,
    shown: [...shown, ...messages.map((message) => message.nudge_id)],
  });
  return fresh.length;
}

export async function notifyNewCoachMessages(
  options?: NotifyCoachMessagesOptions
): Promise<number> {
  try {
    await whenPreferencesHydrated();
    if (
      options?.expectedAccountGeneration !== undefined &&
      accountGeneration() !== options.expectedAccountGeneration
    ) {
      return 0;
    }
    // Retry any unfinished account-change cleanup even when notifications or
    // coaches are turned off (or permission is revoked), so surviving delivered
    // banners and pending snoozes from a previous account are still swept.
    let cleanupOk = true;
    const identityVersionBeforeWait =
      options?.expectedIdentityReadyVersion ?? identityReadyVersion;
    try {
      await accountCleanupTail.catch(() => undefined);
      if (await hasPendingAccountCleanup()) {
        cleanupOk = await retryPendingAccountCleanup();
      }
    } catch {
      cleanupOk = false;
    }
    const effectiveOptions =
      options &&
      'featureChoices' in options &&
      identityReadyVersion !== identityVersionBeforeWait
        ? {
            expectedAccountGeneration: options.expectedAccountGeneration,
            expectedServerId: options.expectedServerId,
            now: options.now,
          }
        : options;
    if (
      options?.expectedAccountGeneration !== undefined &&
      accountGeneration() !== options.expectedAccountGeneration
    ) {
      return 0;
    }
    const prefs = useAppPreferencesStore.getState();
    if (!prefs.notificationsEnabled || !prefs.coachNotificationsEnabled) {
      if (
        options?.expectedServerId !== undefined &&
        (await currentServerId()) !== options.expectedServerId
      ) {
        return 0;
      }
      if (
        options?.expectedAccountGeneration !== undefined &&
        accountGeneration() !== options.expectedAccountGeneration
      ) {
        return 0;
      }
      await cancelCoachNotifications();
      return 0;
    }
    if (!cleanupOk) return 0;
    if (!(await hasNotificationPermission())) return 0;
    const startedGeneration = accountGeneration();
    const serverId = await currentServerId();
    if (
      !serverId ||
      accountGeneration() !== startedGeneration ||
      (options?.expectedAccountGeneration !== undefined &&
        startedGeneration !== options.expectedAccountGeneration) ||
      (options?.expectedServerId !== undefined &&
        serverId !== options.expectedServerId)
    ) {
      return 0;
    }

    const scopeKey = `${startedGeneration}:${serverId}`;
    const existing = inflightNotifyByScope.get(scopeKey);
    if (existing) return existing;

    const run = notifyNewCoachMessagesForScope(
      serverId,
      startedGeneration,
      effectiveOptions
    )
      .catch((error) => {
        addLog(
          `Coach notification check failed: ${error instanceof Error ? error.message : String(error)}`,
          'WARNING'
        );
        return 0;
      })
      .finally(() => {
        if (inflightNotifyByScope.get(scopeKey) === run) {
          inflightNotifyByScope.delete(scopeKey);
        }
      });
    inflightNotifyByScope.set(scopeKey, run);
    return run;
  } catch (error) {
    addLog(
      `Coach notification check failed: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return 0;
  }
}
