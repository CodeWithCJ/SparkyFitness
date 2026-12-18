import { useRefetchOnFocus } from './useRefetchOnFocus';
import { useRefetchOnForeground } from './useRefetchOnForeground';

/** Pick up voice choices made on another client when returning to the screen/app. */
export function useVoicePreferencesRefresh(
  refetch: () => void,
  enabled = true
) {
  useRefetchOnFocus(refetch, enabled, 0);
  useRefetchOnForeground(refetch, enabled);
}
