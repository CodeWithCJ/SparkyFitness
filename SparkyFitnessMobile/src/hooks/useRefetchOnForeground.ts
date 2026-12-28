import { useEffect } from 'react';
import { AppState } from 'react-native';

/**
 * Runs `refetch` each time the app returns to the foreground (AppState
 * 'active'), for data another device can change while this one is away.
 * TanStack's `refetchOnWindowFocus` never fires here: its focusManager is not
 * connected to AppState. Pass a stable callback.
 */
export function useRefetchOnForeground(
  refetch: () => void,
  enabled = true
): void {
  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refetch();
    });
    return () => subscription.remove();
  }, [enabled, refetch]);
}
