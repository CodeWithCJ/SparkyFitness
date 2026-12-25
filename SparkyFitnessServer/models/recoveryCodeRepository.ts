import crypto from 'node:crypto';
import { withSystemClient } from './accountRepository.js';

/**
 * A person has one set of recovery codes (#3006): each one opens the two-factor
 * step or resets a forgotten password. Only hashes are stored.
 */
export const hashRecoveryCode = (code: string): string =>
  crypto
    .createHash('sha256')
    .update(code.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .digest('hex');

export async function hasUnusedRecoveryCode(
  userId: string,
  code: string
): Promise<boolean> {
  return withSystemClient(async (client) => {
    const { rowCount } = await client.query(
      `SELECT 1 FROM account_recovery_codes
        WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
      [userId, hashRecoveryCode(code)]
    );
    return !!rowCount;
  });
}

/** Spends a code and returns its row id; undefined when it is not usable. */
export async function spendRecoveryCode(
  userId: string,
  code: string
): Promise<string | undefined> {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE account_recovery_codes SET used_at = now()
        WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
        RETURNING id`,
      [userId, hashRecoveryCode(code)]
    );
    return rows[0]?.id;
  });
}
