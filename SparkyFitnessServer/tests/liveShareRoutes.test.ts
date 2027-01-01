import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import { log } from '../config/logging.js';
import errorHandler from '../middleware/errorHandler.js';
import { isLiveSharingEnabled } from '../models/globalSettingsRepository.js';
import {
  createLiveShare,
  deleteLiveShare,
  findLiveShareByTokenHash,
  finishLiveShare,
  updateLiveShare,
  type LiveShareViewRow,
} from '../models/liveShareRepository.js';
import rateLimitWindowRepository from '../models/rateLimitWindowRepository.js';
import liveSharePublicRoutes from '../routes/v2/liveSharePublicRoutes.js';
import liveShareRoutes from '../routes/v2/liveShareRoutes.js';
import { hashToken } from '../services/accountInviteService.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/accountInviteService.js', async () => {
  const { createHash } = await import('node:crypto');
  return {
    hashToken: (token: string) =>
      createHash('sha256').update(token).digest('hex'),
    frontendUrl: (path: string) => `https://fit.example.com${path}`,
  };
});
vi.mock('../models/globalSettingsRepository.js', () => ({
  isLiveSharingEnabled: vi.fn(),
}));
vi.mock('../models/liveShareRepository.js', () => ({
  createLiveShare: vi.fn(),
  deleteLiveShare: vi.fn(),
  findLiveShareByTokenHash: vi.fn(),
  finishLiveShare: vi.fn(),
  updateLiveShare: vi.fn(),
}));
vi.mock('../models/rateLimitWindowRepository.js', () => ({
  default: { hit: vi.fn() },
}));

const id = '11111111-1111-4111-8111-111111111111';
const update = {
  activity: 'run',
  position_age_seconds: 2,
  position: { lat: 52.370216, lon: 4.895168 },
  on_trail: true,
  paused: false,
  elapsed_seconds: 600,
  distance_meters: 1800,
};
const row: LiveShareViewRow = {
  activity: 'run',
  ended: false,
  paused: false,
  lat: 52.370216,
  lon: 4.895168,
  seconds_since_update: 20,
  elapsed_seconds: 600,
  distance_meters: 1800,
  trail: [],
};

let actingAs = 'owner';
const app = express();
app.use(express.json());
app.use('/public', liveSharePublicRoutes);
app.use(
  (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'owner';
    req.authenticatedUserId = actingAs;
    req.originalUserId = actingAs;
    next();
  }
);
app.use('/shares', liveShareRoutes);
app.use(errorHandler);

const view = (body: unknown) =>
  request(app)
    .post('/public/view')
    .send(body as object);

beforeEach(() => {
  vi.clearAllMocks();
  actingAs = 'owner';
  vi.mocked(isLiveSharingEnabled).mockResolvedValue(true);
  vi.mocked(rateLimitWindowRepository.hit).mockResolvedValue({
    count: 1,
    resetInMs: 1000,
  });
  vi.mocked(findLiveShareByTokenHash).mockResolvedValue(null);
  vi.mocked(createLiveShare).mockResolvedValue({
    id,
    expires_at: new Date('2026-12-30T12:00:00Z'),
  });
});

