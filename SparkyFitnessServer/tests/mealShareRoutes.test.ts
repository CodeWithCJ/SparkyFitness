import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../services/mealShareService.js', async () => {
  const actual = await vi.importActual<
    typeof import('../services/mealShareService.js')
  >('../services/mealShareService.js');
  return {
    MealShareError: actual.MealShareError,
    createLink: vi.fn(),
    getStatus: vi.fn(),
    revokeLink: vi.fn(),
    preview: vi.fn(),
    redeem: vi.fn(),
  };
});

const auth = vi.hoisted(() => ({ userId: 'owner', actor: 'owner' }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = auth.userId;
    req.authenticatedUserId = auth.actor;
    req.originalUserId = auth.actor;
    next();
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import mealShareRoutes from '../routes/v2/mealShareRoutes.js';
import * as mealShareService from '../services/mealShareService.js';

const svc = vi.mocked(mealShareService);
const app = express();
app.use(express.json());
app.use('/api/v2/meal-shares', mealShareRoutes);
app.use(errorHandler);

const MEAL = '11111111-1111-4111-8111-111111111111';
const CODE = 'AbCdEfGhIjKlMnOpQrStUv';

beforeEach(() => {
  vi.clearAllMocks();
  auth.userId = 'owner';
  auth.actor = 'owner';
});

describe('meal share routes', () => {
  it('stops one link generation only when asked, and checks its id', async () => {
    svc.revokeLink.mockResolvedValue(undefined);
    expect(
      (await request(app).delete(`/api/v2/meal-shares/${MEAL}`)).status
    ).toBe(204);
    expect(svc.revokeLink).toHaveBeenLastCalledWith('owner', MEAL, undefined);
    expect(
      (
        await request(app).delete(
          `/api/v2/meal-shares/${MEAL}?link=0123456789abcdef`
        )
      ).status
    ).toBe(204);
    expect(svc.revokeLink).toHaveBeenLastCalledWith(
      'owner',
      MEAL,
      '0123456789abcdef'
    );
    expect(
      (await request(app).delete(`/api/v2/meal-shares/${MEAL}?link=nope`))
        .status
    ).toBe(400);
  });

  it('makes a link with the default lifetime', async () => {
    svc.createLink.mockResolvedValue({
      code: CODE,
      expires_at: '2027-01-01T00:00:00.000Z',
      link_id: '0123456789abcdef',
    });
    const res = await request(app).post(`/api/v2/meal-shares/${MEAL}`);
    expect(res.status).toBe(201);
    expect(res.body.code).toBe(CODE);
    expect(svc.createLink).toHaveBeenCalledWith('owner', MEAL, 14);
  });

  it('refuses a lifetime outside 1 to 90 days', async () => {
    const res = await request(app)
      .post(`/api/v2/meal-shares/${MEAL}`)
      .send({ expires_in_days: 91 });
    expect(res.status).toBe(400);
    expect(svc.createLink).not.toHaveBeenCalled();
  });

  it('answers a malformed meal id as not found', async () => {
    const res = await request(app).get('/api/v2/meal-shares/not-a-uuid');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('MEAL_NOT_FOUND');
  });

  it('checks the code before previewing or adding', async () => {
    for (const path of ['preview', 'redeem']) {
      const res = await request(app)
        .post(`/api/v2/meal-shares/${path}`)
        .send({ code: 'short' });
      expect(res.status, path).toBe(400);
    }
    expect(svc.preview).not.toHaveBeenCalled();
    expect(svc.redeem).not.toHaveBeenCalled();
  });

  it('adds a copy for the caller', async () => {
    svc.redeem.mockResolvedValue({
      meal_id: MEAL,
      name: 'Porridge',
      already_added: false,
    });
    const res = await request(app)
      .post('/api/v2/meal-shares/redeem')
      .send({ code: CODE });
    expect(res.status).toBe(201);
    expect(svc.redeem).toHaveBeenCalledWith('owner', CODE);
  });

  it('answers 200 with the earlier copy when the link was used before', async () => {
    svc.redeem.mockResolvedValue({
      meal_id: MEAL,
      name: 'Porridge',
      already_added: true,
    });
    const res = await request(app)
      .post('/api/v2/meal-shares/redeem')
      .send({ code: CODE });
    expect(res.status).toBe(200);
    expect(res.body.already_added).toBe(true);
  });

  it('passes on the service’s status and code', async () => {
    svc.preview.mockRejectedValue(
      new mealShareService.MealShareError(
        404,
        'MEAL_SHARE_INVALID',
        'This share link is not valid or has expired'
      )
    );
    const res = await request(app)
      .post('/api/v2/meal-shares/preview')
      .send({ code: CODE });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('MEAL_SHARE_INVALID');
  });

  it('refuses every route in a delegated or switched context', async () => {
    auth.actor = 'delegate';
    for (const [method, path] of [
      ['get', `/api/v2/meal-shares/${MEAL}`],
      ['post', `/api/v2/meal-shares/${MEAL}`],
      ['delete', `/api/v2/meal-shares/${MEAL}`],
      ['post', '/api/v2/meal-shares/preview'],
      ['post', '/api/v2/meal-shares/redeem'],
    ] as const) {
      const res = await request(app)[method](path).send({ code: CODE });
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    expect(svc.redeem).not.toHaveBeenCalled();
  });

  // Last: it uses up this file's allowance for the window.
  it('limits requests per client address before the session lookup', async () => {
    svc.getStatus.mockResolvedValue({
      active: false,
      expires_at: null,
      code: null,
      link_id: null,
    });
    const statuses: number[] = [];
    for (let i = 0; i < 125; i++) {
      statuses.push(
        (await request(app).get(`/api/v2/meal-shares/${MEAL}`)).status
      );
    }
    expect(statuses.at(-1)).toBe(429);
  });
});
