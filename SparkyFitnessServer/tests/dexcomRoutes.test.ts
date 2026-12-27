import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): no types for supertest
import request from 'supertest';
import express from 'express';

// Happy-path and validation coverage for the Dexcom integration router.
// The permission gate itself is covered in integrationRoutesPermissionGating.test.ts.

vi.mock('../middleware/authMiddleware.js', () => ({
  default: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    authenticate: (req: any, _res: any, next: any) => {
      req.userId = 'user-1';
      next();
    },
  },
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../integrations/dexcom/dexcomService.js', async (importActual) => ({
  ...(await importActual<
    typeof import('../integrations/dexcom/dexcomService.js')
  >()),
  default: {
    getAuthorizationUrl: vi
      .fn()
      .mockResolvedValue('https://api.dexcom.com/v3/oauth2/login?x=1'),
    exchangeCodeForTokens: vi
      .fn()
      .mockResolvedValue({ success: true, ownerUserId: 'user-1' }),
  },
}));
vi.mock('../services/dexcomService.js', () => ({
  default: {
    syncDexcomData: vi.fn().mockResolvedValue({
      success: true,
      source: 'live_api',
      samplesWritten: 0,
      failedRequiredFetches: [],
    }),
    disconnectDexcom: vi.fn().mockResolvedValue({ success: true }),
    getStatus: vi.fn().mockResolvedValue({
      connected: true,
      isActive: true,
      lastSyncAt: '2026-12-01T00:00:00.000Z',
      tokenExpiresAt: '2026-12-01T02:00:00.000Z',
    }),
  },
}));
vi.mock('../models/globalSettingsRepository.js', () => ({
  isMockDataEnabled: vi.fn().mockResolvedValue(false),
}));
vi.mock('../services/providerSyncClaim.js', async (importActual) => ({
  ...(await importActual<typeof import('../services/providerSyncClaim.js')>()),
  startProviderSync: vi.fn(async (_target, sync) => ({ running: sync() })),
}));

import dexcomRoutes from '../routes/dexcomRoutes.js';
import dexcomIntegrationService, {
  DexcomLinkSupersededError,
  DexcomReauthRequiredError,
} from '../integrations/dexcom/dexcomService.js';
import dexcomService from '../services/dexcomService.js';
import { OAuthStateError } from '../utils/oauthState.js';
import {
  SYNC_ALREADY_RUNNING_RESPONSE,
  startProviderSync,
} from '../services/providerSyncClaim.js';

const app = express();
app.use(express.json());
app.use('/dexcom', dexcomRoutes);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /dexcom/authorize', () => {
  it('returns the authorization URL', async () => {
    const res = await request(app).get('/dexcom/authorize');
    expect(res.statusCode).toBe(200);
    expect(res.body.authUrl).toContain('api.dexcom.com');
    expect(dexcomIntegrationService.getAuthorizationUrl).toHaveBeenCalledWith(
      'user-1',
      expect.stringContaining('/dexcom/callback')
    );
  });
});

