import { Alert, AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import Toast from 'react-native-toast-message';
import { addLog } from './LogService';
import {
  BRUSHING_TIMER_KIND,
  COOKING_TIMER_KIND,
  MEDITATION_TIMER_KIND,
  MOOD_CHECKIN_KIND,
  ORAL_CARE_REMINDER_KIND,
} from '../utils/checkinReminderTimes';
import { CHALLENGE_WEEK_LEADER_KIND } from '../utils/challenges';
import { IMMUNIZATION_REMINDER_KIND } from '../utils/immunizationReminders';
import { BEDTIME_REMINDER_KIND } from '../utils/bedtimeReminder';
import { ROUTINE_REMINDER_KIND } from '../utils/routineReminders';
import { REFILL_REMINDER_KIND } from '../utils/refillReminders';
import i18n from '../localization/i18n';
import { fireSuccessHaptic } from './haptics';
import {
  willBackgroundRestChimeSound,
  playRestCompleteSound,
  willPlayRestCompleteSound,
} from './sounds';
import { ExactAlarmBridge } from './ExactAlarmBridge';
import { currentServerId } from './notificationServerScope';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../stores/appPreferencesStore';

const CHANNEL_ID = 'workout-timer';
const FUELING_CHANNEL_ID = 'fueling';
export const FUELING_REMINDER_CATEGORY = 'fueling-reminder';
export const FUELING_LOG_ACTION = 'fueling-log';
export const FUELING_REMINDER_KIND = 'fueling';
export const FUELING_DRINK_REMINDER_KIND = 'fueling-drink';
export const FASTING_CHANNEL_ID = 'fasting';
/** Marks the fasting goal and pre-goal alerts, so turning Fasting off can
 * clear every one already shown (#3487). */
export const FASTING_GOAL_ALERT_KIND = 'fasting-goal';
export const HYDRATION_REMINDER_KIND = 'hydration-reminder';
export const HYDRATION_CHANNEL_ID = 'hydration';
export const MOOD_CHECKIN_CHANNEL_ID = 'mood-checkin';
export const ORAL_CARE_CHANNEL_ID = 'oral-care';
export const IMMUNIZATION_CHANNEL_ID = 'immunizations';
export const ROUTINE_CHANNEL_ID = 'routines';
export const BOWEL_CHANNEL_ID = 'bowel';
const MINDFULNESS_CHANNEL_ID = 'mindfulness';
const COOKING_CHANNEL_ID = 'cooking';
export const MEDICATION_REMINDER_CHANNEL_ID = 'medication-reminders';
export const CHALLENGES_CHANNEL_ID = 'challenges';
export const COACHES_CHANNEL_ID = 'coaches';
export const COACH_MESSAGE_KIND = 'coach-message';
const EXACT_ALARM_PROMPT_KEY = '@SparkyFitness/exactAlarmPromptShown';

export function notificationCopy(
  key: string,
  defaultValue: string,
  options?: Record<string, unknown>
): string {
  // i18n-audit-ignore-next-line dynamic-i18n-key -- all call sites use literal notification catalog keys.
  const translated = i18n.t(key, { defaultValue, ...options });
  if (typeof translated === 'string' && translated.length > 0) {
    return translated;
  }
  if (!options) return defaultValue;
  return defaultValue.replace(/\{\{(\w+)\}\}/g, (_, token: string) =>
    options[token] !== undefined ? String(options[token]) : `{{${token}}}`
  );
}

const REST_COMPLETE_CATEGORY = 'rest-complete';
/**
 * actionIdentifier of the "Complete Set" button on the rest-complete ping.
 * Responses are dispatched to the store by `initWorkoutNotificationActions`
 * in activeWorkoutStore.ts.
 */
export const COMPLETE_SET_ACTION = 'complete-set';

export const MEDICATION_REMINDER_CATEGORY = 'medication-reminder';
export const MEDICATION_REMINDER_GROUP_CATEGORY = 'medication-reminder-group';
export const HYDRATION_REMINDER_CATEGORY = 'hydration-reminder';
export const HYDRATION_LOG_ACTION = 'HYDRATION_LOG';
export const ORAL_CARE_REMINDER_CATEGORY = 'oral-care-reminder';
export const ORAL_CARE_LOG_ACTION = 'ORAL_CARE_LOG';
export const MOOD_CHECKIN_REMINDER_CATEGORY = 'mood-checkin-reminder';
export const MOOD_CHECKIN_OPEN_ACTION = 'MOOD_CHECKIN_OPEN';
export const FASTING_GOAL_CATEGORY = 'fasting-goal';
export const FASTING_END_ACTION = 'FASTING_END';
export const COACH_NUDGE_CATEGORY = 'coach-nudge';
export const COACH_OPEN_ACTION = 'COACH_OPEN';
export const ROUTINE_REMINDER_CATEGORY = 'routine-reminder';
export const ROUTINE_DONE_ACTION = 'ROUTINE_DONE';
export const QUICK_SNOOZE_ACTION = 'QUICK_SNOOZE';
export const MEDICATION_TAKEN_ACTION = 'medication-taken';
export const MEDICATION_SKIP_ACTION = 'medication-skip';
export const MEDICATION_SNOOZE_ACTION = 'medication-snooze';

export const SYMPTOM_EPISODE_NUDGE_CATEGORY = 'symptom-episode-nudge';
export const SYMPTOM_END_EPISODE_ACTION = 'symptom-end-episode';
export const SYMPTOM_STILL_ONGOING_ACTION = 'symptom-still-ongoing';

export type AppNotificationPermission = 'granted' | 'denied' | 'undetermined';

let initialized = false;
let hasShownDeniedToast = false;

/**
 * Idempotent Android channel setup. Exposed separately because reminder
 * scheduling can run from a background task, where `initNotifications`
 * (invoked from App startup) may not have run in the current JS context.
 */
export async function registerLocalizedNotificationPresentation(): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: notificationCopy(
        'notifications.channels.workoutTimer',
        'Workout timer'
      ),
      importance: AndroidImportance.HIGH,
      enableVibrate: true,
    });
    await Notifications.setNotificationChannelAsync(FASTING_CHANNEL_ID, {
      name: notificationCopy('notifications.channels.fasting', 'Fasting'),
      importance: AndroidImportance.HIGH,
      enableVibrate: true,
    });
    await Notifications.setNotificationChannelAsync(HYDRATION_CHANNEL_ID, {
      name: notificationCopy(
        'notifications.channels.hydration',
        'Hydration reminders'
      ),
      importance: AndroidImportance.HIGH,
      enableVibrate: true,
    });
    await Notifications.setNotificationChannelAsync(FUELING_CHANNEL_ID, {
      name: notificationCopy(
        'notifications.channels.fueling',
        'Fueling reminders'
      ),
      importance: AndroidImportance.HIGH,
      enableVibrate: true,
    });
    await ensureMoodCheckinChannel();
    await ensureSymptomReminderChannel();
    await Notifications.setNotificationChannelAsync(
      MEDICATION_REMINDER_CHANNEL_ID,
      {
        name: notificationCopy(
          'notifications.channels.medicationReminders',
          'Medication reminders'
        ),
        importance: AndroidImportance.HIGH,
        enableVibrate: true,
      }
    );
  }

  const snoozeMinutes =
    useAppPreferencesStore.getState()?.medicationReminderSnoozeMinutes ?? 30;
  const remindInTitle = notificationCopy(
    'notifications.actions.remindInMinutes',
    'Remind in {{minutes}}m',
    { minutes: snoozeMinutes }
  );

  // Opens the app so the log goes through the normal signed-in client, and so a
  // cold start can finish it from `getLastNotificationResponse`.
  await Notifications.setNotificationCategoryAsync(FUELING_REMINDER_CATEGORY, [
    {
      identifier: FUELING_LOG_ACTION,
      buttonTitle: notificationCopy('notifications.actions.logFuel', 'Log it'),
      options: { opensAppToForeground: true },
    },
  ]);
  await Notifications.setNotificationCategoryAsync(REST_COMPLETE_CATEGORY, [
    {
      identifier: COMPLETE_SET_ACTION,
      buttonTitle: notificationCopy(
        'notifications.actions.completeSet',
        'Complete Set'
      ),
      options: { opensAppToForeground: false },
    },
  ]);
  await Notifications.setNotificationCategoryAsync(
    MEDICATION_REMINDER_GROUP_CATEGORY,
    [
      {
        identifier: MEDICATION_TAKEN_ACTION,
        buttonTitle: notificationCopy(
          'notifications.actions.logAllAsTaken',
          'Log all as taken'
        ),
        options: { opensAppToForeground: false },
      },
      {
        identifier: MEDICATION_SKIP_ACTION,
        buttonTitle: notificationCopy(
          'notifications.actions.skipAll',
          'Skip all'
        ),
        options: { opensAppToForeground: false },
      },
      {
        identifier: MEDICATION_SNOOZE_ACTION,
        buttonTitle: remindInTitle,
        options: { opensAppToForeground: false },
      },
    ]
  );
  await Notifications.setNotificationCategoryAsync(
    MEDICATION_REMINDER_CATEGORY,
    [
      {
        identifier: MEDICATION_TAKEN_ACTION,
        buttonTitle: notificationCopy(
          'notifications.actions.logAsTaken',
          'Log as taken'
        ),
        options: { opensAppToForeground: false },
      },
      {
        identifier: MEDICATION_SKIP_ACTION,
        buttonTitle: notificationCopy('notifications.actions.skip', 'Skip'),
        options: { opensAppToForeground: false },
      },
      {
        identifier: MEDICATION_SNOOZE_ACTION,
        buttonTitle: remindInTitle,
        options: { opensAppToForeground: false },
      },
    ]
  );
  // Built with notificationCopy like the others: this can run before i18n has
  // loaded, and Android rejects an action whose buttonTitle is undefined.
  // Both buttons open the app so initSymptomNotificationActions can act on them.
  await Notifications.setNotificationCategoryAsync(
    SYMPTOM_EPISODE_NUDGE_CATEGORY,
    [
      {
        identifier: SYMPTOM_END_EPISODE_ACTION,
        buttonTitle: notificationCopy('symptoms.actions.endNow', 'End now'),
        options: { opensAppToForeground: true },
      },
      {
        identifier: SYMPTOM_STILL_ONGOING_ACTION,
        buttonTitle: notificationCopy(
          'symptoms.actions.stillOngoing',
          'Still ongoing'
        ),
        options: { opensAppToForeground: true },
      },
    ]
  );
  // A reminder with its own button and Remind in N min, both handled by
  // quickActionNotificationHandler's reminder table.
  const reminderCategory = (
    category: string,
    action: { id: string; title: string; opensApp?: boolean }
  ) =>
    Notifications.setNotificationCategoryAsync(category, [
      {
        identifier: action.id,
        buttonTitle: action.title,
        options: { opensAppToForeground: action.opensApp ?? false },
      },
      {
        identifier: QUICK_SNOOZE_ACTION,
        buttonTitle: remindInTitle,
        options: { opensAppToForeground: false },
      },
    ]);
  await reminderCategory(HYDRATION_REMINDER_CATEGORY, {
    id: HYDRATION_LOG_ACTION,
    title: notificationCopy('notifications.actions.logWater', 'Log water'),
  });
  await reminderCategory(ORAL_CARE_REMINDER_CATEGORY, {
    id: ORAL_CARE_LOG_ACTION,
    title: notificationCopy(
      'notifications.actions.logBrushing',
      'Log brushing'
    ),
  });
  await reminderCategory(MOOD_CHECKIN_REMINDER_CATEGORY, {
    id: MOOD_CHECKIN_OPEN_ACTION,
    title: notificationCopy('notifications.actions.openCheckin', 'Check in'),
    opensApp: true,
  });
  await reminderCategory(FASTING_GOAL_CATEGORY, {
    id: FASTING_END_ACTION,
    title: notificationCopy('notifications.actions.endFast', 'End fast'),
  });
  await reminderCategory(COACH_NUDGE_CATEGORY, {
    id: COACH_OPEN_ACTION,
    title: notificationCopy('notifications.actions.openCoach', 'Open coach'),
    opensApp: true,
  });
  await reminderCategory(ROUTINE_REMINDER_CATEGORY, {
    id: ROUTINE_DONE_ACTION,
    title: notificationCopy('notifications.actions.markDone', 'Done'),
  });
}

