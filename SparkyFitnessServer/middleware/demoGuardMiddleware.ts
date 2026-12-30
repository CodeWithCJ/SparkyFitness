import type { Request, Response, NextFunction } from 'express';
import { log } from '../config/logging.js';
import { getSystemClient } from '../db/poolManager.js';

/**
 * Marker written into `profiles.bio` when the demo sandbox is seeded. It is the
 * only thing that authorizes the destructive seed/reset/purge paths, so every
 * check against it must fail closed: a normally-created profile is inserted
 * with a NULL bio, and "no marker" must never be read as "safe to wipe".
 */
export const DEMO_ACCOUNT_MARKER = 'SparkyFitness Demo Account';

export function isDemoMode(): boolean {
  return process.env.SPARKY_FITNESS_DEMO_MODE === 'true';
}

const DEMO_RESTRICTED_AUTH_PREFIXES = [
  '/api/auth/two-factor',
  '/api/auth/passkey',
  '/api/auth/change-password',
  '/api/auth/set-password',
  '/api/auth/change-email',
  '/api/auth/update-user',
  '/api/auth/delete-user',
  '/api/auth/oauth2',
  '/api/auth/admin',
];

export function isDemoRestrictedAuthPath(path: string): boolean {
  return DEMO_RESTRICTED_AUTH_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(prefix + '/')
  );
}

export function getDemoEmail(): string {
  return (
    process.env.SPARKY_FITNESS_DEMO_EMAIL?.toLowerCase().trim() ||
    'demo@sparkyfitness.com'
  );
}

export function isDemoEmail(email?: string | null): boolean {
  if (!isDemoMode() || !email) return false;
  return email.toLowerCase().trim() === getDemoEmail();
}

/**
 * True when a Better Auth password-reset token belongs to the demo account.
 *
 * The other recovery endpoints name the account in the request body, but
 * `/api/auth/reset-password` carries only `{ newPassword, token }` -- Better
 * Auth identifies the account by the token alone. An address-based check
 * therefore sees nothing there and lets the reset through, so resolve the token
 * to its owner instead. Better Auth records it as a `verification` row keyed
 * `reset-password:<token>` whose value is the user id.
 *
 * Fails closed: a lookup that cannot be completed must not be read as "not the
 * demo account". In demo mode that only costs a reset the sandbox can retry.
 */
export async function isDemoPasswordResetToken(
  token: unknown
): Promise<boolean> {
  if (!isDemoMode()) return false;
  if (typeof token !== 'string' || token.trim() === '') return false;

  // Acquired inside the try so a pool that cannot hand out a connection is
  // caught here rather than rejecting out of the guard.
  let client: Awaited<ReturnType<typeof getSystemClient>> | null = null;
  try {
    client = await getSystemClient();
    const result = await client.query(
      // Deliberately not filtered on `expires_at`. A token that resolves to the
      // demo account is blocked whether or not it has lapsed -- Better Auth
      // judges expiry in JS against a `timestamp without time zone` column, and
      // an SQL `now()` comparison resolves in the database session's timezone
      // rather than the one the row was written in. Where those differ the two
      // verdicts diverge, and the direction that lets a live token read as
      // expired here would hand the reset straight to Better Auth.
      `SELECT u.email
         FROM verification v
         JOIN "user" u ON u.id::text = v.value
        WHERE v.identifier = $1
        LIMIT 1`,
      // Keyed on the raw token, not a trimmed copy: Better Auth looks up
      // `reset-password:${token}` verbatim, so the guard has to hit the same row.
      [`reset-password:${token}`]
    );
    return isDemoEmail(result.rows[0]?.email);
  } catch (error) {
    log(
      'error',
      '[DEMO GUARD] Could not resolve a password reset token; blocking to fail closed:',
      error
    );
    return true;
  } finally {
    client?.release();
  }
}

/**
 * Email of the *authenticated* identity, deliberately not the on-behalf-of
 * context, so switching user context can never shed the demo restrictions.
 * `authMiddleware` sets `req.user` from the Better Auth session.
 */
function getRequestUserEmail(req: Request): string | null {
  const email = req.user?.email;
  return typeof email === 'string' ? email : null;
}

/** True when this request is authenticated as the demo sandbox account. */
export function isDemoRequest(req: Request): boolean {
  return isDemoMode() && isDemoEmail(getRequestUserEmail(req));
}

function denyDemo(
  req: Request,
  res: Response,
  error: string,
  code: string
): void {
  log(
    'warn',
    `[DEMO GUARD] Blocked ${req.method} ${req.originalUrl} for demo user`
  );
  res.status(403).json({ error, code });
}

const RESTRICTED_MESSAGE =
  'This action is disabled on the demo account to keep the instance available for everyone.';

/**
 * Paths a demo visitor must never reach on any method. These spend the
 * operator's money (LLM calls), reach third-party accounts, or expose
 * privileged surfaces.
 */
const DEMO_BLOCKED_PREFIXES = [
  '/api/chat', // AI chat — bills the operator's LLM provider
  '/api/ai', // AI unit conversion — same
  '/api/v2/coaches', // AI coaches — check-ins, custom judges, LLM composition
  '/mcp', // MCP tool surface, including AI-backed tools
  '/api/mcp',
  '/api/admin', // privileged surface (defense in depth behind the role check)
  '/api/integrations', // Garmin/Fitbit/Oura/Strava/Polar/Hevy/Google OAuth binding
  '/api/withings',
  '/api/v2/live-shares', // a public page with a position a visitor chose
];

