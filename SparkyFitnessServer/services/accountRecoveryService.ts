import type { PoolClient } from 'pg';
import crypto from 'node:crypto';
import type { RecoveryStatusResponse } from '@workspace/shared';
import { auth } from '../auth.js';
import { log } from '../config/logging.js';
import { isDemoEmail } from '../middleware/demoGuardMiddleware.js';
import {
  findIdentityByEmail,
  findIdentityById,
  withSystemClient,
  withSystemTransaction,
} from '../models/accountRepository.js';
import rateLimitWindowRepository from '../models/rateLimitWindowRepository.js';
import { httpError } from '../utils/accountSecurity.js';
import { recordAccountEvent } from './accountEventService.js';
import {
  frontendUrl,
  hashToken,
  requireEmailPasswordLogin,
} from './accountInviteService.js';
import { isSmtpConfigured, sendRecoveryStartedEmail } from './emailService.js';
import { resolveEmailLanguage } from './emailTranslations.js';

const CODE_COUNT = 10;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_ATTEMPTS = 10;
const CODE_WINDOW_MS = 15 * 60 * 1000;
const CODE_RESET_MINUTES = 15;
const CONTACT_RESET_HOURS = 24;
/** A finished wait that nobody used is dropped after this long. */
const CLAIM_DAYS = 14;

const normalizeCode = (code: string): string =>
  code.toUpperCase().replace(/[^A-Z0-9]/g, '');

function newCode(): string {
  const chars = Array.from(
    { length: 12 },
    () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]
  ).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

/** The same token Better Auth's own reset email carries. */
async function createResetToken(
  userId: string,
  lifetimeMs: number
): Promise<string> {
  const context = await auth.$context;
  const token = crypto.randomBytes(24).toString('base64url');
  await context.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(Date.now() + lifetimeMs),
  });
  return token;
}

/**
 * A parent resets a child's password, so the child has no way of their own. The
 * lock makes this wait for a parent being activated, which also takes it.
 */
async function refuseRestrictedChild(
  client: PoolClient,
  userId: string
): Promise<void> {
  await client.query(
    'SELECT 1 FROM child_account_parents WHERE child_user_id = $1 FOR SHARE',
    [userId]
  );
  const identity = await findIdentityById(userId, client);
  if (identity?.is_restricted_child) {
    throw httpError(403, 'A parent resets the password for this account.');
  }
}

/**
 * A reset token for an account that is still its own. A parent may be linked
 * while it is being made, after their linking removed the ones that existed.
 */
async function issueResetToken(
  userId: string,
  lifetimeMs: number
): Promise<string> {
  const token = await createResetToken(userId, lifetimeMs);
  try {
    await withSystemTransaction((client) =>
      refuseRestrictedChild(client, userId)
    );
  } catch (error) {
    await withSystemClient((client) =>
      client.query('DELETE FROM verification WHERE identifier = $1', [
        `reset-password:${token}`,
      ])
    );
    throw error;
  }
  return token;
}

export async function generateRecoveryCodes(userId: string) {
  const codes = Array.from({ length: CODE_COUNT }, newCode);
  await withSystemTransaction(async (client) => {
    // Two requests at once would otherwise leave both batches valid.
    await client.query('SELECT 1 FROM "user" WHERE id = $1 FOR NO KEY UPDATE', [
      userId,
    ]);
    await refuseRestrictedChild(client, userId);
    await client.query(
      'DELETE FROM account_recovery_codes WHERE user_id = $1',
      [userId]
    );
    await client.query(
      `INSERT INTO account_recovery_codes (user_id, code_hash)
       SELECT $1, unnest($2::text[])`,
      [userId, codes.map((code) => hashToken(normalizeCode(code)))]
    );
  });
  await recordAccountEvent(userId, userId, 'recovery', {
    action: 'codes_created',
  });
  return { codes };
}

const INVALID_CODE = 'That email and recovery code do not match.';

