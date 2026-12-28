import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import { OAuthStateError } from '../utils/oauthState.js';
import googleHealthRoutes from '../routes/googleHealthRoutes.js';

// Toggle used by the mocked permission middleware so a test can assert the 403
// path (delegate lacking diary access to the switched-into user) without
// re-registering the route. The real middleware logic is covered by
// checkPermissionMiddleware.test.ts.
const { permissionState, actorState } = vi.hoisted(() => ({
  permissionState: { allow: true },
  // Simulates a switched/delegated context: req.userId is the account being
  // acted on, req.originalUserId the real signed-in caller. requireSelfActor
  // (used by /callback) compares the two directly, independent of
  // checkPermissionMiddleware/permissionState.
  actorState: { switched: false },
}));

vi.mock('../integrations/googlehealth/googleHealthService.js', () => ({
  default: {
    getAuthorizationUrl: vi.fn(),
    exchangeCodeForTokens: vi.fn(),
  },
}));

vi.mock('../services/googleHealthService.js', () => ({
  default: {
    syncGoogleHealthData: vi.fn(),
    disconnectGoogleHealth: vi.fn(),
    getStatus: vi.fn(),
  },
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    authenticate: (req: any, _res: any, next: any) => {
      req.userId = 'test-user-id';
      req.originalUserId = actorState.switched ? 'delegate-id' : 'test-user-id';
      next();
    },
  },
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: vi.fn(
    () => (_req: any, res: any, next: any) =>
      permissionState.allow
        ? next()
        : res.status(403).json({ error: 'Forbidden' })
  ),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/globalSettingsRepository.js', () => ({
  // The mock-data options are off unless an admin turned them on; these route
  // tests exercise the normal path, so the options never reach the service.
  isMockDataEnabled: vi.fn().mockResolvedValue(false),
}));

import googleHealthIntegrationService from '../integrations/googlehealth/googleHealthService.js';
import googleHealthService from '../services/googleHealthService.js';

vi.mock('../services/providerSyncClaim.js', async (importActual) => ({
  ...(await importActual<typeof import('../services/providerSyncClaim.js')>()),
  startProviderSync: vi.fn(async (_target, sync) => ({ running: sync() })),
}));
import {
  startProviderSync,
  SYNC_ALREADY_RUNNING_RESPONSE,
} from '../services/providerSyncClaim.js';

const app = express();
app.use(express.json());
app.use('/api/integrations/googlehealth', googleHealthRoutes);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
app.use((err: any, _req: any, res: any, _next: any) => {
  res.status(err.status || 500).json({ error: err.message });
});

beforeEach(() => {
  vi.clearAllMocks();
  permissionState.allow = true;
  actorState.switched = false;
});

describe('permission gating (switched-context delegate without diary access)', () => {
  it('returns 403 from /disconnect and does not touch tokens', async () => {
    permissionState.allow = false;
    const res = await request(app).post(
      '/api/integrations/googlehealth/disconnect'
    );
    expect(res.statusCode).toBe(403);
    expect(googleHealthService.disconnectGoogleHealth).not.toHaveBeenCalled();
  });

  it('returns 403 from /authorize in a switched/delegated context and does not build an authUrl', async () => {
    actorState.switched = true;
    const res = await request(app).get(
      '/api/integrations/googlehealth/authorize'
    );
    expect(res.statusCode).toBe(403);
    expect(
      googleHealthIntegrationService.getAuthorizationUrl
    ).not.toHaveBeenCalled();
  });

  it('returns 403 from /callback in a switched/delegated context and does not exchange tokens', async () => {
    // /callback is self-only (requireSelfActor), not gated by
    // checkPermissionMiddleware/permissionState: account linking must never
    // run as someone other than the real signed-in owner.
    actorState.switched = true;
    const res = await request(app)
      .post('/api/integrations/googlehealth/callback')
      .send({ code: 'auth-code-abc' });
    expect(res.statusCode).toBe(403);
    expect(
      googleHealthIntegrationService.exchangeCodeForTokens
    ).not.toHaveBeenCalled();
  });

  it('returns 403 from /sync and does not start a sync', async () => {
    permissionState.allow = false;
    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({});
    expect(res.statusCode).toBe(403);
    expect(googleHealthService.syncGoogleHealthData).not.toHaveBeenCalled();
  });
});

