import crypto from 'node:crypto';
import type { AccountInvite } from '@workspace/shared';
import { ACCOUNT_INVITE_DAYS } from '@workspace/shared';
import { auth } from '../auth.js';
import { log } from '../config/logging.js';
import {
  findIdentityByEmail,
  withSystemClient,
  withSystemTransaction,
} from '../models/accountRepository.js';
import globalSettingsRepository from '../models/globalSettingsRepository.js';
import { httpError } from '../utils/accountSecurity.js';
import { createAuthUser } from '../utils/createAuthUser.js';
import { isSmtpConfigured, sendAccountInviteEmail } from './emailService.js';
import { resolveEmailLanguage } from './emailTranslations.js';

export const hashToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');

export function frontendUrl(path: string): string {
  const base =
    process.env.SPARKY_FITNESS_FRONTEND_URL || 'http://localhost:8080';
  const withScheme = base.startsWith('http') ? base : `https://${base}`;
  return `${withScheme.replace(/\/$/, '')}${path}`;
}

export async function requireEmailPasswordLogin(): Promise<void> {
  const settings = await globalSettingsRepository.getGlobalSettings();
  if (!settings.enable_email_password_login) {
    throw httpError(400, 'Email and password sign-in is turned off.');
  }
}

/** The bootstrap admin address may only be registered by its owner. */
export function refuseAdminEmail(email: string): void {
  const adminEmail = process.env.SPARKY_FITNESS_ADMIN_EMAIL;
  if (adminEmail && adminEmail.trim().toLowerCase() === email.toLowerCase()) {
    throw httpError(400, 'This email address is not available.');
  }
}

interface InviteRow {
  id: string;
  email: string;
  email_sent: boolean;
  created_at: Date;
  expires_at: Date;
}

const toInvite = (row: InviteRow): AccountInvite => ({
  id: row.id,
  email: row.email,
  email_sent: row.email_sent,
  created_at: row.created_at.toISOString(),
  expires_at: row.expires_at.toISOString(),
});

const OPEN =
  'accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()';
const COLUMNS = 'id, email, email_sent, created_at, expires_at';

export async function createInvite(adminUserId: string, email: string) {
  await requireEmailPasswordLogin();
  refuseAdminEmail(email);
  if (await findIdentityByEmail(email)) {
    throw httpError(409, 'An account with this email already exists.');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const link = frontendUrl(`/invite/${token}`);
  let row = await withSystemTransaction(async (client) => {
    await client.query(
      `UPDATE account_invites SET revoked_at = now() WHERE email = $1 AND ${OPEN}`,
      [email]
    );
    const { rows } = await client.query<InviteRow>(
      `INSERT INTO account_invites (email, token_hash, created_by, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(days => $4))
       RETURNING ${COLUMNS}`,
      [email, hashToken(token), adminUserId, ACCOUNT_INVITE_DAYS]
    );
    return rows[0]!;
  });

  if (isSmtpConfigured()) {
    const markSent = (sent: boolean) =>
      withSystemClient(async (client) => {
        const { rows } = await client.query<InviteRow>(
          `UPDATE account_invites SET email_sent = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
          [row.id, sent]
        );
        return rows[0]!;
      });
    // Marked before sending, so a link opened at once already counts as emailed.
    row = await markSent(true);
    try {
      await sendAccountInviteEmail(
        email,
        link,
        await resolveEmailLanguage({ userId: adminUserId })
      );
    } catch (error: unknown) {
      log('error', `Could not email the invite to ${email}:`, error);
      row = await markSent(false);
    }
  }
  // The admin never sees an emailed link: opening it would verify the address.
  return { invite: toInvite(row), link: row.email_sent ? null : link };
}

export async function listOpenInvites(): Promise<AccountInvite[]> {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<InviteRow>(
      `SELECT ${COLUMNS} FROM account_invites WHERE ${OPEN} ORDER BY created_at DESC`
    );
    return rows.map(toInvite);
  });
}

export async function revokeInvite(inviteId: string): Promise<void> {
  await withSystemClient(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE account_invites SET revoked_at = now() WHERE id = $1 AND ${OPEN}`,
      [inviteId]
    );
    if (!rowCount) throw httpError(404, 'Invite not found.');
  });
}

const INVALID_INVITE = 'This invite is no longer valid.';

export async function findOpenInvite(token: string) {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<{ email: string }>(
      `SELECT email FROM account_invites WHERE token_hash = $1 AND ${OPEN}`,
      [hashToken(token)]
    );
    if (!rows[0]) throw httpError(404, INVALID_INVITE);
    return { email: rows[0].email };
  });
}

export async function acceptInvite(
  token: string,
  name: string,
  password: string
): Promise<{ email: string; verificationRequired: boolean }> {
  await requireEmailPasswordLogin();
  // Claimed first, so the same link cannot create two accounts.
  const invite = await withSystemClient(async (client) => {
    const { rows } = await client.query<InviteRow>(
      `UPDATE account_invites SET accepted_at = now()
        WHERE token_hash = $1 AND ${OPEN}
        RETURNING ${COLUMNS}`,
      [hashToken(token)]
    );
    return rows[0];
  });
  if (!invite) throw httpError(404, INVALID_INVITE);
  try {
    refuseAdminEmail(invite.email);
    await createAuthUser({
      email: invite.email,
      name,
      password,
      data: { emailVerified: invite.email_sent },
    });
  } catch (error) {
    await withSystemClient((client) =>
      client.query(
        'UPDATE account_invites SET accepted_at = NULL WHERE id = $1',
        [invite.id]
      )
    );
    throw error;
  }
  const verificationRequired = !invite.email_sent && isSmtpConfigured();
  if (verificationRequired) {
    try {
      await auth.api.sendVerificationEmail({ body: { email: invite.email } });
    } catch (error: unknown) {
      log('error', 'Could not send the verification email:', error);
    }
  }
  return { email: invite.email, verificationRequired };
}