export async function ensureMoodCheckinChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(MOOD_CHECKIN_CHANNEL_ID, {
    name: notificationCopy(
      'notifications.channels.moodCheckin',
      'Mood check-ins'
    ),
    importance: AndroidImportance.HIGH,
    enableVibrate: true,
  });
}

export async function ensureOralCareChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ORAL_CARE_CHANNEL_ID, {
    name: notificationCopy(
      'notifications.channels.oralCare',
      'Brushing reminders'
    ),
    importance: AndroidImportance.HIGH,
    enableVibrate: true,
  });
}

export async function ensureBowelChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(BOWEL_CHANNEL_ID, {
    name: notificationCopy('notifications.channels.bowel', 'Check-in'),
    importance: AndroidImportance.DEFAULT,
  });
}

export async function ensureRoutineChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ROUTINE_CHANNEL_ID, {
    name: notificationCopy(
      'notifications.channels.routines',
      'Routine reminders'
    ),
    importance: AndroidImportance.HIGH,
    enableVibrate: true,
  });
}

export async function ensureImmunizationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(IMMUNIZATION_CHANNEL_ID, {
    name: notificationCopy(
      'notifications.channels.immunizations',
      'Vaccine reminders'
    ),
    importance: AndroidImportance.DEFAULT,
  });
}

