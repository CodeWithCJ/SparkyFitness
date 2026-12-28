import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';

const {
  getNativeRecoveryV4,
  getLatestAppleHealthNight,
  canAccessUserData,
  owner,
  otherUser,
} = vi.hoisted(() => ({
  getNativeRecoveryV4: vi.fn(),
  getLatestAppleHealthNight: vi.fn(),
  canAccessUserData: vi.fn(),
  owner: 'aaaabbbb-cccc-4ddd-8eee-ffff00001111',
  otherUser: 'bbbbcccc-dddd-4eee-8fff-000011112222',
}));

vi.mock('../services/recoveryV4Service.js', () => ({
  getNativeRecoveryV4,
  getLatestAppleHealthNight,
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    const actor = req.get('x-test-actor');
    if (actor !== owner && actor !== otherUser) {
      res.sendStatus(401);
      return;
    }
    req.userId = req.get('x-test-delegate') ? otherUser : actor;
    req.isImpersonatedSession = req.get('x-test-impersonation') === 'true';
    if (req.get('x-test-original')) req.originalUserId = otherUser;
    req.apiKeyReadOnly = req.get('x-test-read-only') === 'true';
    req.authenticatedUserId = actor;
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
  morning: { state: 'historical', score: null, fixedAt: null, readyAt: null },
};

beforeEach(() => {
  getNativeRecoveryV4.mockReset().mockResolvedValue({
    end: point.date,
    days: 7,
    rows: [point],
  });
  getLatestAppleHealthNight.mockReset().mockResolvedValue(null);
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

  it('allows 60 recovery requests per user within a minute', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      for (let i = 0; i < 60; i++) {
        await request(app).get(url).set('x-test-actor', otherUser).expect(200);
      }
      await request(app)
        .get(url)
        .set('x-test-actor', otherUser)
        .expect(429)
        .expect('Retry-After', '60');
      expect(getNativeRecoveryV4).toHaveBeenCalledTimes(60);
    } finally {
      now.mockRestore();
    }
  });
});

it('leaves morning finalization to the scheduled job', async () => {
  await request(app)
    .post(url + '/finalize')
    .set('x-test-actor', owner)
    .send({ date: point.date })
    .expect(404);
});

describe('latest Apple Health night', () => {
  const appleUrl = '/api/reports/apple-health-night';
  const range = { start: '2019-03-01', end: point.date };

  it('uses one call across five years and strips internal fields', async () => {
    const night = {
      date: point.date,
      measurements: { sleepMinutes: 432, hrv: 53, rhr: 47, wrist: null },
    };
    getLatestAppleHealthNight.mockResolvedValue({ ...night, userId: owner });
    const result = await request(app)
      .get(appleUrl)
      .set('x-test-actor', owner)
      .set('x-test-read-only', 'true')
      .query({ ...range, userId: owner })
      .expect(200);
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(result.body).toEqual(night);
    expect(getLatestAppleHealthNight).toHaveBeenCalledExactlyOnceWith(
      owner,
      range.start,
      range.end
    );
    expect(getNativeRecoveryV4).not.toHaveBeenCalled();
  });

  it('returns null when the selected period has no matching night', async () => {
    const result = await request(app)
      .get(appleUrl)
      .set('x-test-actor', owner)
      .query({ start: point.date, end: point.date })
      .expect(200);
    expect(result.body).toBeNull();
  });

  it('requires the real owner even when reports access is granted', async () => {
    canAccessUserData.mockResolvedValue(true);
    await request(app).get(appleUrl).query(range).expect(401);
    await request(app)
      .get(appleUrl)
      .set('x-test-actor', owner)
      .query({ ...range, userId: otherUser })
      .expect(403);
    for (const header of [
      'x-test-delegate',
      'x-test-impersonation',
      'x-test-original',
    ]) {
      await request(app)
        .get(appleUrl)
        .set('x-test-actor', owner)
        .set(header, 'true')
        .query({ ...range, userId: owner })
        .expect(403);
    }
    expect(getLatestAppleHealthNight).not.toHaveBeenCalled();
  });

  it.each([
    { start: '2023-02-29', end: point.date },
    { end: point.date },
    { start: '2025-01-01', end: point.date },
  ])('rejects invalid input %s', async (query) => {
    await request(app)
      .get(appleUrl)
      .set('x-test-actor', owner)
      .query(query)
      .expect(400);
    expect(getLatestAppleHealthNight).not.toHaveBeenCalled();
  });

  it('keeps the rate limit independent of Recovery', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000);
    try {
      for (let i = 0; i < 20; i++) {
        await request(app)
          .get(appleUrl)
          .set('x-test-actor', owner)
          .query(range)
          .expect(200);
      }
      await request(app)
        .get(appleUrl)
        .set('x-test-actor', owner)
        .query(range)
        .expect(429);
      await request(app).get(url).set('x-test-actor', owner).expect(200);
    } finally {
      now.mockRestore();
    }
  });
});