describe('sharing your live location', () => {
  it('puts the token after the # and stores only its hash', async () => {
    const res = await request(app).post('/shares').send({ activity: 'run' });
    expect(res.status).toBe(201);
    const token = /^https:\/\/fit\.example\.com\/live#([\w-]{43})$/.exec(
      res.body.url
    )?.[1];
    expect(token).toBeDefined();
    expect(createLiveShare).toHaveBeenCalledWith('owner', {
      tokenHash: hashToken(token!),
      activity: 'run',
      hours: 4,
      showTrail: false,
    });
  });

  it('uses the live link address when one is set', async () => {
    vi.stubEnv('SPARKY_FITNESS_LIVE_SHARE_URL', 'https://live.example.com/');
    try {
      const res = await request(app)
        .post('/shares')
        .send({ activity: 'run' });
      expect(res.body.url).toMatch(
        /^https:\/\/live\.example\.com\/live#[\w-]{43}$/
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('gives every recording a different link', async () => {
    const make = () => request(app).post('/shares').send({ activity: 'walk' });
    expect((await make()).body.url).not.toBe((await make()).body.url);
  });

  it('takes only 2, 4 or 8 hours', async () => {
    const res = await request(app)
      .post('/shares')
      .send({ activity: 'run', hours: 24 });
    expect(res.status).toBe(400);
    expect(createLiveShare).not.toHaveBeenCalled();
  });

  it('refuses someone acting for the owner', async () => {
    actingAs = 'delegate';
    for (const res of [
      await request(app).post('/shares').send({ activity: 'run' }),
      await request(app).put(`/shares/${id}/position`).send(update),
      await request(app).post(`/shares/${id}/finish`),
      await request(app).delete(`/shares/${id}`),
    ]) {
      expect(res.status).toBe(403);
    }
    expect(updateLiveShare).not.toHaveBeenCalled();
    expect(deleteLiveShare).not.toHaveBeenCalled();
  });

  it('tells the phone when a link no longer takes positions', async () => {
    vi.mocked(updateLiveShare).mockResolvedValue(false);
    const res = await request(app).put(`/shares/${id}/position`).send(update);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('LIVE_SHARE_NOT_FOUND');
  });

  it('does not quote a refused position back', async () => {
    const res = await request(app)
      .put(`/shares/${id}/position`)
      .send({ ...update, position: { lat: 152.370216, lon: 4.895168 } });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('370216');
  });

  it('still ends a share after an admin turned sharing off', async () => {
    vi.mocked(isLiveSharingEnabled).mockResolvedValue(false);
    expect(
      (await request(app).post('/shares').send({ activity: 'run' })).status
    ).toBe(403);
    expect((await request(app).post(`/shares/${id}/finish`)).status).toBe(204);
    expect((await request(app).delete(`/shares/${id}`)).status).toBe(204);
    expect(finishLiveShare).toHaveBeenCalledWith('owner', id);
    expect(deleteLiveShare).toHaveBeenCalledWith('owner', id);
  });
});

describe('the public live location route', () => {
  it('shows the position to someone with the link, uncached', async () => {
    vi.mocked(findLiveShareByTokenHash).mockResolvedValue(row);
    const res = await view({ token: 'a-token' });
    expect(res.status).toBe(200);
    expect(findLiveShareByTokenHash).toHaveBeenCalledWith(hashToken('a-token'));
    expect(res.body).toEqual({
      status: 'live',
      activity: 'run',
      paused: false,
      position: update.position,
      seconds_since_update: 20,
      elapsed_seconds: 600,
      distance_meters: 1800,
      trail: [],
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  it('says only that a finished recording finished', async () => {
    vi.mocked(findLiveShareByTokenHash).mockResolvedValue({
      ...row,
      ended: true,
    });
    expect((await view({ token: 'a-token' })).body).toEqual({
      status: 'finished',
    });
  });

  it('answers every link that does not work the same way', async () => {
    const answers = [];
    for (const body of [
      { token: 'unknown' },
      { token: '' },
      { token: 'x'.repeat(5000) },
      { token: 42 },
      {},
    ]) {
      const res = await view(body);
      answers.push([res.status, res.text, res.headers['cache-control']]);
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]?.[0]).toBe(404);
  });

  it('limits requests from one address before looking a link up', async () => {
    vi.mocked(rateLimitWindowRepository.hit).mockResolvedValue({
      count: 61,
      resetInMs: 1000,
    });
    const res = await view({ token: 'a-token' });
    expect(res.status).toBe(429);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(findLiveShareByTokenHash).not.toHaveBeenCalled();
  });
});

it('never logs a link, its hash or a position', async () => {
  vi.mocked(findLiveShareByTokenHash).mockResolvedValue(row);
  vi.mocked(updateLiveShare).mockRejectedValue(new Error('database is down'));
  const { body } = await request(app).post('/shares').send({ activity: 'run' });
  const token = String(body.url).split('#')[1]!;
  await view({ token });
  await request(app).put(`/shares/${id}/position`).send(update);
  const logged = JSON.stringify(vi.mocked(log).mock.calls);
  expect(logged).not.toContain(token);
  expect(logged).not.toContain(hashToken(token));
  expect(logged).not.toContain('52.37');
});