async function ensureCookingChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(COOKING_CHANNEL_ID, {
    name: notificationCopy('notifications.channels.cooking', 'Cooking timers'),
    importance: AndroidImportance.HIGH,
    enableVibrate: true,
  });
}

export async function ensureCoachesChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(COACHES_CHANNEL_ID, {
    name: notificationCopy('notifications.channels.coaches', 'Coaches'),
    importance: AndroidImportance.DEFAULT,
  });
}

export async function ensureChallengesChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHALLENGES_CHANNEL_ID, {
    name: notificationCopy('notifications.channels.challenges', 'Challenges'),
    importance: AndroidImportance.DEFAULT,
  });
}

async function ensureMindfulnessChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(MINDFULNESS_CHANNEL_ID, {
    name: notificationCopy(
      'notifications.channels.mindfulness',
      'Meditation timer'
    ),
    importance: AndroidImportance.HIGH,
    enableVibrate: true,
  });
}

export async function ensureMedicationReminderChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(
    MEDICATION_REMINDER_CHANNEL_ID,
    {
      name: notificationCopy(
        'notifications.channels.medicationReminders',
        'Medication reminders'
      ),
      importance: AndroidImportance.HIGH,
      enableVibrate: true,
    }
  );
}

export async function ensureSymptomReminderChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('symptom-reminders', {
    name: notificationCopy(
      'notifications.channels.symptomReminders',
      'Symptom reminders'
    ),
    importance: AndroidImportance.HIGH,
    enableVibrate: true,
  });
}

/**
 * Updates the app-local notifications toggle (backed by appPreferencesStore,
 * independent of the OS notification permission). Turning notifications off also
 * cancels any alerts already scheduled (rest-timer + fasting-goal) so they don't
 * still fire after the user opts out.
 */
export async function setNotificationsEnabled(enabled: boolean): Promise<void> {
  useAppPreferencesStore.getState().setNotificationsEnabled(enabled);
  if (!enabled) {
    await cancelAllScheduledNotifications();
  }
}

/**
 * Updates the rest-timer notification toggle. Turning it off also cancels any
 * pending rest-complete ping so one scheduled mid-rest doesn't still fire.
 */
export async function setRestTimerNotificationsEnabled(
  enabled: boolean
): Promise<void> {
  useAppPreferencesStore.getState().setRestTimerNotificationsEnabled(enabled);
  if (!enabled) {
    await cancelScheduledRestNotifications();
  }
}