/** Trades an email and an unused recovery code for a password reset token. */
export async function recoverWithCode(email: string, code: string) {
  await requireEmailPasswordLogin();
  const attempts = await rateLimitWindowRepository.hit(
    `recovery-code|${email}`,
    CODE_WINDOW_MS
  );
  if (attempts.count > CODE_ATTEMPTS) {
    throw httpError(429, 'Too many attempts. Please try again later.');
  }
  const user = isDemoEmail(email) ? null : await findIdentityByEmail(email);
  const used =
    user && !user.banned && !user.is_restricted_child
      ? await withSystemClient(async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `UPDATE account_recovery_codes SET used_at = now()
              WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
              RETURNING id`,
            [user.id, hashToken(normalizeCode(code))]
          );
          return rows[0]?.id;
        })
      : undefined;
  if (!user || !used) throw httpError(400, INVALID_CODE);
  let token: string;
  try {
    token = await issueResetToken(user.id, CODE_RESET_MINUTES * 60 * 1000);
  } catch (error) {
    // No token was made, so the code can be used again.
    await withSystemClient((client) =>
      client.query(
        'UPDATE account_recovery_codes SET used_at = NULL WHERE id = $1',
        [used]
      )
    );
    throw error;
  }
  await recordAccountEvent(user.id, null, 'recovery', { action: 'code_used' });
  return { token };
}

