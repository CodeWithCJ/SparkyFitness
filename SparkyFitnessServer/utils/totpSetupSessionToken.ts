import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { log } from '../config/logging.js';
import userRepository from '../models/userRepository.js';
import { spendRecoveryCodeAfterSignIn } from './recoveryCodeSignIn.js';

/**
 * The first verified authenticator code turns two-step sign-in on, and Better
 * Auth then replaces the session: the new one goes into a cookie and the old
 * one is deleted, but the answer's `token` still names the old one. A client
 * that signs in with a Bearer token (the mobile app) reads that `token`, so
 * the new one has to be put there, or the next request is signed out.
 *
 * Returns the answer with the new token, or null when nothing needs changing
 * (no new session, not an object, no token in it, or already the new one).
 */
export function withNewSessionToken(
  returned: unknown,
  newToken: string | null | undefined
): Record<string, unknown> | null {
  if (!newToken) return null;
  if (typeof returned !== 'object' || returned === null) return null;
  if (returned instanceof Error) return null;
  const body = returned as Record<string, unknown>;
  if (typeof body.token !== 'string' || body.token === newToken) return null;
  return { ...body, token: newToken };
}

/**
 * After a correct authenticator code, makes sure the global two-factor flag is
 * on (see `markTwoFactorEnabled`). Never throws; nothing happens for an error
 * answer or when no session was made.
 */
export async function confirmTwoFactorFlag(
  userId: string | undefined,
  returned: unknown
): Promise<void> {
  if (!userId || returned instanceof Error) return;
  try {
    await userRepository.markTwoFactorEnabled(userId);
  } catch (error) {
    log('error', `Could not confirm the two-factor flag for ${userId}:`, error);
  }
}

/**
 * `hooks.after` in the Better Auth options: spends a recovery code that passed
 * the two-factor step, and see `withNewSessionToken`.
 */
export const putNewSessionTokenInTotpAnswer = createAuthMiddleware(
  async (ctx) => {
    if (ctx.path === '/two-factor/verify-backup-code') {
      await spendRecoveryCodeAfterSignIn(
        ctx.path,
        ctx.context.newSession?.user.id ??
          (await getSessionFromCtx(ctx))?.user.id,
        ctx.body?.code,
        ctx.context.returned
      );
      return;
    }
    if (ctx.path !== '/two-factor/verify-totp') return;
    await confirmTwoFactorFlag(
      ctx.context.newSession?.user.id,
      ctx.context.returned
    );
    const body = withNewSessionToken(
      ctx.context.returned,
      ctx.context.newSession?.session.token
    );
    if (body) return ctx.json(body);
  }
);