async function cancelScheduledRestNotifications(): Promise<void> {
  try {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      pending
        .filter((n) => n.content.categoryIdentifier === REST_COMPLETE_CATEGORY)
        .map((n) =>
          Notifications.cancelScheduledNotificationAsync(n.identifier)
        )
    );
  } catch (err) {
    addLog(
      `cancelScheduledRestNotifications failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

export async function initNotifications(): Promise<void> {
  if (initialized) return;
  initialized = true;

  try {
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const category = notification.request.content.categoryIdentifier;
        const isMedReminder =
          category === MEDICATION_REMINDER_CATEGORY ||
          category === MEDICATION_REMINDER_GROUP_CATEGORY;
        const isRestPing = category === REST_COMPLETE_CATEGORY;
        const kind = notification.request.content.data?.kind;
        const isCoachMessage = kind === COACH_MESSAGE_KIND;
        const isMoodCheckin =
          kind === MOOD_CHECKIN_KIND ||
          kind === ORAL_CARE_REMINDER_KIND ||
          kind === IMMUNIZATION_REMINDER_KIND ||
          kind === BEDTIME_REMINDER_KIND ||
          kind === ROUTINE_REMINDER_KIND ||
          kind === REFILL_REMINDER_KIND ||
          kind === CHALLENGE_WEEK_LEADER_KIND ||
          kind === FUELING_REMINDER_KIND ||
          kind === FUELING_DRINK_REMINDER_KIND;
        // iOS also runs this while the app is frontmost-but-inactive (screen
        // locking, app switcher), where the chime never plays — so there the
        // ping carries the cue itself instead of being hidden as a duplicate.
        const restPingOwnsCue =
          isRestPing && AppState.currentState !== 'active';
        // The brushing and meditation timers cue in the app; their pings are
        // for when it is not.
        const brushingPingOwnsCue =
          (kind === BRUSHING_TIMER_KIND ||
            kind === MEDITATION_TIMER_KIND ||
            kind === COOKING_TIMER_KIND) &&
          AppState.currentState !== 'active';
        return {
          shouldShowBanner:
            isMedReminder ||
            isMoodCheckin ||
            isCoachMessage ||
            restPingOwnsCue ||
            brushingPingOwnsCue,
          shouldShowList:
            isMedReminder ||
            isMoodCheckin ||
            isCoachMessage ||
            restPingOwnsCue ||
            brushingPingOwnsCue,
          // Muted only while the chime owns the cue, so the two never double up.
          shouldPlaySound: !(
            (isRestPing && willPlayRestCompleteSound()) ||
            (kind === COOKING_TIMER_KIND && willPlayRestCompleteSound())
          ),
          shouldSetBadge: false,
        };
      },
    });

    await registerLocalizedNotificationPresentation();
  } catch (err) {
    addLog(`initNotifications failed: ${(err as Error).message}`, 'ERROR');
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'granted') return true;
    if (current.status === 'denied') return false;

    const requested = await Notifications.requestPermissionsAsync();
    if (requested.status === 'granted') return true;

    if (!hasShownDeniedToast) {
      hasShownDeniedToast = true;
      Toast.show({
        type: 'info',
        text1: notificationCopy(
          'notifications.permission.notificationsOff',
          'Notifications off'
        ),
        text2: notificationCopy(
          'notifications.permission.timerInApp',
          'Timer will still alert in the app.'
        ),
      });
    }
    return false;
  } catch (err) {
    addLog(
      `ensureNotificationPermission failed: ${(err as Error).message}`,
      'ERROR'
    );
    return false;
  }
}

export async function hasNotificationPermission(): Promise<boolean> {
  return (await getNotificationPermissionStatus()) === 'granted';
}

export async function getNotificationPermissionStatus(): Promise<AppNotificationPermission> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'granted') return 'granted';
    if (current.status === 'denied') return 'denied';
    return 'undetermined';
  } catch (err) {
    addLog(
      `getNotificationPermissionStatus failed: ${(err as Error).message}`,
      'ERROR'
    );
    return 'undetermined';
  }
}

export async function openSystemNotificationSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch (err) {
    addLog(
      `openSystemNotificationSettings failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

/**
 * Request notification permission without any interstitial UI. The OS shows
 * its prompt only while the status is undetermined; once denied or granted
 * this resolves with the current status silently — after a denial only system
 * settings can change it.
 */
export async function requestNotificationPermission(): Promise<AppNotificationPermission> {
  try {
    const requested = await Notifications.requestPermissionsAsync();
    if (requested.status === 'granted') return 'granted';
    return requested.status === 'denied' ? 'denied' : 'undetermined';
  } catch (err) {
    addLog(
      `requestNotificationPermission failed: ${(err as Error).message}`,
      'ERROR'
    );
    return 'undetermined';
  }
}

/**
 * One-time Android prompt for the "Alarms & reminders" special access.
 * Without it, expo-notifications schedules inexact alarms that the OS batches
 * ~15s late, so rest-complete pings and medication reminders lag their
 * deadline. Denied by default on Android 13+; only the user can grant it,
 * via system settings.
 */
export async function maybePromptForExactAlarmPermission(): Promise<void> {
  if (!ExactAlarmBridge.isAvailable) return;
  if (!useAppPreferencesStore.getState().notificationsEnabled) return;
  try {
    if (!(await hasNotificationPermission())) return;
    if (await ExactAlarmBridge.canScheduleExactAlarms()) return;
    if ((await AsyncStorage.getItem(EXACT_ALARM_PROMPT_KEY)) === 'true') return;
    await AsyncStorage.setItem(EXACT_ALARM_PROMPT_KEY, 'true');
    Alert.alert(
      notificationCopy('notifications.exactAlarm.title', 'On-time alerts'),
      notificationCopy(
        'notifications.exactAlarm.message',
        'Android delays scheduled alerts unless SparkyFitness is allowed to set exact alarms. Enable \"Alarms & reminders\" so rest timers and medication reminders ring on time.'
      ),
      [
        {
          text: notificationCopy('notifications.exactAlarm.notNow', 'Not Now'),
          style: 'cancel',
        },
        {
          text: notificationCopy(
            'notifications.exactAlarm.openSettings',
            'Open Settings'
          ),
          onPress: () => {
            void ExactAlarmBridge.openExactAlarmSettings().catch(
              (err: unknown) => {
                addLog(
                  `openExactAlarmSettings failed: ${(err as Error).message}`,
                  'ERROR'
                );
              }
            );
          },
        },
      ]
    );
  } catch (err) {
    addLog(
      `maybePromptForExactAlarmPermission failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

export async function scheduleRestNotification(
  exerciseName: string,
  seconds: number,
  content?: { title?: string; body?: string }
): Promise<string | null> {
  const prefs = useAppPreferencesStore.getState();
  if (!prefs.notificationsEnabled || !prefs.restTimerNotificationsEnabled)
    return null;

  const granted = await ensureNotificationPermission();
  if (!granted) return null;

  // Any still-displayed rest ping is stale once the next rest starts.
  // Fire-and-forget: awaiting would delay the TIME_INTERVAL trigger, which
  // anchors its fire time at native construction.
  void dismissDeliveredRestNotifications();

  const chimeSounds = await willBackgroundRestChimeSound();

  try {
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title:
          content?.title ??
          notificationCopy('notifications.rest.title', 'Rest complete'),
        body: content?.body ?? exerciseName,
        // With the background chime on, the chime is the sound and the ping
        // only shows the banner, so the two never ding together.
        sound: !chimeSounds,
        categoryIdentifier: REST_COMPLETE_CATEGORY,
        // At the default `active` level a Focus mode delivers the alert
        // silently, which defeats the point of a rest timer. Needs the
        // entitlement in app.config.ts; iOS falls back to `active` without it.
        interruptionLevel: 'timeSensitive',
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds,
        channelId: CHANNEL_ID,
      },
    });
    return id;
  } catch (err) {
    addLog(
      `scheduleRestNotification failed: ${(err as Error).message}`,
      'ERROR'
    );
    return null;
  }
}

interface TimerDoneNotification {
  logName: string;
  kind: string;
  channelId: string;
  ensureChannel: () => Promise<void>;
  titleKey: string;
  titleFallback: string;
  bodyKey: string;
  bodyFallback: string;
}

/**
 * A one-shot "timer done" ping for an in-app timer that counts from the wall
 * clock. JS timers stop while the phone is locked (Android suspends them), so
 * this is the cue when the target passes outside the app; in the app the
 * timer's own chime or haptic is the cue. Scheduling replaces any earlier ping
 * of the same timer, and nothing is scheduled without notifications or
 * permission.
 */
function createTimerDoneNotification(config: TimerDoneNotification) {
  let scheduledId: string | null = null;
  // Bumped by every schedule and cancel. A schedule that was overtaken while
  // it awaited permission or the channel (a pause, close or a second start)
  // must not leave its ping behind.
  let generation = 0;

  const cancelId = async (id: string): Promise<void> => {
    try {
      await Notifications.cancelScheduledNotificationAsync(id);
    } catch {
      // already fired or cancelled
    }
  };

  /** Cancels the held ping without touching the generation. */
  const clearScheduled = async (): Promise<void> => {
    const id = scheduledId;
    scheduledId = null;
    if (id) await cancelId(id);
  };

  const cancel = async (): Promise<void> => {
    generation += 1;
    await clearScheduled();
  };

  /** True when a ping was actually scheduled and kept. */
  const schedule = async (seconds: number): Promise<boolean> => {
    // Claim a generation before the first await, so a cancel or a newer
    // schedule made while the old ping is being cancelled makes this one stale.
    const token = ++generation;
    const isStale = () => token !== generation;
    await clearScheduled();
    if (isStale()) return false;
    if (seconds <= 0) return false;
    if (!useAppPreferencesStore.getState().notificationsEnabled) return false;
    if (!(await hasNotificationPermission()) || isStale()) return false;
    try {
      await config.ensureChannel();
      if (isStale()) return false;
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: notificationCopy(config.titleKey, config.titleFallback),
          body: notificationCopy(config.bodyKey, config.bodyFallback),
          sound: true,
          data: { kind: config.kind },
          interruptionLevel: 'timeSensitive',
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: Math.max(1, Math.round(seconds)),
          channelId: config.channelId,
        },
      });
      if (isStale()) {
        await cancelId(id);
        return false;
      }
      scheduledId = id;
      return true;
    } catch (err) {
      addLog(`${config.logName} failed: ${(err as Error).message}`, 'ERROR');
      return false;
    }
  };

  return { schedule, cancel };
}

const brushingTimerNotification = createTimerDoneNotification({
  logName: 'scheduleBrushingTimerNotification',
  kind: BRUSHING_TIMER_KIND,
  channelId: ORAL_CARE_CHANNEL_ID,
  ensureChannel: ensureOralCareChannel,
  titleKey: 'notifications.brushingTimer.title',
  titleFallback: 'Brushing done',
  bodyKey: 'notifications.brushingTimer.body',
  bodyFallback: 'Open SparkyFitness to save the brush.',
});

/** Pings when the brushing timer reaches its target outside the app. */
export const scheduleBrushingTimerNotification =
  brushingTimerNotification.schedule;
export const cancelBrushingTimerNotification = brushingTimerNotification.cancel;

const meditationTimerNotification = createTimerDoneNotification({
  logName: 'scheduleMeditationTimerNotification',
  kind: MEDITATION_TIMER_KIND,
  channelId: MINDFULNESS_CHANNEL_ID,
  ensureChannel: ensureMindfulnessChannel,
  titleKey: 'notifications.meditationTimer.title',
  titleFallback: 'Meditation complete',
  bodyKey: 'notifications.meditationTimer.body',
  bodyFallback: 'Open SparkyFitness to save your session.',
});

/**
 * Pings when the meditation countdown ends while the screen is off or the
 * app is in the background.
 */
export const scheduleMeditationTimerNotification =
  meditationTimerNotification.schedule;
export const cancelMeditationTimerNotification =
  meditationTimerNotification.cancel;

const cookingTimerNotification = createTimerDoneNotification({
  logName: 'scheduleCookingTimerNotification',
  kind: COOKING_TIMER_KIND,
  channelId: COOKING_CHANNEL_ID,
  ensureChannel: ensureCookingChannel,
  titleKey: 'notifications.cookingTimer.title',
  titleFallback: 'Timer done',
  bodyKey: 'notifications.cookingTimer.body',
  bodyFallback: 'A cooking timer in SparkyFitness has finished.',
});

/**
 * Pings when the next cook mode timer runs out while the app is not in
 * front; cook mode reschedules it whenever its timers change.
 */
export const scheduleCookingTimerNotification =
  cookingTimerNotification.schedule;
export const cancelCookingTimerNotification = cookingTimerNotification.cancel;

/** Dismiss every already-delivered rest ping from the tray. */
async function dismissDeliveredRestNotifications(): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      presented
        .filter(
          (n) => n.request.content.categoryIdentifier === REST_COMPLETE_CATEGORY
        )
        .map((n) =>
          Notifications.dismissNotificationAsync(n.request.identifier)
        )
    );
  } catch (err) {
    addLog(
      `dismissDeliveredRestNotifications failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

/**
 * Dismiss one delivered notification. Needed after an Android action press —
 * unlike iOS, Android leaves the notification in the tray.
 */
export async function dismissDeliveredNotification(
  identifier: string
): Promise<void> {
  try {
    await Notifications.dismissNotificationAsync(identifier);
  } catch (err) {
    addLog(
      `dismissDeliveredNotification failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

/**
 * Subscribe to notification action/tap responses. A thin wrapper so the
 * active-workout store can listen without importing expo-notifications and
 * without a store ↔ service import cycle.
 */
export function addNotificationResponseListener(
  listener: (response: Notifications.NotificationResponse) => void
) {
  return Notifications.addNotificationResponseReceivedListener(listener);
}

/**
 * Clears the fasting goal and pre-goal alerts already shown in the
 * notification tray, whichever fast they were for: once that fast has ended
 * its alerts are no longer on record (#3487).
 */
export async function dismissDeliveredFastGoalAlerts(): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      presented
        .filter((n) => n.request.content.data?.kind === FASTING_GOAL_ALERT_KIND)
        .map((n) => dismissDeliveredNotification(n.request.identifier))
    );
  } catch (err) {
    addLog(
      `dismissDeliveredFastGoalAlerts failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

/**
 * Schedules a local notification to fire at a fast's goal (target end) time.
 * Returns the scheduled notification id, or `null` when the target is already
 * past / invalid, or notification permission was denied.
 */
export async function scheduleFastGoalNotification(
  targetEndTime: string,
  fastId?: string
): Promise<string | null> {
  const prefs = useAppPreferencesStore.getState();
  if (!prefs.notificationsEnabled || !prefs.fastingGoalNotificationsEnabled)
    return null;

  const target = new Date(targetEndTime);
  if (Number.isNaN(target.getTime()) || target.getTime() <= Date.now()) {
    return null;
  }

  const granted = await ensureNotificationPermission();
  if (!granted) return null;

  try {
    const serverId = await currentServerId();
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: notificationCopy(
          'notifications.fasting.title',
          'Fasting goal reached'
        ),
        body: notificationCopy(
          'notifications.fasting.body',
          "You've hit your fasting goal. Great work!"
        ),
        sound: true,
        categoryIdentifier: FASTING_GOAL_CATEGORY,
        data: {
          kind: FASTING_GOAL_ALERT_KIND,
          ...(fastId ? { fastId } : {}),
          ...(serverId ? { serverId } : {}),
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: target,
        channelId: FASTING_CHANNEL_ID,
      },
    });
    return id;
  } catch (err) {
    addLog(
      `scheduleFastGoalNotification failed: ${(err as Error).message}`,
      'ERROR'
    );
    return null;
  }
}

/**
 * Tells the person, once, that a workout logged without a connection has
 * waited a week to upload (#1983). Shown now, without asking for permission:
 * a reminder nobody asked for must not open a permission prompt.
 */
export async function showOfflineUploadReminder(): Promise<boolean> {
  if (!useAppPreferencesStore.getState().notificationsEnabled) return false;
  if (!(await hasNotificationPermission())) return false;
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: notificationCopy(
          'notifications.offlineUploads.title',
          'A workout is waiting to upload'
        ),
        body: notificationCopy(
          'notifications.offlineUploads.body',
          'Open SparkyFitness when your server can be reached.'
        ),
      },
      trigger: null,
    });
    return true;
  } catch (err) {
    addLog(
      `showOfflineUploadReminder failed: ${(err as Error).message}`,
      'ERROR'
    );
    return false;
  }
}

/**
 * Schedules a notification 30 minutes (or custom minutes) prior to fasting goal completion.
 */
export async function scheduleFastPreEndNotification(
  targetEndTime: string,
  preEndMinutes: number = 30,
  fastId?: string
): Promise<string | null> {
  const prefs = useAppPreferencesStore.getState();
  if (!prefs.notificationsEnabled || !prefs.fastingGoalNotificationsEnabled)
    return null;

  const target = new Date(targetEndTime);
  const preEnd = new Date(target.getTime() - preEndMinutes * 60 * 1000);
  if (Number.isNaN(preEnd.getTime()) || preEnd.getTime() <= Date.now()) {
    return null;
  }

  const granted = await ensureNotificationPermission();
  if (!granted) return null;

  try {
    const serverId = await currentServerId();
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: notificationCopy(
          'notifications.fastingPreEnd.title',
          'Fasting goal ending soon'
        ),
        body: notificationCopy(
          'notifications.fastingPreEnd.body',
          `Your fast will reach its goal in ${preEndMinutes} minutes.`,
          { minutes: preEndMinutes }
        ),
        sound: true,
        categoryIdentifier: FASTING_GOAL_CATEGORY,
        data: {
          kind: FASTING_GOAL_ALERT_KIND,
          ...(fastId ? { fastId } : {}),
          ...(serverId ? { serverId } : {}),
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: preEnd,
        channelId: FASTING_CHANNEL_ID,
      },
    });
    return id;
  } catch (err) {
    addLog(
      `scheduleFastPreEndNotification failed: ${(err as Error).message}`,
      'ERROR'
    );
    return null;
  }
}

