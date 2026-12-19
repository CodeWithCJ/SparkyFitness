import { getActiveServerConfigId } from '../services/storage';
import { accountGeneration } from './accountGeneration';
import { putCacheRows } from './cacheStore';
import { getOfflineDb } from './db';

/**
 * Keeps the phone's saved copy of a document in step with something the
 * server just accepted, so an offline read never returns the older value as if
 * it were current. Best effort: the request itself already succeeded.
 * `askedUnder` is `accountGeneration()` from before the request: an answer
 * that lands after the account changed belongs to the other account and is
 * not saved.
 */
export async function writeCacheDocument(
  askedUnder: number,
  collection: string,
  key: string,
  payload: unknown
): Promise<void> {
  try {
    if (accountGeneration() !== askedUnder) return;
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId || accountGeneration() !== askedUnder) return;
    await putCacheRows(await getOfflineDb(), serverConfigId, collection, [
      { key, payload },
    ]);
  } catch {
    // A copy that could not be saved is simply read from the server next time.
  }
}

/** Drops saved documents the server no longer has, or that are now stale. */
export async function removeCacheDocuments(
  askedUnder: number,
  collection: string,
  keys: readonly string[]
): Promise<void> {
  try {
    if (accountGeneration() !== askedUnder) return;
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId || accountGeneration() !== askedUnder) return;
    const db = await getOfflineDb();
    for (const key of keys) {
      // Checked before each delete: a switch part way must not go on deleting.
      if (accountGeneration() !== askedUnder) return;
      await db.run(
        `DELETE FROM cache WHERE server_config_id = ? AND collection = ? AND key = ?`,
        [serverConfigId, collection, key]
      );
    }
  } catch {
    // As above.
  }
}
