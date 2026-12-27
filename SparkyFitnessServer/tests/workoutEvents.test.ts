import { describe, expect, it, vi, beforeEach } from 'vitest';
import express from 'express';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import router from '../routes/v2/webhookRoutes.js';
import { emitWebhookEvent } from '../services/webhookService.js';
import { WORKOUT_EVENT_TYPES } from '@workspace/shared';

vi.mock('../services/webhookService.js', () => ({ emitWebhookEvent: vi.fn() }));
vi.mock('../middleware/ipRateLimit.js', () => ({
  makeIpRateLimit:
    () =>
    (
      _req: express.Request,
      _res: express.Response,
      next: express.NextFunction
    ) =>
      next(),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate(
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) {
    req.userId = req.authenticatedUserId = 'owner';
    next();
  },
}));
vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default(
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) {
    if (req.header('x-target')) req.userId = 'delegate';
    next();
  },
}));
const app = express();
app.use(express.json(), router);
const send = () => request(app).post('/workout-events');
const body = () => ({
  event: 'workout.started',
  sessionId: 'session',
  occurredAt: Date.now(),
});
describe('live workout events', () => {
  beforeEach(() => vi.clearAllMocks());
  it.each(WORKOUT_EVENT_TYPES)('forwards %s for the owner', async (event) => {
    const { sessionId, occurredAt } = body();
    await send().send({ event, sessionId, occurredAt }).expect(204);
    expect(emitWebhookEvent).toHaveBeenCalledWith(
      'owner',
      event,
      { sessionId, occurredAt },
      'mobile'
    );
  });
  it('drops stale and future events without retry', async () => {
    for (const offset of [-60000, 60000])
      await send()
        .send({ ...body(), occurredAt: Date.now() + offset })
        .expect(204);
    expect(emitWebhookEvent).not.toHaveBeenCalled();
  });
  it('rejects delegation, arbitrary events and extra fields', async () => {
    await send().set('x-target', 'other').send(body()).expect(403);
    await send()
      .send({ ...body(), event: 'food.logged' })
      .expect(400);
    await send()
      .send({ ...body(), userId: 'other' })
      .expect(400);
    expect(emitWebhookEvent).not.toHaveBeenCalled();
  });
});
