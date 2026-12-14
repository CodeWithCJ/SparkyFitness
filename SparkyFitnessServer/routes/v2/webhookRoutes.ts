import express from 'express';
import { createWebhookSchema, updateWebhookSchema } from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import { makeIpRateLimit } from '../../middleware/ipRateLimit.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import {
  createUserWebhook,
  deleteUserWebhook,
  listUserWebhooks,
  sendTestWebhook,
  updateUserWebhook,
} from '../../services/webhookService.js';

const router = express.Router();

// codeql[js/missing-rate-limiting] makeIpRateLimit('webhooks', ...) is this repo's
// DB-backed per-IP rate limiter; CodeQL only recognizes express-rate-limit.
router.use(makeIpRateLimit('webhooks', 120, 60_000));
router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(
  createRequireSelfActor({
    action: 'a webhook request',
    message: 'Forbidden: webhooks are only available for your own account.',
  })
);

router.get('/', async (req, res, next) => {
  try {
    const items = await listUserWebhooks(req.userId!);
    res.json({ webhooks: items });
  } catch (err) {
    next(err);
  }
});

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

router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await deleteUserWebhook(req.userId!, req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Webhook not found' });
    return res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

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
