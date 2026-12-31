import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

// One decision on this phone, never a list of previously approved accounts.
// The scope is a digest of the verified profile ID and normalized server URL.
export const IMPORT_DESTINATION = '@SparkyFitness/healthImportDestination';

// Keep the original migration key accessible to credential changes without
// loading the native health services (which themselves depend on storage).
export const IMPORT_UPGRADE =
  Platform.OS === 'ios'
    ? '@HealthKit:importUpgrade'
    : '@HealthConnect:importUpgrade';

// An offline upgrade may never have verified the outgoing account. Once it
// changes, a new login cannot establish ownership of device-wide cursors.
// A reservation already made for a verified profile stays retryable.
export async function retireUnclaimedProgress() {
  if ((await AsyncStorage.getItem(IMPORT_UPGRADE)) === null) {
    await AsyncStorage.setItem(IMPORT_UPGRADE, 'done');
  }
}

export async function importDecision(scope: string) {
  const value = await AsyncStorage.getItem(IMPORT_DESTINATION);
  if (value === scope) return 'allowed';
  if (value === 'off:' + scope) return 'declined';
  return 'pending';
}

// Clear before committing a switch, including when the next server is offline.
// Otherwise A → B → A without opening the prompt could reuse A's old approval.
export async function forgetImportDestination() {
  await retireUnclaimedProgress();
  return AsyncStorage.removeItem(IMPORT_DESTINATION);
}

// A connection save can be a new session for the same person. Keep the old
// choice inert until the next live profile lookup. A second save before that
// lookup could be an offline A → B → A, so never carry a suspended choice on.
const RECHECK = 'recheck:';

export async function suspendImportDestination(stillCurrent: () => boolean) {
  await retireUnclaimedProgress();
  const decision = await AsyncStorage.getItem(IMPORT_DESTINATION);
  if (decision && !decision.startsWith(RECHECK) && stillCurrent()) {
    await AsyncStorage.setItem(IMPORT_DESTINATION, RECHECK + decision);
  } else {
    await AsyncStorage.removeItem(IMPORT_DESTINATION);
  }
}

export async function confirmImportDestination(
  scope: string,
  current: () => boolean
) {
  const saved = await AsyncStorage.getItem(IMPORT_DESTINATION);
  if (!saved?.startsWith(RECHECK) || !current()) return;

  // The scope covers both the authenticated profile and normalized URL.
  const decision = saved.slice(RECHECK.length);
  if (decision === scope || decision === 'off:' + scope) {
    await AsyncStorage.setItem(IMPORT_DESTINATION, decision);
  } else {
    await AsyncStorage.removeItem(IMPORT_DESTINATION);
  }
}
