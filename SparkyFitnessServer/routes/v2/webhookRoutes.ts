import express from 'express';
import {
  liveWorkoutEventSchema,
  WORKOUT_EVENT_MAX_AGE_MS,
  createWebhookSchema,
  updateWebhookSchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import { makeIpRateLimit } from '../../middleware/ipRateLimit.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import { isValidUuid } from '../../utils/uuidUtils.js';
import {
  emitWebhookEvent,
  createUserWebhook,
  deleteUserWebhook,
  listUserWebhooks,
  sendTestWebhook,
  updateUserWebhook,
} from '../../services/webhookService.js';

const router = express.Router();

router.use(makeIpRateLimit('webhooks', 120, 60_000));
// codeql[js/missing-rate-limiting] makeIpRateLimit('webhooks', ...) above is this repo's
// DB-backed per-IP rate limiter; CodeQL only recognizes express-rate-limit.
router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(
  createRequireSelfActor({
    action: 'a webhook request',
    message: 'Forbidden: webhooks are only available for your own account.',
  })
);

/**
 * @swagger
 * /v2/webhooks/workout-events:
 *   post:
 *     summary: Submit a client-reported live workout cue for your own account
 *     description: The server checks the payload and its freshness, but does not verify that the workout transition occurred.
 *     tags: [Webhooks]
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [event, occurredAt, sessionId]
 *             properties:
 *               event:
 *                 type: string
 *                 enum: [workout.started, workout.set.started, workout.set.completed, workout.rest.started, workout.rest.completed, workout.completed]
 *               occurredAt:
 *                 type: integer
 *                 format: int64
 *                 minimum: 1
 *                 description: Unix time in milliseconds.
 *               sessionId:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 128
 *               setId:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 128
 *     responses:
 *       204:
 *         description: Valid cue accepted for best-effort delivery, or discarded because it was more than 15 seconds from server time.
 *       400:
 *         description: Invalid workout event payload.
 *       401:
 *         description: Authentication required.
 *       403:
 *         description: The request is not authorized for the authenticated user's own account.
 */
router.post('/workout-events', (req, res) => {
  const parsed = liveWorkoutEventSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ error: 'Invalid workout event' });
  const { event, ...data } = parsed.data;
  if (Math.abs(Date.now() - data.occurredAt) <= WORKOUT_EVENT_MAX_AGE_MS) {
    emitWebhookEvent(req.userId!, event, data, 'mobile');
  }
  return res.sendStatus(204);
});

router.param('id', (_req, res, next, id: string) => {
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: 'Invalid webhook ID' });
  }
  return next();
});

/**
 * @swagger
 * /v2/webhooks:
 *   get:
 *     summary: List user webhooks
 *     tags: [Webhooks]
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     responses:
 *       200:
 *         description: List of configured webhooks for the authenticated user
 */
router.get('/', async (req, res, next) => {
  try {
    const items = await listUserWebhooks(req.userId!);
    res.json({ webhooks: items });
  } catch (err) {
    next(err);
  }
});

/**
 * @swagger
 * /v2/webhooks:
 *   post:
 *     summary: Create a webhook
 *     tags: [Webhooks]
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     responses:
 *       201:
 *         description: Webhook created
 *       400:
 *         description: Invalid payload or webhook URL
 */
router.post('/', async (req, res, next) => {
  try {
    const parsed = createWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid webhook payload',
        details: parsed.error.issues,
      });
    }
    const created = await createUserWebhook(req.userId!, parsed.data);
    return res.status(201).json(created);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Webhook URL')) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
});

/**
 * @swagger
 * /v2/webhooks/{id}:
 *   patch:
 *     summary: Update a webhook
 *     tags: [Webhooks]
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Webhook updated
 *       404:
 *         description: Webhook not found
 */
router.patch('/:id', async (req, res, next) => {
  try {
    const parsed = updateWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid webhook update payload',
        details: parsed.error.issues,
      });
    }
    const updated = await updateUserWebhook(
      req.userId!,
      req.params.id,
      parsed.data
    );
    if (!updated) return res.status(404).json({ error: 'Webhook not found' });
    return res.json(updated);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Webhook URL')) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
});

/**
 * @swagger
 * /v2/webhooks/{id}:
 *   delete:
 *     summary: Delete a webhook
 *     tags: [Webhooks]
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Webhook deleted
 *       404:
 *         description: Webhook not found
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await deleteUserWebhook(req.userId!, req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Webhook not found' });
    return res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

/**
 * @swagger
 * /v2/webhooks/{id}/test:
 *   post:
 *     summary: Send a test webhook delivery
 *     tags: [Webhooks]
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Delivery attempt result
 *       404:
 *         description: Webhook not found
 */
router.post('/:id/test', async (req, res, next) => {
  try {
    const result = await sendTestWebhook(req.userId!, req.params.id);
    if (!result) return res.status(404).json({ error: 'Webhook not found' });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