describe('GET /api/integrations/googlehealth/authorize', () => {
  it('returns an authUrl on success', async () => {
    // @ts-expect-error TS(2339)
    googleHealthIntegrationService.getAuthorizationUrl.mockResolvedValue(
      'https://accounts.google.com/o/oauth2?...'
    );

    const res = await request(app).get(
      '/api/integrations/googlehealth/authorize'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toHaveProperty('authUrl');
    expect(
      googleHealthIntegrationService.getAuthorizationUrl
    ).toHaveBeenCalledWith(
      'test-user-id',
      expect.stringContaining('/googlehealth/callback')
    );
  });

  it('returns 500 when service throws', async () => {
    // @ts-expect-error TS(2339)
    googleHealthIntegrationService.getAuthorizationUrl.mockRejectedValue(
      new Error('DB error')
    );

    const res = await request(app).get(
      '/api/integrations/googlehealth/authorize'
    );

    expect(res.statusCode).toBe(500);
  });
});

describe('POST /api/integrations/googlehealth/callback', () => {
  it('returns 200 on successful token exchange', async () => {
    // @ts-expect-error TS(2339)
    googleHealthIntegrationService.exchangeCodeForTokens.mockResolvedValue({
      success: true,
    });

    const res = await request(app)
      .post('/api/integrations/googlehealth/callback')
      .send({ code: 'auth-code-abc', state: 'state-abc' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toHaveProperty(
      'message',
      'Google Health account linked successfully.'
    );
    expect(
      googleHealthIntegrationService.exchangeCodeForTokens
    ).toHaveBeenCalledWith(
      'state-abc',
      'auth-code-abc',
      expect.stringContaining('/googlehealth/callback'),
      'test-user-id'
    );
  });

  it('answers one 400 when the state is refused', async () => {
    vi.mocked(
      googleHealthIntegrationService.exchangeCodeForTokens
    ).mockRejectedValueOnce(new OAuthStateError('expired', 'old'));
    const res = await request(app)
      .post('/api/integrations/googlehealth/callback')
      .send({ code: 'auth-code-abc', state: 'old' });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: 'Invalid or expired authorization state.',
    });
  });

  it('returns 500 when token exchange fails', async () => {
    // @ts-expect-error TS(2339)
    googleHealthIntegrationService.exchangeCodeForTokens.mockResolvedValue({
      success: false,
    });

    const res = await request(app)
      .post('/api/integrations/googlehealth/callback')
      .send({ code: 'bad-code' });

    expect(res.statusCode).toBe(500);
    expect(res.body).toHaveProperty(
      'message',
      'Failed to connect Google Health account.'
    );
  });

  it('returns 400 when code is missing', async () => {
    const res = await request(app)
      .post('/api/integrations/googlehealth/callback')
      .send({});

    expect(res.statusCode).toBe(400);
    expect(res.body).toHaveProperty('error', 'Invalid request body');
    expect(
      googleHealthIntegrationService.exchangeCodeForTokens
    ).not.toHaveBeenCalled();
  });

  it('returns 400 when code is not a string', async () => {
    const res = await request(app)
      .post('/api/integrations/googlehealth/callback')
      .send({ code: 123 });

    expect(res.statusCode).toBe(400);
    expect(res.body).toHaveProperty('error', 'Invalid request body');
  });

  it('returns 500 when service throws', async () => {
    // @ts-expect-error TS(2339)
    googleHealthIntegrationService.exchangeCodeForTokens.mockRejectedValue(
      new Error('OAuth error')
    );

    const res = await request(app)
      .post('/api/integrations/googlehealth/callback')
      .send({ code: 'auth-code-abc' });

    expect(res.statusCode).toBe(500);
  });
});

describe('POST /api/integrations/googlehealth/sync date range', () => {
  it('refuses a range over 365 days before claiming the account', async () => {
    vi.mocked(startProviderSync).mockClear();
    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({ startDate: '2020-01-01', endDate: '2024-01-01' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/cannot exceed 365 days/);
    expect(startProviderSync).not.toHaveBeenCalled();
  });
});

describe('POST /api/integrations/googlehealth/sync', () => {
  it('answers 409 without syncing while another sync holds the account', async () => {
    vi.mocked(startProviderSync).mockResolvedValueOnce(null);

    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({});

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual(SYNC_ALREADY_RUNNING_RESPONSE);
    expect(googleHealthService.syncGoogleHealthData).not.toHaveBeenCalled();
  });

  it('replies 202 while the claimed sync is still running', async () => {
    // @ts-expect-error TS(2339)
    googleHealthService.syncGoogleHealthData.mockReturnValue(
      new Promise(() => {})
    );

    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({});

    expect(res.statusCode).toBe(202);
    expect(startProviderSync).toHaveBeenCalledWith(
      { userId: 'test-user-id', providerType: 'googlehealth' },
      expect.any(Function)
    );
  });

  it('returns 202 on successful sync without dates', async () => {
    // @ts-expect-error TS(2339)
    googleHealthService.syncGoogleHealthData.mockResolvedValue(undefined);

    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({});

    expect(res.statusCode).toBe(202);
    expect(res.body).toHaveProperty('message', 'Google Health sync started.');
    expect(googleHealthService.syncGoogleHealthData).toHaveBeenCalledWith(
      'test-user-id',
      'manual',
      undefined,
      undefined,
      undefined,
      false
    );
  });

  it('passes startDate and endDate to the service when provided', async () => {
    // @ts-expect-error TS(2339)
    googleHealthService.syncGoogleHealthData.mockResolvedValue(undefined);

    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({ startDate: '2026-06-01', endDate: '2026-06-07' });

    expect(res.statusCode).toBe(202);
    expect(googleHealthService.syncGoogleHealthData).toHaveBeenCalledWith(
      'test-user-id',
      'manual',
      '2026-06-01',
      '2026-06-07',
      undefined,
      false
    );
  });

  it('returns 400 when startDate format is invalid', async () => {
    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({ startDate: 'not-a-date' });

    expect(res.statusCode).toBe(400);
    expect(res.body).toHaveProperty('error', 'Invalid request body');
    expect(googleHealthService.syncGoogleHealthData).not.toHaveBeenCalled();
  });

  it('returns 202 even when service throws (fire-and-forget)', async () => {
    // @ts-expect-error TS(2339)
    googleHealthService.syncGoogleHealthData.mockRejectedValue(
      new Error('Sync error')
    );

    const res = await request(app)
      .post('/api/integrations/googlehealth/sync')
      .send({});

    expect(res.statusCode).toBe(202);
    expect(res.body).toHaveProperty('message', 'Google Health sync started.');
  });
});

describe('POST /api/integrations/googlehealth/disconnect', () => {
  it('returns 200 on successful disconnect', async () => {
    // @ts-expect-error TS(2339)
    googleHealthService.disconnectGoogleHealth.mockResolvedValue(undefined);

    const res = await request(app).post(
      '/api/integrations/googlehealth/disconnect'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toHaveProperty(
      'message',
      'Google Health account disconnected successfully.'
    );
    expect(googleHealthService.disconnectGoogleHealth).toHaveBeenCalledWith(
      'test-user-id'
    );
  });

  it('returns 500 when service throws', async () => {
    // @ts-expect-error TS(2339)
    googleHealthService.disconnectGoogleHealth.mockRejectedValue(
      new Error('DB error')
    );

    const res = await request(app).post(
      '/api/integrations/googlehealth/disconnect'
    );

    expect(res.statusCode).toBe(500);
  });
});

describe('GET /api/integrations/googlehealth/status', () => {
  it('returns status object on success', async () => {
    const mockStatus = {
      is_linked: true,
      is_active: true,
      last_sync_at: '2026-06-07T10:00:00Z',
    };
    // @ts-expect-error TS(2339)
    googleHealthService.getStatus.mockResolvedValue(mockStatus);

    const res = await request(app).get('/api/integrations/googlehealth/status');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(mockStatus);
    expect(googleHealthService.getStatus).toHaveBeenCalledWith('test-user-id');
  });

  it('returns 500 when service throws', async () => {
    // @ts-expect-error TS(2339)
    googleHealthService.getStatus.mockRejectedValue(new Error('DB error'));

    const res = await request(app).get('/api/integrations/googlehealth/status');

    expect(res.statusCode).toBe(500);
  });
});