/**
 * Schedules one hydration reminder per future time and returns the ids that
 * were scheduled. Never prompts for permission: this runs from a background
 * reconcile, and the settings toggle only turns on once permission is granted.
 */
export async function scheduleWaterReminderNotifications(
  times: Date[]
): Promise<string[]> {
  const prefs = useAppPreferencesStore.getState();
  if (!prefs.notificationsEnabled || !prefs.waterReminderEnabled) return [];
  if (!(await hasNotificationPermission())) return [];

  const nowMs = Date.now();
  const serverId = await currentServerId();
  const ids: string[] = [];
  for (const time of times) {
    const timeMs = time.getTime();
    if (Number.isNaN(timeMs) || timeMs <= nowMs) continue;
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: notificationCopy(
            'notifications.hydration.title',
            'Time to hydrate 💧'
          ),
          body: notificationCopy(
            'notifications.hydration.body',
            "You haven't logged any water in a while."
          ),
          sound: true,
          categoryIdentifier: HYDRATION_REMINDER_CATEGORY,
          data: {
            kind: HYDRATION_REMINDER_KIND,
            ...(serverId ? { serverId } : {}),
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: time,
          channelId: HYDRATION_CHANNEL_ID,
        },
      });
      ids.push(id);
    } catch (err) {
      addLog(
        `scheduleWaterReminderNotifications failed: ${(err as Error).message}`,
        'ERROR'
      );
      // All or nothing. A half-scheduled chain gets persisted as reconciled,
      // and the signature guard then blocks a retry for the reminders that
      // never made it. Returning nothing keeps the caller on its "an empty
      // result is not persisted" path, so the next reconcile tries again.
      await Promise.all(ids.map((id) => cancelScheduledNotification(id)));
      return [];
    }
  }
  return ids;
}

