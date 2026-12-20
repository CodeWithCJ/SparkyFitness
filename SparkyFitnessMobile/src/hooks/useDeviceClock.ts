import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { todayInZone } from '@workspace/shared';

import { getDeviceTimezone, getTodayDate } from '../utils/dateUtils';

const CLOCK_POLL_MS = 30_000;

/**
 * One poll and one AppState listener shared by every mounted `useToday` /
 * `useDeviceTimezone`, alive only while something listens. The poll runs in
 * the foreground only. Coming back to the foreground re-reads at once, which
 * covers a midnight or a zone change that happened while the app was away.
 */
const listeners = new Set<() => void>();
let pollTimer: ReturnType<typeof setInterval> | null = null;
let appStateSubscription: { remove: () => void } | null = null;

const notify = () => listeners.forEach((listener) => listener());

const startPolling = () => {
  if (pollTimer == null) pollTimer = setInterval(notify, CLOCK_POLL_MS);
};

const stopPolling = () => {
  if (pollTimer == null) return;
  clearInterval(pollTimer);
  pollTimer = null;
};

function subscribeToDeviceClock(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    if (AppState.currentState !== 'background') startPolling();
    appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        notify();
        startPolling();
      } else {
        stopPolling();
      }
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopPolling();
      appStateSubscription?.remove();
      appStateSubscription = null;
    }
  };
}

/**
 * Today's date (YYYY-MM-DD) in the device's time zone, moved on when midnight
 * passes or the zone changes while the app stays open.
 *
 * Use this in a component body instead of `getTodayDate()`: React Compiler
 * memoizes a plain call there once per mount, so the date would stay on the
 * day the component mounted.
 */
export function useToday(): string {
  return useSyncExternalStore(subscribeToDeviceClock, getTodayDate);
}

/**
 * The device's IANA time zone, read again while the app stays open. Use it
 * instead of `getDeviceTimezone()` in a component body (see `useToday`).
 */
export function useDeviceTimezone(): string {
  return useSyncExternalStore(subscribeToDeviceClock, getDeviceTimezone);
}

/**
 * Today's date (YYYY-MM-DD) in the given time zone, moved on when midnight
 * passes there while the app stays open. For data the server works out in
 * the account's zone, which can differ from the device's (see `useToday`).
 */
export function useTodayInZone(timezone: string): string {
  return useSyncExternalStore(subscribeToDeviceClock, () =>
    todayInZone(timezone)
  );
}

/**
 * The current time in milliseconds, rounded down to the minute and moved on
 * while the app stays open. For a cooldown or age check in a component body,
 * where a plain `Date.now()` would be memoized once per mount (see
 * `useToday`). The minute keeps the snapshot stable between renders.
 */
export function useNowMs(): number {
  return useSyncExternalStore(
    subscribeToDeviceClock,
    () => Math.floor(Date.now() / 60_000) * 60_000
  );
}
