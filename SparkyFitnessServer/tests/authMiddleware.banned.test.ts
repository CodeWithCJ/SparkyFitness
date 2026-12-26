import { vi, beforeEach, describe, expect, it } from 'vitest';

const { mockGetSession, mockGetApiKeyAccess } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockGetApiKeyAccess: vi.fn(),
}));

vi.mock('../auth.js', () => ({
  auth: {
    api: { getSession: mockGetSession },
    options: {
      advanced: { cookiePrefix: 'sparky', useSecureCookies: false },
      secret: 'test-secret',
    },
  },
}));

vi.mock('../models/apiKeyRepository.js', () => ({
  getApiKeyAccess: mockGetApiKeyAccess,
  default: { getApiKeyAccess: mockGetApiKeyAccess },
}));

vi.mock('../models/userRepository.js', () => ({
  default: {
    ensureUserInitialization: vi.fn().mockResolvedValue(undefined),
    updateUserLastLogin: vi.fn().mockResolvedValue(undefined),
    findAuthIdentityById: vi.fn(),
  },
}));

vi.mock('../utils/permissionUtils.js', () => ({
  canAccessUserData: vi.fn().mockResolvedValue(false),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

// "Enforce MFA" reads its switch from the database; keep it off here.
vi.mock('../models/globalSettingsRepository.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../models/globalSettingsRepository.js')
  >()),
  isMfaMandatory: vi.fn().mockResolvedValue(false),
}));

vi.mock('better-call', () => ({
  serializeSignedCookie: vi.fn().mockResolvedValue('cookie-value'),
}));

import { authenticate } from '../middleware/authMiddleware.js';
import userRepository from '../models/userRepository.js';
import { clearApiKeySessionCache } from '../utils/apiKeySessionCache.js';

const API_KEY = 'k'.repeat(64);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeReq(authHeader: string | null): any {
  return {
    headers: authHeader
      ? { authorization: authHeader }
      : { cookie: 'sparky.session_token=session-token' },
    cookies: {},
    method: 'GET',
    originalUrl: '/api/v2/journal',
    path: '/api/v2/journal',
    protocol: 'https',
    get: (name: string) => (name === 'host' ? 'sparky.example' : undefined),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeRes(): any {
  const res: Record<string, unknown> = {
    statusCode: null,
    headers: {},
    body: null,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  res.set = (key: string, value: any) => {
    (res.headers as Record<string, unknown>)[key] = value;
    return res;
  };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  res.json = (body: any) => {
    res.body = body;
    return res;
  };
  return res;
}

async function run(authHeader: string | null) {
  const req = makeReq(authHeader);
  const res = makeRes();
  const next = vi.fn();
  await authenticate(req, res, next);
  return { req, res, next };
}

describe('authenticate middleware: deactivated accounts', () => {
  beforeEach(() => {
    clearApiKeySessionCache();
    mockGetSession.mockReset();
    mockGetApiKeyAccess
      .mockReset()
      .mockResolvedValue({ permissions: null, expires_at: null });
    vi.mocked(userRepository.findAuthIdentityById).mockReset();
  });

  it('refuses a banned session cookie with 403', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'u1', name: 'U', banned: true },
    });

    const { res, next } = await run(null);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Account is deactivated.' });
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses a session whose ban has not expired', async () => {
    mockGetSession.mockResolvedValue({
      user: {
        id: 'u1',
        name: 'U',
        banned: true,
        banExpires: new Date(Date.now() + 60_000).toISOString(),
      },
    });

    const { res, next } = await run(null);

    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('accepts a user whose ban has expired', async () => {
    mockGetSession.mockResolvedValue({
      user: {
        id: 'u1',
        name: 'U',
        banned: true,
        banExpires: new Date(Date.now() - 60_000).toISOString(),
      },
    });

    const { res, next } = await run(null);

    expect(res.statusCode).toBeNull();
    expect(next).toHaveBeenCalledOnce();
  });

  it('re-checks the ban flag on a cached API-key session', async () => {
    const cachedSession = {
      user: { id: 'u1', name: 'U', banned: false },
      session: { id: 's1' },
    };
    mockGetSession.mockResolvedValue(cachedSession);

    const first = await run(`Bearer ${API_KEY}`);
    expect(first.next).toHaveBeenCalledOnce();

    cachedSession.user.banned = true;
    const second = await run(`Bearer ${API_KEY}`);
    expect(second.res.statusCode).toBe(403);
    expect(second.next).not.toHaveBeenCalled();
    expect(mockGetSession).toHaveBeenCalledOnce();
  });

  it('refuses a banned API key on its first request', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'u1', name: 'U', banned: true },
      session: { id: 's1' },
    });

    const { res, next } = await run(`Bearer ${API_KEY}`);

    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses an impersonation session whose impersonator is deactivated', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'target', name: 'Target', banned: false },
      session: { id: 's1', impersonatedBy: 'admin-1' },
    });
    vi.mocked(userRepository.findAuthIdentityById).mockResolvedValue(null);

    const { res, next } = await run(null);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Account is deactivated.' });
    expect(next).not.toHaveBeenCalled();
  });

  it('fails closed when the impersonator lookup errors', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'target', name: 'Target', banned: false },
      session: { id: 's1', impersonatedBy: 'admin-1' },
    });
    vi.mocked(userRepository.findAuthIdentityById).mockRejectedValue(
      new Error('db down')
    );

    const { res, next } = await run(null);

    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });
});
