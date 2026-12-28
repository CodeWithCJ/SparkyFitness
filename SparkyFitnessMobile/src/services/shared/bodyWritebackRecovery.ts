import AsyncStorage from '@react-native-async-storage/async-storage';
import { isDayString } from '@workspace/shared';
import type { PreferenceFunctions } from './preferences';
import type { WritebackAccount } from './writebackAccount';

// A single broken day holds the cursor but must not block other pending days.
// Quota exhaustion and account changes stop the whole run.
export type WritebackOutcome = 'complete' | 'failed' | 'stop';

// A duplicate check can fail before the previous export is touched.
// Keep its signature so reverting an edit can cancel the retry without
// recreating a record the user may have removed from Health Connect.
export const DEFERRED_BODY_PREFIX = 'deferred:';

// A switch can change while the request for an older day or the native
// duplicate check is outstanding. Recheck before starting the replacement.
// A failed preference read must propagate so the sync can report failure.
export async function retryStillEnabled(
  account: WritebackAccount,
  load: PreferenceFunctions['loadHealthPreference'],
  preferenceKey: string
): Promise<boolean> {
  const enabled = await load<boolean>(account.key(preferenceKey), 'permission');
  account.check();
  return enabled === true;
}

function needsRetry(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const value: unknown = JSON.parse(raw);
    return (
      value === '' ||
      (typeof value === 'string' && value.startsWith(DEFERRED_BODY_PREFIX))
    );
  } catch {
    // Corrupt storage is not evidence of an unfinished export.
    return false;
  }
}

// Both native writers invalidate the previous signature before deleting a
// record, then replace it only after saving and tracking its replacement.
// Use that durable state to find interrupted dates outside the normal overlap.
// Keep the normal window bounded and never replay unrelated diary metrics.
export async function retryBodyWrites(
  account: WritebackAccount,
  platform: string,
  dates: string[],
  enabled: string[],
  retry: (day: string, metrics: Set<string>) => Promise<WritebackOutcome>
): Promise<WritebackOutcome> {
  if (!enabled.length || !dates.length) return 'complete';
  const prefix = platform + ':' + account.key('writebackBody');
  const names = new Map(
    enabled.map((id) => [id[0].toUpperCase() + id.slice(1) + 'Sig', id])
  );
  const candidates = (await AsyncStorage.getAllKeys()).filter(
    (key) =>
      key.startsWith(prefix) &&
      names.has(key.slice(prefix.length, -11)) &&
      isDayString(key.slice(-10)) &&
      key.slice(-10) < dates[0]
  );
  const incomplete = new Map<string, Set<string>>();
  for (let i = 0; i < candidates.length; i += 200) {
    account.check();
    for (const [key, value] of await AsyncStorage.multiGet(
      candidates.slice(i, i + 200)
    )) {
      if (!needsRetry(value)) continue;
      const day = key.slice(-10);
      const metric = names.get(key.slice(prefix.length, -11));
      if (!metric) continue;
      const metrics = incomplete.get(day) ?? new Set<string>();
      metrics.add(metric);
      incomplete.set(day, metrics);
    }
  }
  let outcome: WritebackOutcome = 'complete';
  for (const [day, metrics] of incomplete) {
    if (!account.current()) return 'stop';
    const result = await retry(day, metrics);
    if (result === 'stop' || !account.current()) return 'stop';
    if (result === 'failed') outcome = 'failed';
  }
  return outcome;
}
