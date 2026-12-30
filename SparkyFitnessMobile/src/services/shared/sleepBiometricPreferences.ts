import type { PreferenceFunctions } from './preferences';

// Use the same verified destination as the sleep upload. An unscoped lookup
// can require another profile request midway through an otherwise valid run.
export function loadSleepBiometricPreferences(
  load: PreferenceFunctions['loadHealthPreference'],
  importScope = '',
  additionalKeys: readonly string[] = []
) {
  const enabled = async (key: string) => {
    try {
      return (await load<boolean>(importScope + key)) === true;
    } catch {
      return false;
    }
  };
  return Promise.all([
    enabled('syncHeartRateVariabilityEnabled'),
    enabled('syncRestingHeartRateEnabled'),
    ...additionalKeys.map(enabled),
  ]);
}
