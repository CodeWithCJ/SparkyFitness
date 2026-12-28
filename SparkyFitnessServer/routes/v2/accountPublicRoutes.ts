import express from 'express';
import {
  acceptAccountInviteRequestSchema,
  recoverWithCodeRequestSchema,
} from '@workspace/shared';
import { makeIpRateLimit } from '../../middleware/ipRateLimit.js';
import {
  acceptInvite,
  findOpenInvite,
} from '../../services/accountInviteService.js';
import { recoverWithCode } from '../../services/accountRecoveryService.js';

/**
 * The two things someone without a session may do: accept an invite and use a
 * recovery code. Both are rate limited.
 */
const router = express.Router();
router.use(makeIpRateLimit('account-public', 30, 60 * 1000));

router.get('/invites/:token', async (req, res) => {
  res.json(await findOpenInvite(String(req.params.token)));
});

router.post('/invites/accept', async (req, res) => {
  const parsed = acceptAccountInviteRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid request body.',
    });
  }
  const { token, name, password } = parsed.data;
  res.status(201).json(await acceptInvite(token, name, password));
});

router.post('/recover', async (req, res) => {
  const parsed = recoverWithCodeRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: 'That email and recovery code do not match.' });
  }
  res.json(await recoverWithCode(parsed.data.email, parsed.data.code));
});

export default router;