/**
 * Namespaces where reads are fine but writes are not. `/api/identity` is the
 * whole account-management cluster: credentials, MFA, passkeys, API keys,
 * family sharing, and the profile row that carries the demo marker.
 *
 * `/api/external-providers` is here rather than in the deny list because the
 * providers a visitor needs in order to *use* the demo -- the free food and
 * exercise databases that need no key -- are read through it. Creating or
 * editing one is what accepts an operator-supplied base URL, and that is a
 * write. The list endpoints already strip `app_key` from everyone and
 * `app_id` from non-owners, so a read exposes no credential.
 *
 * `/api/v2/challenges` is read-only because seeded challenges have deterministic
 * IDs that reset deletes and reinserts. Host handoff, invitations to outside
 * accounts, or rule changes on those fixtures would either block reset or lose
 * other users' memberships and scores when reset runs.
 */
const DEMO_READONLY_PREFIXES = [
  '/api/identity',
  '/api/external-providers',
  '/api/v2/challenges',
];

/**
 * Endpoints that ingest a file, image, or bulk document *without* multipart —
 * base64 in a JSON body, or a pasted CSV/JSON payload — so the content-type
 * check below never sees them. Matched as patterns because several sit behind a
 * dynamic `:id` segment. Express does not use strict routing, so a trailing
 * slash reaches the same route: each pattern ends in an optional slash, or
 * `/scan/` would walk straight past a `$`-anchored match.
 */
const DEMO_BLOCKED_PATH_PATTERNS = [
  // import-from-csv, import-history-csv, import-fit, import-json
  /\/import(-|\/|$)/i,
  /\/scan-label\/?$/i, // base64 label image -> LLM
  /\/supplement-label\/scan\/?$/i, // base64 supplement label image -> LLM
  /\/lab-reports\/scan(-jobs)?\/?$/i, // base64 lab report PDF or photo -> LLM
  /\/immunizations\/scan\/?$/i, // base64 vaccine record PDF or photo -> LLM
  /\/body-composition\/scan\/?$/i, // base64 result sheet PDF or photo -> LLM
  /\/estimate-food-photo\/?$/i, // base64 meal photo -> LLM
  /\/openfoodfacts\//i, // publishes product data and photos to a public database
];

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function matchesPrefix(path: string, prefixes: string[]): boolean {
  const normalizedPath = path.toLowerCase();
  return prefixes.some(
    (prefix) =>
      normalizedPath === prefix || normalizedPath.startsWith(prefix + '/')
  );
}

function isMultipart(req: Request): boolean {
  const contentType = req.headers['content-type'] || '';
  return contentType.toLowerCase().includes('multipart/form-data');
}

/**
 * Single global deny-list for the demo account, mounted once ahead of the route
 * table rather than sprinkled per route — an allowlist that has to be
 * remembered on every new route family is the thing that eventually leaks.
 *
 * Blocks, for the demo account only:
 *  - every prefix in DEMO_BLOCKED_PREFIXES, on any method
 *  - mutations under DEMO_READONLY_PREFIXES
 *  - every multipart upload, on any route, so no visitor can fill the disk
 */
export function demoRestrictionGuard(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isDemoRequest(req)) {
    return next();
  }

  // Express rewrites req.path relative to the mount point, so inside
  // app.use('/mcp', ...) a request for /mcp/tools arrives as '/tools'. Prefixes
  // are absolute, so rebuild the full path or the mounted copy matches nothing.
  const fullPath = (req.baseUrl || '') + req.path;

  if (matchesPrefix(fullPath, DEMO_BLOCKED_PREFIXES)) {
    return denyDemo(req, res, RESTRICTED_MESSAGE, 'DEMO_ACTION_RESTRICTED');
  }

  if (DEMO_BLOCKED_PATH_PATTERNS.some((pattern) => pattern.test(fullPath))) {
    return denyDemo(
      req,
      res,
      'Imports and photo analysis are disabled on the demo account.',
      'DEMO_UPLOAD_RESTRICTED'
    );
  }

  if (
    MUTATING_METHODS.has(req.method) &&
    matchesPrefix(fullPath, DEMO_READONLY_PREFIXES)
  ) {
    return denyDemo(req, res, RESTRICTED_MESSAGE, 'DEMO_ACTION_RESTRICTED');
  }

  if (isMultipart(req)) {
    return denyDemo(
      req,
      res,
      'File uploads are disabled on the demo account to prevent storage abuse.',
      'DEMO_UPLOAD_RESTRICTED'
    );
  }

  next();
}

/**
 * Per-route guard for sensitive mutations. Redundant with
 * `demoRestrictionGuard` on the routes that already carry it, and kept as
 * defense in depth so a future re-mount of a route family cannot silently
 * unguard it.
 */
export function demoGuard(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isDemoRequest(req)) {
    return next();
  }
  denyDemo(req, res, RESTRICTED_MESSAGE, 'DEMO_ACTION_RESTRICTED');
}

/**
 * Per-route guard that blocks multipart uploads for demo users. Also redundant
 * with `demoRestrictionGuard`, kept for the same reason.
 */
export function demoUploadGuard(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isDemoRequest(req) || !isMultipart(req)) {
    return next();
  }
  denyDemo(
    req,
    res,
    'File uploads are disabled on the demo account to prevent storage abuse.',
    'DEMO_UPLOAD_RESTRICTED'
  );
}

/**
 * Per-route guard for the sample-data tools, which rewrite a whole account's
 * diary and health records. They exist for test and demo servers, so a server
 * that is not in demo mode refuses them rather than leaving a button that
 * wipes a real person's data. The web app reads the same flag from
 * `/api/auth/settings` and hides the buttons when it is off.
 */
export function sampleDataGuard(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isDemoMode()) {
    res.status(403).json({
      error:
        'Sample data tools are available only while the server runs in demo mode.',
      code: 'SAMPLE_DATA_DISABLED',
    });
    return;
  }
  next();
}
