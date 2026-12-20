import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  coachTemplateKey,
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
const CURSOR_CLEANUP_PENDING_KEY =
  '@SparkyFitness/coachNotificationsCleanupPending';
const MAX_REMEMBERED_IDS = 100;
const MAX_NOTIFICATIONS_PER_RUN = 3;
/** Messages older than this stay unread in chat rather than popping a late
 * local notification whose snapshot numbers are likely out of date. */
const MAX_NOTIFICATION_AGE_MS = 2 * 60 * 60 * 1000;

const inflightNotifyByScope = new Map<string, Promise<number>>();
const inflightSchedules = new Set<Promise<unknown>>();
let accountCleanupTail: Promise<void> = Promise.resolve();
let pendingCursorCleanupVersion = 0;
let clearedCursorCleanupVersion = 0;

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
    ...(message.template_params ?? {}),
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
export async function cancelCoachNotifications(
  serverId?: string
): Promise<void> {
  await cancelScheduledNotificationsMatching((n) => {
    if (!isCoachNotificationContent(n.content, n.identifier)) return false;
    if (!serverId) return true;
    return n.content.data?.serverId === serverId;
  });
}

async function dismissDeliveredCoachNotifications(): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    const list = Array.isArray(presented) ? presented : [];
    await Promise.all(
      list
        .filter((n) =>
          isCoachNotificationContent(n.request.content, n.request.identifier)
        )
        .map(async (n) => {
          try {
            await Notifications.dismissNotificationAsync(n.request.identifier);
          } catch {
            // already dismissed
          }
        })
    );
  } catch (error) {
    addLog(
      `Delivered coach notifications could not be dismissed after an account change: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
  }
}

async function clearStoredCoachCursors(): Promise<boolean> {
  const targetVersion = pendingCursorCleanupVersion;
  try {
    const cursorKeys = (await AsyncStorage.getAllKeys()).filter((key) =>
      key.startsWith(STATE_KEY_PREFIX)
    );
    if (cursorKeys.length > 0) await AsyncStorage.multiRemove(cursorKeys);
    if (targetVersion !== pendingCursorCleanupVersion) return false;
    await AsyncStorage.removeItem(CURSOR_CLEANUP_PENDING_KEY);
    if (targetVersion !== pendingCursorCleanupVersion) return false;
    clearedCursorCleanupVersion = targetVersion;
    return true;
  } catch (error) {
    addLog(
      `Coach notification cursors could not be cleared after an account change: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return false;
  }
}

function retryStoredCoachCursorCleanup(): Promise<boolean> {
  const run = accountCleanupTail
    .catch(() => undefined)
    .then(() => clearStoredCoachCursors());
  accountCleanupTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Schedules a coach notification request while verifying account/server scope
 * right up to native submission and registering the in-flight promise so
 * account-change cleanup waits for it before cancelling and dismissing.
 */
export async function scheduleScopedCoachNotification(
  request: Notifications.NotificationRequestInput,
  scope: {
    accountGeneration: number;
    serverId: string | null;
    isStillEnabled?: () => boolean;
  }
): Promise<boolean> {
  await accountCleanupTail.catch(() => undefined);
  const activeServerId = await currentServerId();
  if (
    !activeServerId ||
    belongsToOtherServer(scope.serverId, activeServerId) ||
    accountGeneration() !== scope.accountGeneration ||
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
 * cleared and saved cursors are dropped so a different account on the same
 * server never inherits the previous cursor.
 */
export function cancelCoachNotificationsForAccountChange(): Promise<void> {
  pendingCursorCleanupVersion += 1;
  const pendingSchedules = [...inflightSchedules];
  const next = accountCleanupTail
    .catch(() => undefined)
    .then(async () => {
      // Written before clearing and removed only once cursor deletion succeeds:
      // if cleanup fails or the app exits first, the next launch clears before
      // any stored cursor is read.
      try {
        await AsyncStorage.setItem(CURSOR_CLEANUP_PENDING_KEY, '1');
      } catch {
        // Cleanup still runs; only the restart safety net is missing.
      }
      await Promise.allSettled(pendingSchedules);
      try {
        await cancelCoachNotifications();
      } catch (error) {
        addLog(
          `Scheduled coach notifications could not be cancelled after an account change: ${error instanceof Error ? error.message : String(error)}`,
          'WARNING'
        );
      }
      await dismissDeliveredCoachNotifications();
      await clearStoredCoachCursors();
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
  now?: Date;
}

async function isSameAccountScope(
  startedGeneration: number,
  serverId: string
): Promise<boolean> {
  const activeServerId = await currentServerId();
  return (
    activeServerId === serverId && accountGeneration() === startedGeneration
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
  let needsCursorCleanup =
    clearedCursorCleanupVersion < pendingCursorCleanupVersion;
  if (!needsCursorCleanup) {
    try {
      needsCursorCleanup =
        (await AsyncStorage.getItem(CURSOR_CLEANUP_PENDING_KEY)) === '1';
    } catch {
      // Storage unreadable; do not risk reusing a previous account's cursor.
      return 0;
    }
  }
  if (needsCursorCleanup) {
    if (!(await retryStoredCoachCursorCleanup())) return 0;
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
    await cancelCoachNotifications(serverId);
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
      // Re-check account generation synchronously in the same turn as
      // Notifications.scheduleNotificationAsync and inflightSchedules.add so
      // no account switch can land between the async scope check and native
      // submission registration.
      if (accountGeneration() !== startedGeneration) return 0;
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
      options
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
