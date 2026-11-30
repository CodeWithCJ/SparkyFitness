import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useDiaryDateStore } from '../stores/diaryDateStore';

/**
 * Re-anchors the diary date to the real today when the app returns to the
 * foreground. The per-screen `useFocusEffect` only fires on navigation focus,
 * so a tab that stays focused across an overnight background session never
 * re-runs it: reopening the app in the morning would keep showing yesterday's
 * diary under a "today" label. The AppState listener fires on foreground
 * return, which `useFocusEffect` does not. Mounted once at the app root.
 */
export function useDiaryDateRolloverSync(): void {
  const syncTodayRollover = useDiaryDateStore((s) => s.syncTodayRollover);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncTodayRollover();
      }
    });
    return () => subscription.remove();
  }, [syncTodayRollover]);
}
