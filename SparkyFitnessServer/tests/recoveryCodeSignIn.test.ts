import { beforeEach, describe, expect, it, vi } from 'vitest';
import { betterAuth, type AuthContext } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { twoFactor } from 'better-auth/plugins';
import {
  acceptRecoveryCodeAtSignIn,
  setTwoFactorBackupCodes,
} from '../utils/recoveryCodeSignIn.js';
import { putNewSessionTokenInTotpAnswer } from '../utils/totpSetupSessionToken.js';

const unused = vi.hoisted(() => new Set<string>());

vi.mock('../models/recoveryCodeRepository.js', () => ({
  spendRecoveryCode: async (_userId: string, code: string) =>
    unused.delete(code) ? 'row-id' : undefined,
}));
vi.mock('../services/accountEventService.js', () => ({
  recordAccountEvent: vi.fn(),
}));
vi.mock('../models/userRepository.js', () => ({ default: {} }));

const ORIGIN = 'http://localhost:3000';
const EMAIL = 'person@example.com';
const PASSWORD = 'correct-horse-battery';

function makeAuth() {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    twoFactor: [],
  };
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret',
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    hooks: {
      before: acceptRecoveryCodeAtSignIn,
      after: putNewSessionTokenInTotpAnswer,
    },
    plugins: [
      twoFactor({
        backupCodeOptions: { customBackupCodesGenerate: () => [] },
      }),
    ],
  });
  return { auth, db };
}

type Auth = ReturnType<typeof makeAuth>['auth'];

async function post(auth: Auth, path: string, body: object, cookie?: string) {
  const response = await auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    })
  );
  const cookies = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  return { status: response.status, cookies, data: await response.json() };
}

/** An account with two-step sign-in on, stopped at the second step. */
async function challenge(auth: Auth) {
  const signIn = await post(auth, '/sign-in/email', {
    email: EMAIL,
    password: PASSWORD,
  });
  expect(signIn.data.twoFactorRedirect).toBe(true);
  return signIn.cookies;
}

async function enrolled() {
  const { auth, db } = makeAuth();
  const signUp = await post(auth, '/sign-up/email', {
    email: EMAIL,
    password: PASSWORD,
    name: 'Person',
  });
  const enable = await post(
    auth,
    '/two-factor/enable',
    { password: PASSWORD },
    signUp.cookies
  );
  expect(enable.status).toBe(200);
  db.user[0].twoFactorEnabled = true;
  db.twoFactor[0].verified = true;
  return { auth, db, enable };
}

const verify = (auth: Auth, code: string, cookie: string) =>
  post(auth, '/two-factor/verify-backup-code', { code }, cookie);

describe('recovery codes at the two-factor step', () => {
  beforeEach(() => {
    unused.clear();
    unused.add('AAAA-BBBB-CCCC');
  });

  it('makes no codes of its own when two-factor is turned on', async () => {
    const { enable } = await enrolled();
    expect(enable.data.backupCodes).toEqual([]);
  });

  it('signs in with a recovery code once', async () => {
    const { auth } = await enrolled();
    const first = await verify(auth, 'AAAA-BBBB-CCCC', await challenge(auth));
    expect(first.status).toBe(200);
    expect(first.cookies).toContain('session_token');
    expect(unused.size).toBe(0);

    const again = await verify(auth, 'AAAA-BBBB-CCCC', await challenge(auth));
    expect(again.status).toBe(401);
  });

  it('opens one session when the same code is sent twice at once', async () => {
    const { auth } = await enrolled();
    const cookies = [await challenge(auth), await challenge(auth)];
    const results = await Promise.all(
      cookies.map((cookie) => verify(auth, 'AAAA-BBBB-CCCC', cookie))
    );
    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
  });

  it('refuses a code that is not one of theirs', async () => {
    const { auth } = await enrolled();
    const result = await verify(auth, 'ZZZZ-ZZZZ-ZZZZ', await challenge(auth));
    expect(result.status).toBe(401);
    expect(unused.size).toBe(1);
  });

  it('keeps a code made before until the codes are replaced', async () => {
    const { auth, db } = await enrolled();
    // The test's options narrow the context type past the plain one.
    const context = (await auth.$context) as unknown as AuthContext;
    const userId = db.user[0].id as string;
    await setTwoFactorBackupCodes(context, userId, ['old-code']);
    const old = await verify(auth, 'old-code', await challenge(auth));
    expect(old.status).toBe(200);

    await setTwoFactorBackupCodes(context, userId, ['older-code']);
    await setTwoFactorBackupCodes(context, userId, []);
    const gone = await verify(auth, 'older-code', await challenge(auth));
    expect(gone.status).toBe(401);
  });
});
