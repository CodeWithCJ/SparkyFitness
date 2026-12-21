import { Platform } from 'react-native';

/**
 * Android cancels an app's AlarmManager alarms when the app is force-stopped,
 * but expo-notifications keeps the scheduled requests in its own store and
 * re-arms them only on boot or an app update. `getAllScheduledNotificationsAsync`
 * therefore still lists reminders whose alarms are gone, and a reconcile that
 * trusts the list never schedules them again (#3738).
 *
 * A reconcile that skips work because the list looks current asks here first:
 * until it has re-armed once in this process, it schedules everything again.
 * The state lives in this module, so every process start begins unarmed.
 * iOS keeps scheduled notifications through a force quit, so nothing is ever
 * needed there.
 */
export type ReminderRearmKind =
  'medication' | 'oralCare' | 'water' | 'routines';

const rearmed = new Set<ReminderRearmKind>();

/** True until `markAlarmsRearmed(kind)` has run in this process, on Android. */
export function needsAlarmRearm(kind: ReminderRearmKind): boolean {
  return Platform.OS === 'android' && !rearmed.has(kind);
}

/** Call once the kind's reminders have been scheduled (or none are wanted). */
export function markAlarmsRearmed(kind: ReminderRearmKind): void {
  rearmed.add(kind);
}

/** Starts every kind unarmed again, as a new process would. Tests only. */
export function __resetAlarmRearmForTests(): void {
  rearmed.clear();
}
