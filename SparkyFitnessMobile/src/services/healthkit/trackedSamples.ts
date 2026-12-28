import {
  deleteObjects,
  type SampleTypeIdentifierWriteable,
} from '@kingstinct/react-native-healthkit';
import type { WritebackAccount } from '../shared/writebackAccount';
import { loadHealthPreference, saveHealthPreference } from './preferences';

export const ATTEMPT_KEY = 'SparkyWritebackAttempt';
export const pendingPrefix = 'pending:';

// A native save can succeed even when its result never reaches JS. Only
// target our exact attempt (including children of a food correlation).
export async function deleteTrackedSamples(
  account: WritebackAccount,
  type: SampleTypeIdentifierWriteable,
  ids: string[],
  metadataKey: string = ATTEMPT_KEY
) {
  const uuids: string[] = [];
  for (const id of ids) {
    if (!id.startsWith(pendingPrefix)) {
      uuids.push(id);
      continue;
    }
    const marker = id.slice(pendingPrefix.length);
    if (!marker || !marker.startsWith(account.key('')))
      throw new Error('Invalid sample marker');
    account.check();
    await deleteObjects(type, {
      metadata: { withMetadataKey: metadataKey, value: marker },
    });
  }
  if (uuids.length) {
    account.check();
    await deleteObjects(type, { uuids });
  }
}

// Keep the pending marker until every UUID is durable, even on a partial
// save. Leave the old handles intact if a delete fails.
export async function replaceSamples<T>(
  account: WritebackAccount,
  key: string,
  type: SampleTypeIdentifierWriteable,
  marker: string,
  entries: readonly T[],
  save: (entry: T) => Promise<{ uuid: string } | undefined>,
  metadataKey: string = ATTEMPT_KEY
) {
  const scoped = account.key(key);
  const previous = (await loadHealthPreference<string[]>(scoped)) ?? [];
  await deleteTrackedSamples(account, type, previous, metadataKey);
  if (entries.length) {
    account.check();
    await saveHealthPreference(scoped, [pendingPrefix + marker]);
  }
  const ids: string[] = [];
  for (const entry of entries) {
    account.check();
    const result = await save(entry);
    if (!result?.uuid) throw new Error('Missing saved sample UUID');
    ids.push(result.uuid);
  }
  await saveHealthPreference(scoped, ids);
}