export async function getRecoveryStatus(
  userId: string
): Promise<RecoveryStatusResponse> {
  return withSystemClient(async (client) => {
    const codes = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM account_recovery_codes
        WHERE user_id = $1 AND used_at IS NULL`,
      [userId]
    );
    const contact = await client.query<{
      email: string;
      wait_days: number;
      status: 'pending' | 'accepted' | 'active';
    }>(
      `SELECT contact_email AS email, wait_days, status
         FROM account_recovery_contacts WHERE user_id = $1`,
      [userId]
    );
    const trustedBy = await client.query<{
      user_id: string;
      name: string | null;
      email: string;
      wait_days: number;
      request_id: string | null;
      available_at: Date | null;
    }>(
      `SELECT c.user_id, p.full_name AS name, u.email, c.wait_days,
              r.id AS request_id, r.available_at
         FROM account_recovery_contacts c
         JOIN "user" u ON u.id = c.user_id
         LEFT JOIN profiles p ON p.id = c.user_id
         LEFT JOIN account_recovery_requests r
           ON r.user_id = c.user_id AND r.contact_user_id = c.contact_user_id
          AND r.status = 'waiting'
          AND r.available_at > now() - make_interval(days => $2)
        WHERE c.contact_user_id = $1 AND c.status = 'active'`,
      [userId, CLAIM_DAYS]
    );
    return {
      codesRemaining: codes.rows[0]?.count ?? 0,
      contact: contact.rows[0] ?? null,
      trustedBy: trustedBy.rows.map(
        ({ request_id, available_at, ...person }) => ({
          ...person,
          request:
            request_id && available_at
              ? { id: request_id, available_at: available_at.toISOString() }
              : null,
        })
      ),
    };
  });
}

/** Chooses the trusted contact. They still have to accept. */
export async function setRecoveryContact(
  userId: string,
  email: string,
  waitDays: number
): Promise<void> {
  await requireEmailPasswordLogin();
  const me = await findIdentityById(userId);
  if (!me) throw httpError(404, 'Account not found.');
  if (me.email.toLowerCase() === email) {
    throw httpError(400, 'Choose someone other than yourself.');
  }
  const target = await findIdentityByEmail(email);
  await withSystemTransaction(async (client) => {
    await refuseRestrictedChild(client, userId);
    await client.query(
      `INSERT INTO account_recovery_contacts (user_id, contact_user_id, contact_email, wait_days)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET
         contact_user_id = EXCLUDED.contact_user_id, contact_email = EXCLUDED.contact_email,
         wait_days = EXCLUDED.wait_days, status = 'pending', accepted_at = NULL`,
      [userId, target?.id ?? null, email, waitDays]
    );
    // After the upsert holds the contact row, so a reset the old contact was
    // starting has committed and is cancelled too.
    await cancelWaitingRequests(client, userId);
  });
  await recordAccountEvent(userId, userId, 'recovery', {
    action: 'contact_chosen',
    email,
  });
}

async function cancelWaitingRequests(
  client: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  userId: string
): Promise<void> {
  await client.query(
    `UPDATE account_recovery_requests SET status = 'cancelled', resolved_at = now()
      WHERE user_id = $1 AND status = 'waiting'`,
    [userId]
  );
}

export async function removeRecoveryContact(userId: string): Promise<void> {
  await withSystemTransaction(async (client) => {
    // The delete takes the contact row first, so a reset being started at the
    // same moment has committed before the cancel looks for it.
    await client.query(
      'DELETE FROM account_recovery_contacts WHERE user_id = $1',
      [userId]
    );
    await cancelWaitingRequests(client, userId);
  });
  await recordAccountEvent(userId, userId, 'recovery', {
    action: 'contact_removed',
  });
}

/** An unverified address could be anyone's, so it never matches by email. */
const MY_CONTACT_REQUEST = `c.status = 'pending'
  AND (c.contact_user_id = me.id
       OR (c.contact_user_id IS NULL AND me.email_verified
           AND LOWER(c.contact_email) = LOWER(me.email)))`;

export async function listContactRequests(userId: string) {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<{
      user_id: string;
      name: string | null;
      email: string;
      wait_days: number;
    }>(
      `SELECT c.user_id, p.full_name AS name, u.email, c.wait_days
         FROM account_recovery_contacts c
         JOIN "user" u ON u.id = c.user_id
         LEFT JOIN profiles p ON p.id = c.user_id
         JOIN "user" me ON me.id = $1
        WHERE ${MY_CONTACT_REQUEST}`,
      [userId]
    );
    return rows;
  });
}

export async function answerContactRequest(
  userId: string,
  ownerUserId: string,
  accept: boolean
): Promise<{ needsConfirmation: boolean }> {
  // An address nobody verified could have been registered by anyone, so the
  // owner has to confirm who accepted.
  const answered = await withSystemClient(async (client) => {
    const sql = accept
      ? `UPDATE account_recovery_contacts c
            SET status = CASE WHEN me.email_verified THEN 'active' ELSE 'accepted' END,
                contact_user_id = me.id, accepted_at = now()
           FROM "user" me
          WHERE c.user_id = $1 AND me.id = $2 AND ${MY_CONTACT_REQUEST}
          RETURNING c.status`
      : `DELETE FROM account_recovery_contacts c USING "user" me
          WHERE c.user_id = $1 AND me.id = $2 AND ${MY_CONTACT_REQUEST}
          RETURNING c.status`;
    const { rows } = await client.query<{ status: string }>(sql, [
      ownerUserId,
      userId,
    ]);
    return rows[0];
  });
  if (!answered) throw httpError(404, 'Request not found.');
  await recordAccountEvent(ownerUserId, userId, 'recovery', {
    action: accept ? 'contact_accepted' : 'contact_declined',
  });
  return { needsConfirmation: accept && answered.status === 'accepted' };
}

/** The owner confirms a contact whose email the server could not verify. */
export async function confirmRecoveryContact(userId: string): Promise<void> {
  const me = await findIdentityById(userId);
  if (me?.is_restricted_child) {
    throw httpError(403, 'A parent resets the password for this account.');
  }
  const confirmed = await withSystemClient(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE account_recovery_contacts SET status = 'active'
        WHERE user_id = $1 AND status = 'accepted'`,
      [userId]
    );
    return !!rowCount;
  });
  if (!confirmed) throw httpError(404, 'Request not found.');
  await recordAccountEvent(userId, userId, 'recovery', {
    action: 'contact_confirmed',
  });
}

