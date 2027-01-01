import express from 'express';
import { z } from 'zod';
import {
  createLiveShareBodySchema,
  updateLiveShareBodySchema,
} from '@workspace/shared';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import { isLiveSharingEnabled } from '../../models/globalSettingsRepository.js';
import {
  deleteLiveShare,
  finishLiveShare,
  updateLiveShare,
} from '../../models/liveShareRepository.js';
import { startLiveShare } from '../../services/liveShareService.js';

/**
 * Sharing your own live location by link. Owner-only: a delegated context is
 * refused. People with the link use `liveSharePublicRoutes`.
 */
const router = express.Router();

router.use(
  createRequireSelfActor({
    action: 'to share a live location',
    message: 'Forbidden: only you can share your live location.',
  })
);

const idSchema = z.uuid();

function notFound(res: express.Response) {
  return res.status(404).json({
    error: 'This link does not work any more.',
    code: 'LIVE_SHARE_NOT_FOUND',
  });
}

router.param('id', (_req, res, next, id) => {
  if (!idSchema.safeParse(id).success) return notFound(res);
  next();
});

const requireEnabled: express.RequestHandler = async (_req, res, next) => {
  if (await isLiveSharingEnabled()) return next();
  res.status(403).json({
    error: 'Live location sharing is turned off on this server.',
    code: 'LIVE_SHARING_DISABLED',
  });
};

/**
 * @swagger
 * /v2/live-shares/status:
 *   get:
 *     summary: Whether live location sharing is allowed on this server
 *     tags: [Exercise & Workouts]
 *     responses:
 *       200:
 *         description: "{ enabled }"
 */
router.get('/status', async (_req, res) => {
  res.json({ enabled: await isLiveSharingEnabled() });
});

/**
 * @swagger
 * /v2/live-shares:
 *   post:
 *     summary: Make a live location link
 *     description: Replaces an earlier link that is still running. The link is returned once; only its hash is stored. Owner only.
 *     tags: [Exercise & Workouts]
 *     responses:
 *       201:
 *         description: "{ id, url, expires_at }"
 *       400:
 *         description: Invalid body.
 *       403:
 *         description: Turned off by the admin (code LIVE_SHARING_DISABLED), or acting for someone else.
 */
router.post('/', requireEnabled, async (req, res) => {
  const parsed = createLiveShareBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }
  res.set('Cache-Control', 'no-store');
  res.status(201).json(await startLiveShare(req.userId, parsed.data));
});

/**
 * @swagger
 * /v2/live-shares/{id}/position:
 *   put:
 *     summary: Replace the shared position
 *     tags: [Exercise & Workouts]
 *     responses:
 *       204:
 *         description: Stored.
 *       400:
 *         description: Invalid body.
 *       404:
 *         description: The link has ended (code LIVE_SHARE_NOT_FOUND).
 */
router.put('/:id/position', requireEnabled, async (req, res) => {
  const parsed = updateLiveShareBodySchema.safeParse(req.body);
  // No details: they could quote the position into a client's log.
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }
  const stored = await updateLiveShare(
    req.userId,
    String(req.params.id),
    parsed.data
  );
  if (!stored) return notFound(res);
  res.status(204).end();
});

/**
 * @swagger
 * /v2/live-shares/{id}/finish:
 *   post:
 *     summary: The recording ended
 *     description: Erases the position and trail. The page says "Finished" until the link's time is up.
 *     tags: [Exercise & Workouts]
 *     responses:
 *       204:
 *         description: Finished, or already gone.
 */
router.post('/:id/finish', async (req, res) => {
  await finishLiveShare(req.userId, String(req.params.id));
  res.status(204).end();
});

/**
 * @swagger
 * /v2/live-shares/{id}:
 *   delete:
 *     summary: Stop sharing
 *     description: Deletes the link and everything stored with it at once.
 *     tags: [Exercise & Workouts]
 *     responses:
 *       204:
 *         description: Stopped, or already gone.
 */
router.delete('/:id', async (req, res) => {
  await deleteLiveShare(req.userId, String(req.params.id));
  res.status(204).end();
});

export default router;
