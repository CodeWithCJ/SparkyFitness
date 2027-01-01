import { addDays, toLocalDateString } from '../../utils/dateUtils';
import { MAX_WRITEBACK_DAYS } from './writebackDates';
import { confirmImportDestination } from './importDestination';
import { bodySignatureKey } from './bodyWriteback';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { accountGeneration } from '../../offline/accountGeneration';
import { apiFetch, normalizeUrl } from '../api/apiClient';
import {
  getActiveServerConfig,
  hasActiveServerConfigTransition,
  serverConfigGeneration,
  type ServerConfig,
} from '../storage';
import type { WritebackDateRange } from '../../WritebackMetrics';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface WritebackAccount {
  /** Export ownership follows the profile across server addresses. */
  key: (name: string) => string;
  /** Consent to upload device data is specific to the receiving address. */
  importKey: (name: string) => string;
  current: () => boolean;
  check: () => void;
}

// Server configurations can be reused for a different login. Resolve the
// authenticated profile without falling back to a cached or offline profile.
// Never assume that unscoped records on an upgraded phone belong to this user.
export interface HealthImport extends WritebackAccount {
  serverConfig: ServerConfig;
}

// Observer registration may start offline. The next successful verification
// can restore delivery without polling or remembering credentials.
type Listener = (account: WritebackAccount) => void;
const verifiedListeners = new Set<Listener>();
export function subscribeHealthAccountVerified(listener: Listener) {
  verifiedListeners.add(listener);
  return () => {
    verifiedListeners.delete(listener);
  };
}

async function verifyAccount(): Promise<
  (HealthImport & { profileName: string }) | null
> {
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
    const credential =
      serverConfig.authType === 'session'
        ? serverConfig.sessionToken
        : serverConfig.apiKey;
    if (!credential?.trim()) return null;
    const profile = await apiFetch<{ id: string; full_name?: string | null }>({
      serverConfig,
      endpoint: '/api/identity/profiles',
      serviceName: 'HealthSync',
      operation: 'identify account',
      logResponseBody: false,
    });
    if (typeof profile?.id !== 'string' || !profile.id || !current())
      return null;
    // The same profile can be reached via a LAN address or a domain.
    // Track its exports once, even when the saved connection changes.
    const [hash, destination] = await Promise.all([
      digestStringAsync(CryptoDigestAlgorithm.SHA256, profile.id),
      digestStringAsync(
        CryptoDigestAlgorithm.SHA256,
        JSON.stringify([normalizeUrl(serverConfig.url), profile.id])
      ),
    ]);
    if (!current()) return null;
    const account: WritebackAccount = {
      key: (name) => `wb:${hash}:${name}`,
      importKey: (name) => `wb:${destination}:${name}`,
      current,
      check: () => {
        if (!current()) throw new Error('Writeback account changed');
      },
    };
    await confirmImportDestination(account.importKey(''), current);
    if (!current()) return null;
    for (const listener of verifiedListeners) {
      try {
        listener(account);
      } catch {
        // Observer setup is optional. It cannot invalidate a verified login.
      }
    }
    return {
      ...account,
      serverConfig,
      profileName: profile.full_name?.trim() || profile.id,
    };
  } catch {
    return null;
  }
}

// Once an import choice is revoked, discard reads already in flight and
// stop sending chunks (including retries). Re-enabling cannot resume an old
// run. Cancelling an unrelated metric is safe: no cursor advances on abort.
let consentGeneration = 0;
export function cancelHealthImports(): void {
  consentGeneration++;
}

export async function healthImportAccount() {
  const generation = consentGeneration;
  const owner = await verifyAccount();
  if (!owner || generation !== consentGeneration) return null;
  const current = () => generation === consentGeneration && owner.current();
  return {
    ...owner,
    accountCurrent: owner.current,
    current,
    check: () => {
      if (!current()) throw new Error('Health sync account or consent changed');
    },
  };
}

// UI and outbound code need the profile scope, never the credentials.
export async function writebackAccount(): Promise<WritebackAccount | null> {
  const verified = await verifyAccount();
  if (!verified) return null;
  const { key, importKey, current, check } = verified;
  return { key, importKey, current, check };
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
