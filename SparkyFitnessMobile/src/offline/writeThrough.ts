import { getActiveServerConfigId } from '../services/storage';
import { putCacheRows } from './cacheStore';
import { getOfflineDb } from './db';

/**
 * Keeps the phone's saved copy of a document in step with something the
 * server just accepted, so an offline read never returns the older value as if
 * it were current. Best effort: the request itself already succeeded.
 */
export async function writeCacheDocument(
  collection: string,
  key: string,
  payload: unknown
): Promise<void> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return;
    await putCacheRows(await getOfflineDb(), serverConfigId, collection, [
      { key, payload },
    ]);
  } catch {
    // A copy that could not be saved is simply read from the server next time.
  }
}

/** Drops saved documents the server no longer has, or that are now stale. */
export async function removeCacheDocuments(
  collection: string,
  keys: readonly string[]
): Promise<void> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return;
    const db = await getOfflineDb();
    for (const key of keys) {
      await db.run(
        `DELETE FROM cache WHERE server_config_id = ? AND collection = ? AND key = ?`,
        [serverConfigId, collection, key]
      );
    }
  } catch {
    // As above.
  }
}
