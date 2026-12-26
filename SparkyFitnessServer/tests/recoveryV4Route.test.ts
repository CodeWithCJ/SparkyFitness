import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';

const {
  getNativeRecoveryV4,
  finalizeNativeRecoveryV4,
  canAccessUserData,
  owner,
  otherUser,
} = vi.hoisted(() => ({
  getNativeRecoveryV4: vi.fn(),
  finalizeNativeRecoveryV4: vi.fn(),
  canAccessUserData: vi.fn(),
  owner: 'aaaabbbb-cccc-4ddd-8eee-ffff00001111',
  otherUser: 'bbbbcccc-dddd-4eee-8fff-000011112222',
}));

vi.mock('../services/recoveryV4Service.js', () => ({
  getNativeRecoveryV4,
  finalizeNativeRecoveryV4,
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (req.get('x-test-actor') !== owner) {
      res.sendStatus(401);
      return;
    }
    req.userId = req.get('x-test-delegate') ? otherUser : owner;
    req.isImpersonatedSession = req.get('x-test-impersonation') === 'true';
    req.apiKeyReadOnly = req.get('x-test-read-only') === 'true';
    req.authenticatedUserId = owner;
    next();
  },
}));
vi.mock('../services/reportService.js', () => ({ default: {} }));
vi.mock('../services/dailyScoresService.js', () => ({ default: {} }));
vi.mock('../services/trainingCalendarService.js', () => ({ default: {} }));
vi.mock('../utils/permissionUtils.js', () => ({ canAccessUserData }));

import reportRoutes from '../routes/reportRoutes.js';

const app = express();
app.use(express.json());
app.use('/api/reports', reportRoutes);
const url = '/api/reports/recovery-v4';
const point = {
  date: '2024-02-29',
  score: 0,
  status: 'ok',
  core: -1,
  sleepLoss: null,
  vitalLoss: 0,
  feelingDelta: 0,
  referenceNights: 38,
  source: 'HealthKit',
  missing: ['resp'],
};

beforeEach(() => {
  getNativeRecoveryV4.mockReset().mockResolvedValue({
    end: point.date,
    days: 7,
    rows: [point],
  });
  finalizeNativeRecoveryV4
    .mockReset()
    .mockResolvedValue({ state: 'fixed', readyAt: null });
  canAccessUserData.mockReset().mockResolvedValue(false);
});

describe('native Recovery V4 report', () => {
  it('lets the service resolve the default end in the user timezone', async () => {
    const response = await request(app).get(url).set('x-test-actor', owner);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.rows[0]).toEqual(point);
    expect(getNativeRecoveryV4).toHaveBeenCalledWith(owner, 7, undefined, {
      ownerView: true,
      mayFinalize: true,
    });
  });

  it('accepts a calendar day and a bounded range', async () => {
    await request(app)
      .get(url)
      .set('x-test-actor', owner)
      .query({ days: '90', end: '2024-02-29' })
      .expect(200);
    expect(getNativeRecoveryV4).toHaveBeenCalledWith(owner, 90, '2024-02-29', {
      ownerView: true,
      mayFinalize: true,
    });
  });

  it.each([{ end: '2025-02-29' }, { days: '91' }, { userId: 'not-an-id' }])(
    'rejects invalid input %s',
    async (query) => {
      await request(app)
        .get(url)
        .set('x-test-actor', owner)
        .query(query)
        .expect(400);
      expect(getNativeRecoveryV4).not.toHaveBeenCalled();
    }
  );

  it('uses the owner or the explicitly permitted target', async () => {
    await request(app)
      .get(url)
      .set('x-test-actor', owner)
      .query({ userId: otherUser })
      .expect(403);
    expect(getNativeRecoveryV4).not.toHaveBeenCalled();
    expect(canAccessUserData).toHaveBeenCalledWith(otherUser, 'reports', owner);
    canAccessUserData.mockResolvedValue(true);
    await request(app)
      .get(url)
      .set('x-test-actor', owner)
      .query({ userId: otherUser, days: '30' })
      .expect(200);
    expect(getNativeRecoveryV4).toHaveBeenCalledWith(otherUser, 30, undefined, {
      ownerView: false,
      mayFinalize: false,
    });
  });

  it('rejects unauthenticated requests and future end dates', async () => {
    await request(app).get(url).expect(401);
    expect(getNativeRecoveryV4).not.toHaveBeenCalled();
    getNativeRecoveryV4.mockResolvedValue(null);
    await request(app)
      .get(url)
      .set('x-test-actor', owner)
      .query({ end: '2099-12-31' })
      .expect(400);
  });
});

describe('Recovery V4 morning finalization', () => {
  const finalize = url + '/finalize';
  it('only accepts the current diary context and forwards the expected date', async () => {
    const result = await request(app)
      .post(finalize)
      .set('x-test-actor', owner)
      .send({ date: point.date });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ state: 'fixed', readyAt: null });
    expect(finalizeNativeRecoveryV4).toHaveBeenCalledWith(owner, point.date);
  });

  it.each(['x-test-delegate', 'x-test-impersonation', 'x-test-read-only'])(
    'rejects a caller with %s',
    async (header) => {
      await request(app)
        .post(finalize)
        .set('x-test-actor', owner)
        .set(header, 'true')
        .send({ date: point.date })
        .expect(403);
      expect(finalizeNativeRecoveryV4).not.toHaveBeenCalled();
    }
  );

  it('does not accept an alternate owner or a stale day', async () => {
    await request(app)
      .post(finalize)
      .set('x-test-actor', owner)
      .send({ date: point.date, userId: otherUser })
      .expect(400);
    expect(finalizeNativeRecoveryV4).not.toHaveBeenCalled();
    finalizeNativeRecoveryV4.mockResolvedValue(null);
    await request(app)
      .post(finalize)
      .set('x-test-actor', owner)
      .send({ date: point.date })
      .expect(400);
  });
});