/**
 * Schedules one fueling reminder per future time and returns the ids that were
 * scheduled. Unlike the hydration chain this is something the person started on
 * purpose, so it only needs notifications turned on and the OS permission.
 * All or nothing: a half-scheduled plan would leave the person under-fueled
 * with no sign anything was missing.
 */
interface FuelingScheduleOptions {
  /**
   * Called with the reminders a failed schedule could not roll back, so the
   * caller can keep them for a later cancel.
   */
  onUncancelled?: (ids: string[]) => void;
}

/** Cancels a half-scheduled chain and reports the ids that would not cancel. */
async function rollBackFuelingChain(
  ids: string[],
  options: FuelingScheduleOptions
): Promise<void> {
  const results = await Promise.allSettled(
    ids.map((id) => cancelScheduledNotification(id, { rethrow: true }))
  );
  const stuck = ids.filter((_, index) => results[index].status === 'rejected');
  if (stuck.length > 0) options.onUncancelled?.(stuck);
}

export async function scheduleFuelingReminderNotifications(
  times: Date[],
  portionGrams: number,
  productName: string,
  food: {
    foodId: string;
    variantId: string;
    servingSize: number;
    servingUnit: string;
  } | null = null,
  options: FuelingScheduleOptions = {}
): Promise<string[]> {
  if (!useAppPreferencesStore.getState().notificationsEnabled) return [];
  if (!(await hasNotificationPermission())) return [];

  const serverId = await currentServerId();
  const nowMs = Date.now();
  const ids: string[] = [];
  for (const time of times) {
    const timeMs = time.getTime();
    if (Number.isNaN(timeMs) || timeMs <= nowMs) continue;
    // Notifications turned off mid-way: what was set is undone below.
    if (!useAppPreferencesStore.getState().notificationsEnabled) break;
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: notificationCopy(
            'notifications.fueling.title',
            'Time to fuel ⚡'
          ),
          body: notificationCopy(
            'notifications.fueling.body',
            'Take {{grams}} g of carbs.',
            { grams: portionGrams }
          ),
          sound: true,
          categoryIdentifier: FUELING_REMINDER_CATEGORY,
          data: {
            kind: FUELING_REMINDER_KIND,
            // The Log it button acts on the server that made the plan.
            ...(serverId ? { serverId } : {}),
            portionGrams: String(portionGrams),
            productName,
            ...(food
              ? {
                  foodId: food.foodId,
                  variantId: food.variantId,
                  servingSize: String(food.servingSize),
                  servingUnit: food.servingUnit,
                }
              : {}),
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: time,
          channelId: FUELING_CHANNEL_ID,
        },
      });
      ids.push(id);
    } catch (err) {
      addLog(
        `scheduleFuelingReminderNotifications failed: ${(err as Error).message}`,
        'ERROR'
      );
      await rollBackFuelingChain(ids, options);
      return [];
    }
  }
  // A switch-off that ran while this chain was being set cancelled the whole
  // queue only up to that moment, so anything sent after it is undone here.
  if (!useAppPreferencesStore.getState().notificationsEnabled) {
    await rollBackFuelingChain(ids, options);
    return [];
  }
  return ids;
}

