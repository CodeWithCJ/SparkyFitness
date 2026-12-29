import { addDays, toLocalDateString } from '../../utils/dateUtils';
import { MAX_WRITEBACK_DAYS } from './writebackDates';
import { bodySignatureKey } from './bodyWriteback';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { accountGeneration } from '../../offline/accountGeneration';
import { apiFetch } from '../api/apiClient';
import {
  getActiveServerConfig,
  hasActiveServerConfigTransition,
  serverConfigGeneration,
} from '../storage';
import type { WritebackDateRange } from '../../WritebackMetrics';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface WritebackAccount {
  key: (name: string) => string;
  current: () => boolean;
  check: () => void;
}

// Server configurations can be reused for a different login. Resolve the
// authenticated profile without falling back to a cached or offline profile.
// Never assume that unscoped records on an upgraded phone belong to this user.
export async function writebackAccount(): Promise<WritebackAccount | null> {
  const generation = accountGeneration();
  const configGeneration = serverConfigGeneration();
  const current = () =>
    generation === accountGeneration() &&
    configGeneration === serverConfigGeneration() &&
    !hasActiveServerConfigTransition();
  if (!current()) return null;
  try {
    const serverConfig = await getActiveServerConfig();
    if (!serverConfig || !current()) return null;
    const profile = await apiFetch<{ id: string }>({
      serverConfig,
      endpoint: '/api/identity/profiles',
      serviceName: 'Writeback',
      operation: 'identify account',
      logResponseBody: false,
    });
    if (typeof profile?.id !== 'string' || !profile.id || !current())
      return null;
    // The same profile can be reached via a LAN address or a domain.
    // Track its exports once, even when the saved connection changes.
    const hash = await digestStringAsync(
      CryptoDigestAlgorithm.SHA256,
      profile.id
    );
    if (!current()) return null;
    return {
      key: (name) => `wb:${hash}:${name}`,
      current,
      check: () => {
        if (!current()) throw new Error('Writeback account changed');
      },
    };
  } catch {
    return null;
  }
}

let tail: Promise<void> = Promise.resolve();

function serialized<T>(run: () => Promise<T>): Promise<T> {
  const scheduled = tail.then(run);
  tail = scheduled.then(
    () => {},
    () => {}
  );
  return scheduled;
}

// A value may have arrived while the switch was off. Start observing empty
// dates afresh on opt-in, never erasing a successful or incomplete write.
// Serialize this with native writes so a signature cannot change underneath us.
export function resetEmptyBodyDays(
  account: WritebackAccount,
  platform: string,
  metric: string
): Promise<void> {
  return serialized(async () => {
    account.check();
    const today = toLocalDateString(new Date());
    const keys = Array.from(
      { length: MAX_WRITEBACK_DAYS + 1 },
      (_, i) =>
        platform +
        ':' +
        account.key(bodySignatureKey(metric, addDays(today, -i)))
    );
    const empty = (await AsyncStorage.multiGet(keys))
      .filter(([, value]) => value === JSON.stringify('none'))
      .map(([key]) => key);
    account.check();
    if (empty.length) await AsyncStorage.multiRemove(empty);
  });
}

// Capture the caller before queueing. A delayed operation must never run as
// the next user, including when the user switches away and back.
export function enqueueWriteback<T>(
  skipped: T,
  run: (account: WritebackAccount) => Promise<T>,
  expected?: WritebackAccount
): Promise<T> {
  const generation = accountGeneration();
  const config = serverConfigGeneration();
  return serialized(async () => {
    if (
      generation !== accountGeneration() ||
      config !== serverConfigGeneration() ||
      (expected && !expected.current())
    )
      return skipped;
    const account = await writebackAccount();
    if (!account || (expected && expected.key('') !== account.key('')))
      return skipped;
    return run(account);
  });
}

// Native range deletes cover every account that uses this app. Remove only
// owned IDs. Keep failed lists for retry, invalidating signatures first.
export async function removeTracked(
  account: WritebackAccount,
  platform: string,
  range: WritebackDateRange | null,
  remove: (name: string, value: unknown) => Promise<boolean>
): Promise<boolean> {
  const prefix = platform + ':' + account.key('writeback');
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => {
    if (
      !key.startsWith(prefix) ||
      !/(?:Ids|Uuids|Keys|Sig):\d{4}-\d{2}-\d{2}$/.test(key)
    )
      return false;
    const day = key.slice(-10);
    return !range || (range.from <= day && day <= range.to);
  });
  account.check();
  const signatures = keys.filter((key) => key.includes('Sig:'));
  if (signatures.length) await AsyncStorage.multiRemove(signatures);
  let ok = true;
  for (const key of keys) {
    if (key.includes('Sig:')) continue;
    if (!account.current()) return false;
    try {
      const raw = await AsyncStorage.getItem(key);
      if (raw === null) continue;
      account.check();
      if (await remove(key.slice(prefix.length, -11), JSON.parse(raw)))
        await AsyncStorage.removeItem(key);
      else ok = false;
    } catch {
      ok = false;
    }
  }
  return ok && account.current();
}