describe('POST /dexcom/callback', () => {
  it('exchanges the code with the state for the signed-in user', async () => {
    const res = await request(app)
      .post('/dexcom/callback')
      .send({ code: 'auth-code-1', state: 'issued-state' });
    expect(res.statusCode).toBe(200);
    expect(dexcomIntegrationService.exchangeCodeForTokens).toHaveBeenCalledWith(
      'issued-state',
      'auth-code-1',
      expect.stringContaining('/dexcom/callback'),
      'user-1'
    );
  });

  it('rejects a missing code with 400', async () => {
    const res = await request(app).post('/dexcom/callback').send({});
    expect(res.statusCode).toBe(400);
    expect(
      dexcomIntegrationService.exchangeCodeForTokens
    ).not.toHaveBeenCalled();
  });

  it('answers 409 for a state that no row holds for this user', async () => {
    vi.mocked(
      dexcomIntegrationService.exchangeCodeForTokens
    ).mockRejectedValueOnce(new OAuthStateError('unknown', 'no row'));
    const res = await request(app)
      .post('/dexcom/callback')
      .send({ code: 'auth-code-1', state: 'forged' });
    expect(res.statusCode).toBe(409);
    expect(res.body.message).toBe(
      'This Dexcom authorization has already been used.'
    );
    expect(res.body.code).toBe('DEXCOM_LINK_REPEATED');
  });

  it('says so when the link was cancelled meanwhile', async () => {
    vi.mocked(
      dexcomIntegrationService.exchangeCodeForTokens
    ).mockRejectedValueOnce(new DexcomLinkSupersededError());
    const res = await request(app)
      .post('/dexcom/callback')
      .send({ code: 'auth-code-1', state: 'issued-state' });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('DEXCOM_LINK_SUPERSEDED');
  });

  it('answers 400 for a malformed state', async () => {
    vi.mocked(
      dexcomIntegrationService.exchangeCodeForTokens
    ).mockRejectedValueOnce(new OAuthStateError('malformed', 'bad shape'));
    const res = await request(app)
      .post('/dexcom/callback')
      .send({ code: 'auth-code-1', state: 'x' });
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toBe('Invalid or expired authorization state.');
  });
});

describe('POST /dexcom/sync', () => {
  it('answers 409 without syncing while another sync holds the account', async () => {
    vi.mocked(startProviderSync).mockResolvedValueOnce(null);
    const res = await request(app).post('/dexcom/sync').send({});
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual(SYNC_ALREADY_RUNNING_RESPONSE);
    expect(startProviderSync).toHaveBeenCalledWith(
      { userId: 'user-1', providerType: 'dexcom' },
      expect.any(Function)
    );
  });

  it('triggers a manual sync with a custom date range', async () => {
    const res = await request(app)
      .post('/dexcom/sync')
      .send({ startDate: '2026-11-01', endDate: '2026-12-10' });
    expect(res.statusCode).toBe(200);
    expect(dexcomService.syncDexcomData).toHaveBeenCalledWith(
      'user-1',
      'manual',
      '2026-11-01',
      '2026-12-10',
      undefined,
      false
    );
  });

  it('rejects malformed dates with 400', async () => {
    const res = await request(app)
      .post('/dexcom/sync')
      .send({ startDate: 'not-a-date' });
    expect(res.statusCode).toBe(400);
    const nonexistent = await request(app)
      .post('/dexcom/sync')
      .send({ startDate: '2026-02-30' });
    expect(nonexistent.statusCode).toBe(400);
    expect(dexcomService.syncDexcomData).not.toHaveBeenCalled();
  });

  it('answers 502 when a span of readings could not be read', async () => {
    vi.mocked(dexcomService.syncDexcomData).mockResolvedValueOnce({
      success: true,
      source: 'live_api',
      samplesWritten: 0,
      failedRequiredFetches: ['glucose readings from 2026-12-01T00:00:00'],
    });
    const res = await request(app).post('/dexcom/sync').send({});
    expect(res.statusCode).toBe(502);
    expect(res.body.message).toMatch(/incomplete/);
  });

  it('says so when the account must be connected again', async () => {
    vi.mocked(dexcomService.syncDexcomData).mockRejectedValueOnce(
      new DexcomReauthRequiredError('connect again')
    );
    const res = await request(app).post('/dexcom/sync').send({});
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('DEXCOM_REAUTH_REQUIRED');
  });
});

describe('POST /dexcom/disconnect and GET /dexcom/status', () => {
  it('disconnects the account', async () => {
    const res = await request(app).post('/dexcom/disconnect').send({});
    expect(res.statusCode).toBe(200);
    expect(dexcomService.disconnectDexcom).toHaveBeenCalledWith('user-1');
  });

  it('returns the connection status', async () => {
    const res = await request(app).get('/dexcom/status');
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      connected: true,
      lastSyncAt: '2026-12-01T00:00:00.000Z',
      tokenExpiresAt: '2026-12-01T02:00:00.000Z',
    });
  });
});