/**
 * Schedules one drink reminder per future time on the fueling channel, with the
 * same all-or-nothing rule and permission gate as the carbohydrate reminders.
 */
export async function scheduleDrinkReminderNotifications(
  times: Date[],
  mlPerDrink: number,
  options: FuelingScheduleOptions = {}
): Promise<string[]> {
  if (!useAppPreferencesStore.getState().notificationsEnabled) return [];
  if (!(await hasNotificationPermission())) return [];

  const nowMs = Date.now();
  const ids: string[] = [];
  for (const time of times) {
    const timeMs = time.getTime();
    if (Number.isNaN(timeMs) || timeMs <= nowMs) continue;
    // Notifications turned off mid-way: what was set is undone below.
    if (!useAppPreferencesStore.getState().notificationsEnabled) break;
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: notificationCopy(
            'notifications.fuelingDrink.title',
            'Time to drink 💧'
          ),
          body: notificationCopy(
            'notifications.fuelingDrink.body',
            'Have a drink, about {{ml}} ml.',
            { ml: mlPerDrink }
          ),
          sound: true,
          data: { kind: FUELING_DRINK_REMINDER_KIND },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: time,
          channelId: FUELING_CHANNEL_ID,
        },
      });
      ids.push(id);
    } catch (err) {
      addLog(
        `scheduleDrinkReminderNotifications failed: ${(err as Error).message}`,
        'ERROR'
      );
      await rollBackFuelingChain(ids, options);
      return [];
    }
  }
  // A switch-off that ran while this chain was being set cancelled the whole
  // queue only up to that moment, so anything sent after it is undone here.
  if (!useAppPreferencesStore.getState().notificationsEnabled) {
    await rollBackFuelingChain(ids, options);
    return [];
  }
  return ids;
}

