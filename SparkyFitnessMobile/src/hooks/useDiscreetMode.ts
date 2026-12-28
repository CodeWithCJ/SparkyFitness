import { useCycleSettings } from './useCycleSettings';

export interface UseDiscreetModeResult {
  discreetMode: boolean;
  isLoading: boolean;
  isError: boolean;
}

/**
 * Centralized discreet mode hook with fail-closed privacy logic.
 *
 * Fail-closed guarantee: while settings are loading, when they could not be
 * loaded at all, or when explicitly set to true, `discreetMode` returns `true`
 * to protect sensitive health data from flashing on screen. A failed reload
 * of settings already loaded keeps their answer: the settings are reloaded on
 * every return to the app (#3864), and a bad connection then would otherwise
 * switch every cycle screen and label to discreet until the next good read.
 */
export function useDiscreetMode(): UseDiscreetModeResult {
  const { settings, isLoading, isError } = useCycleSettings();

  const discreetMode =
    isLoading ||
    (isError && settings === undefined) ||
    (settings?.discreet_mode ?? false);

  return {
    discreetMode,
    isLoading,
    isError,
  };
}
