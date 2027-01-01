import AsyncStorage from '@react-native-async-storage/async-storage';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { accountGeneration } from '../../offline/accountGeneration';
import {
  getActiveServerConfig,
  hasActiveServerConfigTransition,
  serverConfigGeneration,
} from '../storage';
import type { WritebackAccount } from '../shared/writebackAccount';

// A local prefix can select which HealthKit notifications wake the app. It
// cannot authorize a sync. Never pass a cached owner to a reader or uploader.
export type ObserverScope = Pick<WritebackAccount, 'current' | 'importKey'>;
const storageKey = '@HealthKit:lastObserverScope';

// A disable or account switch can happen while a previous save is hashing.
let cacheRevision = 0;

// A saved connection ID can be reused with another URL or login. Bind the
// prefix to this exact connection without persisting credentials or URLs.
async function activeConnection() {
  const config = await getActiveServerConfig();
  if (!config) return null;
  const credential =
    config.authType === 'session' ? config.sessionToken : config.apiKey;
  if (!credential?.trim()) return null;
  return digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    JSON.stringify([
      config.id,
      config.url,
      config.authType,
      credential,
      config.proxyHeaders,
    ])
  );
}

export async function rememberObserverScope(owner: WritebackAccount) {
  const revision = ++cacheRevision;
  try {
    const connection = await activeConnection();
    if (revision === cacheRevision && connection && owner.current()) {
      await AsyncStorage.setItem(
        storageKey,
        JSON.stringify({ connection, prefix: owner.importKey('') })
      );
    }
  } catch {
    // Cache failure must not prevent setup for a verified account.
  }
}

export async function forgetObserverScope() {
  cacheRevision++;
  try {
    await AsyncStorage.removeItem(storageKey);
  } catch {
    // A different connection cannot use this entry even if removal failed.
  }
}

// A mismatch requires removing previous delivery types. Missing or temporarily
// inaccessible storage should leave native delivery alone until verification.
export async function loadObserverScope(): Promise<
  ObserverScope | 'changed' | null
> {
  const generation = accountGeneration();
  const configGeneration = serverConfigGeneration();
  const current = () =>
    generation === accountGeneration() &&
    configGeneration === serverConfigGeneration() &&
    !hasActiveServerConfigTransition();
  if (!current()) return null;
  try {
    const raw = await AsyncStorage.getItem(storageKey);
    if (!raw) return null;
    const { connection, prefix } = JSON.parse(raw);
    if (typeof prefix !== 'string' || !/^wb:[0-9a-f]{64}:$/.test(prefix))
      return null;
    const active = await activeConnection();
    if (!current() || !active) return null;
    if (active !== connection) return 'changed';
    return { importKey: (name) => prefix + name, current };
  } catch {
    return null;
  }
}