/** The trusted contact starts the wait. */
export async function startContactRecovery(
  contactUserId: string,
  ownerUserId: string
): Promise<void> {
  const request = await withSystemTransaction(async (client) => {
    const contact = await client.query<{ wait_days: number }>(
      `SELECT wait_days FROM account_recovery_contacts
        WHERE user_id = $1 AND contact_user_id = $2 AND status = 'active'
        FOR UPDATE`,
      [ownerUserId, contactUserId]
    );
    if (!contact.rows[0]) throw httpError(404, 'Account not found.');
    // A wait nobody claimed is closed so a new one can start.
    await client.query(
      `UPDATE account_recovery_requests SET status = 'cancelled', resolved_at = now()
        WHERE user_id = $1 AND status = 'waiting'
          AND available_at <= now() - make_interval(days => $2)`,
      [ownerUserId, CLAIM_DAYS]
    );
    const { rows } = await client.query<{ available_at: Date }>(
      `INSERT INTO account_recovery_requests (user_id, contact_user_id, available_at)
       VALUES ($1, $2, now() + make_interval(days => $3))
       ON CONFLICT (user_id) WHERE status = 'waiting' DO NOTHING
       RETURNING available_at`,
      [ownerUserId, contactUserId, contact.rows[0].wait_days]
    );
    if (!rows[0]) throw httpError(409, 'A reset is already waiting.');
    return rows[0];
  });
  await recordAccountEvent(ownerUserId, contactUserId, 'recovery', {
    action: 'reset_started',
  });
  if (isSmtpConfigured()) {
    try {
      const owner = await findIdentityById(ownerUserId);
      const contact = await findIdentityById(contactUserId);
      if (owner && contact) {
        await sendRecoveryStartedEmail(
          owner.email,
          contact.email,
          request.available_at.toISOString().slice(0, 10),
          frontendUrl('/settings'),
          await resolveEmailLanguage({ userId: ownerUserId })
        );
      }
    } catch (error: unknown) {
      log('error', 'Could not email the recovery notice:', error);
    }
  }
}

export async function listOwnRecoveryRequests(userId: string) {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      contact_name: string | null;
      contact_email: string;
      available_at: Date;
    }>(
      `SELECT r.id, p.full_name AS contact_name, u.email AS contact_email, r.available_at
         FROM account_recovery_requests r
         JOIN "user" u ON u.id = r.contact_user_id
         LEFT JOIN profiles p ON p.id = r.contact_user_id
        WHERE r.user_id = $1 AND r.status = 'waiting'
          AND r.available_at > now() - make_interval(days => $2)`,
      [userId, CLAIM_DAYS]
    );
    return rows.map((row) => ({
      ...row,
      available_at: row.available_at.toISOString(),
    }));
  });
}

/** The account owner, or the contact who started it, cancels a waiting reset. */
export async function cancelRecoveryRequest(
  userId: string,
  requestId: string
): Promise<void> {
  const row = await withSystemClient(async (client) => {
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE account_recovery_requests SET status = 'cancelled', resolved_at = now()
        WHERE id = $1 AND (user_id = $2 OR contact_user_id = $2) AND status = 'waiting'
        RETURNING user_id`,
      [requestId, userId]
    );
    return rows[0];
  });
  if (!row) throw httpError(404, 'Request not found.');
  await recordAccountEvent(row.user_id, userId, 'recovery', {
    action: 'reset_cancelled',
  });
}

/** After the wait, gives the contact a one-time link to pass on. */
export async function claimContactRecovery(
  contactUserId: string,
  requestId: string
): Promise<{ link: string }> {
  await requireEmailPasswordLogin();
  const row = await withSystemClient(async (client) => {
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE account_recovery_requests r SET status = 'completed', resolved_at = now()
         FROM account_recovery_contacts c
        WHERE r.id = $1 AND r.contact_user_id = $2 AND r.status = 'waiting'
          AND r.available_at <= now()
          AND r.available_at > now() - make_interval(days => $3)
          AND c.user_id = r.user_id AND c.contact_user_id = $2 AND c.status = 'active'
        RETURNING r.user_id`,
      [requestId, contactUserId, CLAIM_DAYS]
    );
    return rows[0];
  });
  if (!row) throw httpError(400, 'This reset is not ready or no longer valid.');
  let token: string;
  try {
    token = await issueResetToken(
      row.user_id,
      CONTACT_RESET_HOURS * 60 * 60 * 1000
    );
  } catch (error) {
    // No link was made, so the contact can ask again.
    await withSystemClient((client) =>
      client.query(
        `UPDATE account_recovery_requests r
            SET status = 'waiting', resolved_at = NULL
          WHERE r.id = $1 AND EXISTS (SELECT 1 FROM account_recovery_contacts c
                  WHERE c.user_id = r.user_id AND c.status = 'active'
                    AND c.contact_user_id = r.contact_user_id)`,
        [requestId]
      )
    );
    throw error;
  }
  await recordAccountEvent(row.user_id, contactUserId, 'recovery', {
    action: 'reset_link_issued',
  });
  return { link: frontendUrl(`/reset-password?token=${token}`) };
}
