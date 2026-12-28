import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'garminProgramSentThrough';
const listeners = new Set<() => void>();

const read = (): string | null => {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

/**
 * The last day (YYYY-MM-DD) of a run program sent to Garmin Connect in one go,
 * remembered in this browser only so the Diary stops offering to send what is
 * already on the person's Garmin calendar. Null when nothing was sent.
 */
export const useGarminProgramSentThrough = (): string | null =>
  useSyncExternalStore(subscribe, read, () => null);

/** Remembers that the program was sent through `lastDay` (keeps the later day). */
export const rememberProgramSentToGarmin = (lastDay: string): void => {
  const current = read();
  const next = current && current > lastDay ? current : lastDay;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    return;
  }
  listeners.forEach((listener) => listener());
};
