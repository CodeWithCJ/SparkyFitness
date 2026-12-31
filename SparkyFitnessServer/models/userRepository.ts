import { lockAccountChatsForDelete } from './chatRepository.js';
import { listPostIdsOfUser, lockSocialUser } from './socialRepository.js';
import { removePostPhotos } from '../services/social/photoService.js';
import { PoolClient } from 'pg';
import { getClient, getSystemClient } from '../db/poolManager.js';
import {
  runReadOnlyWithDeadline,
  type QueryDeadlineOptions,
} from '../db/queryDeadline.js';
import type { MenstruationStatus } from '@workspace/shared';
import { clearApiKeySessionCache } from '../utils/apiKeySessionCache.js';
import { isAccountBanned } from '../utils/accountBan.js';

async function createUser(
  userId: string,
  email: string,
  hashedPassword: string,
  full_name: string,
  // The first-user trigger can make a new row an admin and overrides a role in
  // the INSERT, so a role that must not be admin is set by an UPDATE inside
  // the same transaction: the account is never committed as admin.
  role?: 'user'
) {
  const client = await getSystemClient(); // System client for user creation
  try {
    await client.query('BEGIN'); // Start transaction for atomicity
    // Insert into "user"
    await client.query(
      'INSERT INTO "user" (id, email, name, image, email_verified, created_at, updated_at) VALUES ($1, $2, $3, $4, true, now(), now())',
      [userId, email, full_name, null]
    );
    if (role) {
      await client.query('UPDATE "user" SET role = $1 WHERE id = $2', [
        role,
        userId,
      ]);
    }
    // Insert into "account" for email/password.
    // account_id MUST be the user's id, not their email: Better Auth's
    // sign-in looks for `providerId === 'credential' && accountId === user.id`,
    // so an email here makes the account invisible and sign-in fails with
    // "User not found" even though the row exists. (Tolerated before 1.7,
    // which started matching on accountId.) Social/OIDC rows are different --
    // those correctly store the provider's subject.
    await client.query(
      'INSERT INTO "account" (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now(), now())',
      [userId, 'credential', userId, hashedPassword]
    );
    // Initialize profile and goals safely
    await ensureUserInitialization(userId, full_name, null, client);
    await client.query('COMMIT'); // Commit transaction
    return userId;
  } catch (error) {
    await client.query('ROLLBACK'); // Rollback on error
    throw error;
  } finally {
    client.release();
  }
}
async function findUserByEmail(email: string) {
  const client = await getSystemClient(); // System client for finding user by email (authentication)
  try {
    const result = await client.query(
      `SELECT u.id, u.email, acc.password AS password_hash, u.role, true as is_active, p.full_name,
              u.two_factor_enabled, u.mfa_totp_enabled, u.mfa_email_enabled
       FROM "user" u
       LEFT JOIN "account" acc ON u.id = acc.user_id AND acc.provider_id = 'credential'
       LEFT JOIN profiles p ON u.id = p.id
       WHERE LOWER(u.email) = LOWER($1)
       ORDER BY p.full_name IS NOT NULL DESC, u.created_at DESC`,
      [email]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function findUserById(userId: string, options?: QueryDeadlineOptions) {
  const client = await getSystemClient(); // System client for finding user by ID (authentication/admin)
  return runReadOnlyWithDeadline(client, options, async (query) => {
    const result = await query(
      `SELECT u.id, u.email, u.role, u.created_at, p.full_name,
              tf.secret as mfa_secret,
              u.two_factor_enabled,
              u.mfa_totp_enabled,
              u.mfa_email_enabled,
              tf.backup_codes as mfa_recovery_codes,
              u.mfa_enforced
       FROM "user" u
       LEFT JOIN profiles p ON u.id = p.id
       LEFT JOIN two_factor tf ON u.id = tf.user_id
       WHERE u.id = $1`,
      [userId]
    );
    return result.rows[0];
  });
}
/**
 * Loads only identity fields needed to establish an authenticated request.
 * Unlike findUserById, this deliberately excludes MFA secrets and recovery
 * codes so bearer-token middleware never carries credential material.
 */
async function findAuthIdentityById(userId: string) {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT id, email, email_verified, name, image, role, banned,
              ban_reason, ban_expires, two_factor_enabled,
              mfa_totp_enabled, mfa_email_enabled, last_login_at,
              created_at, updated_at
         FROM "user"
        WHERE id = $1`,
      [userId]
    );
    const user = result.rows[0];
    if (!user || isAccountBanned(user)) return null;
    return user;
  } finally {
    client.release();
  }
}
async function findUserIdByEmail(email: string) {
  const client = await getSystemClient(); // System client for finding user ID by email (authentication)
  try {
    const result = await client.query(
      'SELECT id FROM "user" WHERE LOWER(email) = LOWER($1)',
      [email]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function getAccessibleUsers(userId: string) {
  const client = await getSystemClient(); // System client for bypassing RLS
  try {
    const result = await client.query(
      `SELECT
         fa.owner_user_id AS user_id,
         p.full_name,
         u.email AS email,
         fa.access_permissions AS permissions,
         fa.access_end_date
       FROM family_access fa
       JOIN profiles p ON p.id = fa.owner_user_id
       JOIN "user" u ON u.id = fa.owner_user_id
       WHERE fa.family_user_id = $1
         AND fa.is_active = TRUE
         AND (fa.access_end_date IS NULL OR fa.access_end_date > NOW())
         -- Compared as text: each owner writes their own row, and a cast would
         -- let one bad value fail the whole list.
         AND 'true' IN (
           fa.access_permissions->>'can_manage_diary',
           fa.access_permissions->>'can_manage_checkin',
           fa.access_permissions->>'can_view_reports',
           fa.access_permissions->>'can_manage_medications',
           fa.access_permissions->>'can_manage_symptoms'
         )`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
/** The profile fields sleep scoring reads (age and gender). */
export interface SleepUserProfile {
  date_of_birth?: string | null;
  gender?: string | null;
}

async function getUserProfile(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT p.id, p.full_name, p.phone_number, TO_CHAR(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, p.bio, p.avatar_url, p.gender, p.menstruation_status, o.target_weight, o.target_body_fat_percentage,
              TO_CHAR(o.target_weight_date, 'YYYY-MM-DD') AS target_weight_date
       FROM profiles p
       LEFT JOIN onboarding_data o ON p.id = o.user_id
       WHERE p.id = $1`,
      [userId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function updateUserProfile(
  userId: string,
  full_name: string | null | undefined,
  phone_number: string | null | undefined,
  date_of_birth: string | Date | null | undefined,
  bio: string | null | undefined,
  avatar_url: string | null | undefined,
  gender: string | null | undefined,
  menstruation_status?: MenstruationStatus | null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    // menstruation_status: undefined keeps the stored value (callers such as
    // the avatar upload send no status), null clears it.
    const result = await client.query(
      `UPDATE profiles
       SET full_name = COALESCE($2, full_name),
           phone_number = COALESCE($3, phone_number),
           date_of_birth = COALESCE($4, date_of_birth),
           bio = COALESCE($5, bio),
           avatar_url = COALESCE($6, avatar_url),
           gender = COALESCE($7, gender),
           menstruation_status = CASE WHEN $9::boolean THEN $8 ELSE menstruation_status END,
           updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [
        userId,
        full_name,
        phone_number,
        date_of_birth,
        bio,
        avatar_url,
        gender,
        menstruation_status ?? null,
        menstruation_status !== undefined,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// Account fields on the Better Auth "user" table; backs the chatbot profile
// tools (ai/tools/profileTools.ts).
async function getAuthUserProfile(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'SELECT id, email, name, image FROM "user" WHERE id = $1',
      [userId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// Partial COALESCE update of the Better Auth "user" row. Note: unlike
// updateUserEmail, an email change here does not update account.account_id
// for credential logins.
async function updateAuthUserProfile(
  userId: string,
  name: string | null,
  email: string | null,
  image: string | null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `UPDATE "user"
       SET name = COALESCE($2, name),
           email = COALESCE($3, email),
           image = COALESCE($4, image),
           updated_at = now()
       WHERE id = $1
       RETURNING id, email, name, image`,
      [userId, name, email, image]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function getCredentialPasswordHash(
  userId: string
): Promise<string | null> {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'SELECT password FROM "account" WHERE user_id = $1 AND provider_id = \'credential\'',
      [userId]
    );
    return result.rows[0]?.password ?? null;
  } finally {
    client.release();
  }
}
async function updateUserEmail(userId: string, newEmail: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query('BEGIN');
    // A changed email is unproven until re-verified.
    await client.query(
      'UPDATE "user" SET email = $1, email_verified = false, updated_at = now() WHERE id = $2',
      [newEmail, userId]
    );
    // account_id deliberately keeps the user id and is NOT rewritten to the new
    // email. Better Auth resolves the credential row with
    // `providerId === 'credential' && accountId === user.id`, so writing the
    // email here would make password sign-in fail with "User not found"
    // immediately after a user changes their address. Only `updated_at` moves;
    // the address itself lives on the "user" row updated above.
    await client.query(
      'UPDATE "account" SET account_id = $1, updated_at = now() WHERE user_id = $2 AND provider_id = \'credential\'',
      [userId, userId]
    );
    await client.query('COMMIT');
    return true;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
async function getUserRole(userId: string, options?: QueryDeadlineOptions) {
  const client = await getSystemClient(); // System client for getting user role (admin check)
  return runReadOnlyWithDeadline(client, options, async (query) => {
    const result = await query('SELECT role FROM "user" WHERE id = $1', [
      userId,
    ]);
    return result.rows[0] ? result.rows[0].role : null;
  });
}
async function updateUserRole(userId: string, role: string) {
  const client = await getSystemClient(); // System client for updating user role (admin operation)
  try {
    const result = await client.query(
      'UPDATE "user" SET role = $1, updated_at = now() WHERE id = $2 RETURNING id',
      [role, userId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}

async function createOidcUser(
  userId: string,
  email: string,
  fullName: string,
  providerId: string,
  oidcSub: string
) {
  const client = await getSystemClient(); // System client for OIDC user creation
  try {
    await client.query('BEGIN');
    // Insert into "user"
    const userResult = await client.query(
      `INSERT INTO "user" (id, email, image, created_at, updated_at)
             VALUES ($1, $2, $3, now(), now()) RETURNING id`,
      [userId, email, null]
    );
    const newUserId = userResult.rows[0].id;
    // Initialize profile and goals safely
    await ensureUserInitialization(newUserId, fullName, null, client);
    // Link the new user to the OIDC provider (account table)
    await client.query(
      'INSERT INTO "account" (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now(), now())',
      [oidcSub, 'oidc-' + providerId, newUserId]
    );
    await client.query('COMMIT');
    return newUserId;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
async function findUserOidcLink(userId: string, providerId: string) {
  const client = await getSystemClient(); // System client for finding OIDC link (authentication)
  try {
    const result = await client.query(
      'SELECT * FROM "account" WHERE user_id = $1 AND provider_id = $2',
      [userId, 'oidc-' + providerId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function createUserOidcLink(
  userId: string,
  providerId: string,
  oidcSub: string
) {
  const client = await getSystemClient(); // System client for creating OIDC link
  try {
    await client.query(
      'INSERT INTO "account" (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now(), now())',
      [oidcSub, 'oidc-' + providerId, userId]
    );
  } finally {
    client.release();
  }
}
async function findUserByOidcSub(oidcSub: string, providerId: string) {
  const client = await getSystemClient(); // System client for finding user by OIDC sub (authentication)
  try {
    const result = await client.query(
      `SELECT u.id, u.email, u.role, true as is_active
             FROM "user" u
             JOIN "account" acc ON u.id = acc.user_id
             WHERE acc.account_id = $1 AND acc.provider_id = $2`,
      [oidcSub, 'oidc-' + providerId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function updateUserOidcLink(linkId: string, newOidcSub: string) {
  const client = await getSystemClient(); // System client for updating OIDC link
  try {
    await client.query(
      'UPDATE "account" SET account_id = $1, updated_at = NOW() WHERE id = $2',
      [newOidcSub, linkId]
    );
  } finally {
    client.release();
  }
}
async function updatePasswordResetToken() {
  const client = await getSystemClient();
  try {
    // Legacy support: Better Auth uses its own system.
    // We return true to avoid breaking callers during transition.
    return true;
  } finally {
    client.release();
  }
}
async function findUserByPasswordResetToken(token: string) {
  const client = await getSystemClient(); // System client for password reset token lookup
  try {
    const result = await client.query(
      'SELECT id, email FROM "user" WHERE id = (SELECT user_id FROM "verification" WHERE value = $1 AND expires_at > NOW())',
      [token]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
/**
 * Turns the global two-factor flag on once an authenticator code has been
 * verified. Better Auth does this itself a moment before it marks the setup
 * verified; a change to the email-codes switch that lands in that gap could
 * lower it again, so the verify hook sets it once more afterwards.
 */
async function markTwoFactorEnabled(userId: string) {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    // The user's row lock first, as an MFA reset holds it until it commits, so
    // the check below reads what the reset left (a deleted authenticator
    // setup) and never repairs the flag over a finished reset.
    await client.query('SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE', [
      userId,
    ]);
    // Only while a verified authenticator setup still exists.
    await client.query(
      `UPDATE "user" SET two_factor_enabled = TRUE
        WHERE id = $1 AND two_factor_enabled IS NOT TRUE
          AND EXISTS (
            SELECT 1 FROM "two_factor" tf
             WHERE tf.user_id = $1 AND tf.verified IS TRUE
          )`,
      [userId]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
async function updateUserLastLogin(userId: string) {
  const client = await getSystemClient(); // System client for updating last login
  try {
    await client.query(
      'UPDATE "user" SET last_login_at = now(), updated_at = now() WHERE id = $1',
      [userId]
    );
  } finally {
    client.release();
  }
}
async function getAllUsers(
  limit: number,
  offset: number,
  searchTerm?: string | null
) {
  const client = await getSystemClient(); // System client for getting all users (admin operation)
  try {
    let query = `
      SELECT
        u.id,
        u.email,
        u.role,
        NOT COALESCE(u.banned, false) as is_active,
        u.created_at,
        u.last_login_at,
        u.mfa_totp_enabled,
        u.mfa_email_enabled,
        p.full_name,
        public.is_restricted_child(u.id) AS is_child
      FROM "user" u
      LEFT JOIN profiles p ON u.id = p.id
    `;
    const params = [];
    let whereClause = '';
    if (searchTerm) {
      whereClause += ` WHERE LOWER(u.email) LIKE LOWER($${params.length + 1}) OR LOWER(p.full_name) LIKE LOWER($${params.length + 1}) `;
      params.push(`%${searchTerm}%`);
    }
    query += whereClause;
    query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);
    const result = await client.query(query, params);
    return result.rows;
  } finally {
    client.release();
  }
}
async function deleteUser(userId: string) {
  const client = await getSystemClient(); // System client for deleting user (admin operation)
  try {
    await client.query('BEGIN'); // Start transaction for atomicity
    // Their Social posts cascade with the account; the pictures are files. The
    // lock keeps a post from being added between this read and the delete.
    await lockSocialUser(client, userId, 'exclusive');
    const socialPostIds = await listPostIdsOfUser(client, userId);
    await lockAccountChatsForDelete(client, userId);
    // Everything the user owns goes with them. Diary entries belonging to other
    // users survive because the library foreign keys null their pointer instead
    // of cascading; the entry carries its own snapshot of name and nutrition.
    const result = await client.query(
      'DELETE FROM "user" WHERE id = $1 RETURNING id',
      [userId]
    );
    await client.query('COMMIT');
    await removePostPhotos(socialPostIds);
    return result.rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
async function updateUserStatus(userId: string, isActive: boolean) {
  const client = await getSystemClient(); // System client for updating user status (admin operation)
  try {
    const banned = !isActive;
    await client.query('BEGIN');
    const result = await client.query(
      'UPDATE "user" SET banned = $1, ban_expires = NULL, updated_at = now() WHERE id = $2 RETURNING id',
      [banned, userId]
    );
    if (result.rowCount > 0 && banned) {
      // Deactivation must cut off live credentials immediately: delete
      // sessions (including impersonation sessions this account started) and
      // Better Auth API keys (keyed by reference_id = user id).
      await client.query(
        'DELETE FROM "session" WHERE user_id = $1 OR impersonated_by = $1',
        [userId]
      );
      await client.query('DELETE FROM public.api_key WHERE reference_id = $1', [
        userId,
      ]);
    }
    await client.query('COMMIT');
    if (result.rowCount > 0) clearApiKeySessionCache();
    return result.rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// Admin rename (PUT /api/admin/users/:userId/full-name, behind isAdmin). The
// profiles row belongs to another account, and its modify policy only lets an
// account change its own row, so this bypasses RLS like the other admin user
// actions.
async function updateUserFullName(userId: string, fullName: string) {
  const client = await getSystemClient(); // System client for renaming a user (admin operation)
  try {
    const result = await client.query(
      'UPDATE profiles SET full_name = $1, updated_at = now() WHERE id = $2 RETURNING id',
      [fullName, userId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
async function updateUserMfaSettings(
  userId: string,
  mfaSecret: string | null | undefined,
  mfaTotpEnabled: boolean | null | undefined,
  mfaEmailEnabled: boolean | null | undefined,
  mfaRecoveryCodes: string | string[] | null | undefined,
  mfaEnforced: boolean | null | undefined
) {
  const client = await getSystemClient();
  try {
    // One transaction: the UPDATE below locks the user's row until the commit,
    // so a reset that deletes the authenticator is seen whole (never half
    // done) by markTwoFactorEnabled, which takes the same lock.
    await client.query('BEGIN');
    const query = `
      UPDATE "user"
      SET mfa_totp_enabled = COALESCE($2, mfa_totp_enabled),
          mfa_email_enabled = COALESCE($3, mfa_email_enabled),
          -- Only a TOTP setup whose code was verified counts: mfa_totp_enabled
          -- is set when setup starts. An explicit false (an admin's reset)
          -- clears it. A flag that is already on while email codes were off
          -- can only have come from the authenticator app (Better Auth sets it
          -- a moment before it marks the setup verified), so it is kept.
          two_factor_enabled = CASE
            WHEN $2 IS FALSE THEN COALESCE($3, mfa_email_enabled)
            ELSE (
              EXISTS (
                SELECT 1 FROM "two_factor" tf
                 WHERE tf.user_id = "user".id AND tf.verified IS TRUE
              )
              OR COALESCE($3, mfa_email_enabled)
              OR (two_factor_enabled AND NOT mfa_email_enabled)
            )
          END,
          mfa_enforced = COALESCE($4, mfa_enforced),
          updated_at = now()
      WHERE id = $1
      RETURNING id
    `;
    const result = await client.query(query, [
      userId,
      mfaTotpEnabled,
      mfaEmailEnabled,
      mfaEnforced,
    ]);
    // A null secret clears the authenticator app altogether (an admin's MFA
    // reset). The whole row goes: one left behind, even without its secret,
    // still counts as TOTP already set up, and Better Auth then refuses to
    // set it up again (TOTP_ALREADY_ENABLED). Better Auth's own disable does
    // the same.
    if (mfaSecret === null) {
      await client.query('DELETE FROM "two_factor" WHERE user_id = $1', [
        userId,
      ]);
    } else if (mfaSecret !== undefined || mfaRecoveryCodes !== undefined) {
      const twoFactorQuery = `
        INSERT INTO "two_factor" (id, user_id, secret, backup_codes, created_at, updated_at)
        VALUES (gen_random_uuid(), $1, $2, $3, now(), now())
        ON CONFLICT (user_id) DO UPDATE SET
          secret = COALESCE($2, EXCLUDED.secret),
          backup_codes = COALESCE($3, EXCLUDED.backup_codes),
          updated_at = now()
      `;
      await client.query(twoFactorQuery, [userId, mfaSecret, mfaRecoveryCodes]);
    }
    await client.query('COMMIT');
    return result.rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
async function getMfaSettings(userId: string) {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      'SELECT mfa_totp_enabled, mfa_email_enabled, mfa_enforced FROM "user" WHERE id = $1',
      [userId]
    );
    const settings = result.rows[0];
    return {
      totp_enabled: settings?.mfa_totp_enabled || false,
      email_mfa_enabled: settings?.mfa_email_enabled || false,
      mfa_enforced: settings?.mfa_enforced || false,
    };
  } finally {
    client.release();
  }
}
async function isOidcUser(userId: string) {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      'SELECT EXISTS (SELECT 1 FROM "account" WHERE user_id = $1 AND provider_id LIKE \'oidc-%\') AS is_oidc_user',
      [userId]
    );
    return result.rows[0].is_oidc_user;
  } finally {
    client.release();
  }
}
async function ensureUserInitialization(
  userId: string,
  fullName: string,
  avatarUrl: string | null | undefined = null,
  existingClient: PoolClient | null = null
) {
  const client = existingClient || (await getSystemClient());
  try {
    if (!existingClient) await client.query('BEGIN');
    await client.query(
      'INSERT INTO profiles (id, full_name, avatar_url, created_at, updated_at) ' +
        'SELECT $1, $2, $3, now(), now() WHERE NOT EXISTS (SELECT 1 FROM profiles WHERE id = $1)',
      [userId, fullName, avatarUrl]
    );
    // Ensure user_goals exists (the base goal with NULL date)
    await client.query(
      'INSERT INTO user_goals (user_id, created_at, updated_at) ' +
        'SELECT $1, now(), now() WHERE NOT EXISTS (SELECT 1 FROM user_goals WHERE user_id = $1 AND goal_date IS NULL)',
      [userId]
    );
    // Ensure onboarding_status exists
    await client.query(
      'INSERT INTO onboarding_status (user_id, onboarding_complete, created_at, updated_at) ' +
        'SELECT $1, FALSE, now(), now() WHERE NOT EXISTS (SELECT 1 FROM onboarding_status WHERE user_id = $1)',
      [userId]
    );
    if (!existingClient) await client.query('COMMIT');
  } catch (error) {
    if (!existingClient) await client.query('ROLLBACK');
    throw error;
  } finally {
    if (!existingClient) client.release();
  }
}
export { createUser };
export { createOidcUser };
export { findUserByEmail };
export { findUserById };
export { findAuthIdentityById };
export { findUserIdByEmail };
export { getAccessibleUsers };
export { getUserProfile };
export { updateUserProfile };
export { getAuthUserProfile };
export { updateAuthUserProfile };
export { getCredentialPasswordHash };
export { updateUserEmail };
export { getUserRole };
export { updateUserRole };
export { updatePasswordResetToken };
export { findUserByPasswordResetToken };
export { findUserOidcLink };
export { createUserOidcLink };
export { findUserByOidcSub };
export { updateUserLastLogin };
export { getAllUsers };
export { deleteUser };
export { updateUserStatus };
export { updateUserFullName };
export { updateUserOidcLink };
export { updateUserMfaSettings };
export { markTwoFactorEnabled };
export { getMfaSettings };
export { isOidcUser };
export { ensureUserInitialization };
export default {
  createUser,
  createOidcUser,
  findUserByEmail,
  findUserById,
  findAuthIdentityById,
  findUserIdByEmail,
  getAccessibleUsers,
  getUserProfile,
  updateUserProfile,
  getAuthUserProfile,
  updateAuthUserProfile,
  getCredentialPasswordHash,
  updateUserEmail,
  getUserRole,
  updateUserRole,
  updatePasswordResetToken,
  findUserByPasswordResetToken,
  findUserOidcLink,
  createUserOidcLink,
  findUserByOidcSub,
  updateUserLastLogin,
  getAllUsers,
  deleteUser,
  updateUserStatus,
  updateUserFullName,
  updateUserOidcLink,
  updateUserMfaSettings,
  markTwoFactorEnabled,
  getMfaSettings,
  isOidcUser,
  ensureUserInitialization,
};