export async function cancelScheduledNotificationsMatching(
  predicate: (request: Notifications.NotificationRequest) => boolean
): Promise<void> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled
        .filter(predicate)
        .map((n) => cancelScheduledNotification(n.identifier))
    );
  } catch (err) {
    addLog(
      `cancelScheduledNotificationsMatching failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

export async function cancelScheduledNotification(
  id: string | null,
  options: { rethrow?: boolean } = {}
): Promise<void> {
  if (id == null) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch (err) {
    addLog(
      `cancelScheduledNotification failed: ${(err as Error).message}`,
      'ERROR'
    );
    // A caller that keeps the id for a retry needs to know it failed.
    if (options.rethrow) throw err;
  }
}

/**
 * Clears the fueling reminders already shown in the tray, so a Log it button
 * from a finished or replaced plan cannot be pressed.
 */
export async function dismissDeliveredFuelingNotifications(): Promise<void> {
  if (
    typeof Notifications.getPresentedNotificationsAsync !== 'function' ||
    typeof Notifications.dismissNotificationAsync !== 'function'
  ) {
    return;
  }
  let presented: Notifications.Notification[] = [];
  try {
    presented = await Notifications.getPresentedNotificationsAsync();
  } catch {
    // nothing to dismiss
  }
  await Promise.all(
    presented
      .filter((n) => {
        const kind = n.request.content.data?.kind;
        return (
          kind === FUELING_REMINDER_KIND || kind === FUELING_DRINK_REMINDER_KIND
        );
      })
      .map(async (n) => {
        try {
          await Notifications.dismissNotificationAsync(n.request.identifier);
        } catch {
          // already dismissed
        }
      })
  );
}

/**
 * Cancels every pending local notification this app scheduled (rest-timer +
 * fasting-goal alerts). Callers' stored notification ids (the rest-timer id in
 * activeWorkoutStore, the persisted fasting goal record) are intentionally left
 * as-is: a cancel-by-stale-id is a harmless no-op, and the fasting record
 * self-heals on the next reconcile (which only re-runs when the fast actually
 * changes, at which point a stale record is dropped and rescheduled).
 */
export async function cancelAllScheduledNotifications(): Promise<void> {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch (err) {
    addLog(
      `cancelAllScheduledNotifications failed: ${(err as Error).message}`,
      'ERROR'
    );
  }
}

/** Haptic + optional foreground chime for the resting → ready flip. */
export function fireRestCompleteCue(): void {
  fireSuccessHaptic();
  playRestCompleteSound();
}

/** Test-only helper — resets module-level state and the preferences store. */
export function __resetNotificationStateForTests(): void {
  initialized = false;
  hasShownDeniedToast = false;
  __resetAppPreferencesStoreForTests();
}
