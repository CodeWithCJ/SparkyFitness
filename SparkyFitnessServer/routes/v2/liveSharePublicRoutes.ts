import express from 'express';
import { viewLiveShareBodySchema } from '@workspace/shared';
import { makeIpRateLimit } from '../../middleware/ipRateLimit.js';
import { viewLiveShare } from '../../services/liveShareService.js';

/**
 * The one thing someone with a live location link may do: read it. No account,
 * rate limited by address, never cached. A link that is unknown, stopped,
 * expired or malformed always gets the same answer.
 */
const router = express.Router();

router.use((_req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  next();
});
// A page asks four times a minute, so a household can watch from one address.
router.use(makeIpRateLimit('live-share-public', 60, 60 * 1000));

/**
 * @swagger
 * /v2/live-share-public/view:
 *   post:
 *     summary: Read a live location by its link
 *     description: No sign-in. The token goes in the body so it stays out of access logs.
 *     tags: [Exercise & Workouts]
 *     security: []
 *     responses:
 *       200:
 *         description: The newest position, or `finished`.
 *       404:
 *         description: Unknown, stopped or expired; always the same answer.
 *       429:
 *         description: Too many requests from this address.
 */
router.post('/view', async (req, res) => {
  const parsed = viewLiveShareBodySchema.safeParse(req.body);
  const view = parsed.success ? await viewLiveShare(parsed.data.token) : null;
  if (!view) {
    return res.status(404).json({ error: 'This link does not work.' });
  }
  res.json(view);
});

export default router;
