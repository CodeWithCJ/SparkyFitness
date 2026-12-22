import { createAuthMiddleware } from 'better-auth/api';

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

/** `hooks.after` in the Better Auth options: see `withNewSessionToken`. */
export const putNewSessionTokenInTotpAnswer = createAuthMiddleware(
  async (ctx) => {
    if (ctx.path !== '/two-factor/verify-totp') return;
    const body = withNewSessionToken(
      ctx.context.returned,
      ctx.context.newSession?.session.token
    );
    if (body) return ctx.json(body);
  }
);
