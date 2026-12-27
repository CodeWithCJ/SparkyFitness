import { getClient } from '../db/poolManager.js';

/** Read only the current key's access settings under its owner's RLS context. */
export async function getApiKeyAccess(userId: string, apiKeyId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT permissions, expires_at FROM api_key
       WHERE id = $1 AND reference_id = $2
         AND enabled IS NOT FALSE AND (expires_at IS NULL OR expires_at > NOW())`,
      [apiKeyId, userId]
    );
    return result.rows[0] as
      { permissions: string | null; expires_at: Date | null } | undefined;
  } finally {
    client.release();
  }
}
