import express, { type Request, type Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../../utils/clientIp.js';
import {
  accountEmailRequestSchema,
  createChildAccountRequestSchema,
  generateRecoveryCodesRequestSchema,
  setChildPasswordRequestSchema,
  addRecoveryContactRequestSchema,
  updateRecoveryContactRequestSchema,
  updateChildDateOfBirthRequestSchema,
} from '@workspace/shared';
import { z } from 'zod';
import { authenticate } from '../../middleware/authMiddleware.js';
import { demoGuard } from '../../middleware/demoGuardMiddleware.js';
import { httpError, requireFreshProof } from '../../utils/accountSecurity.js';
import { listAccountHistory } from '../../services/accountEventService.js';
import * as children from '../../services/childAccountService.js';
import * as shares from '../../services/familyShareService.js';
import * as recovery from '../../services/accountRecoveryService.js';

/**
 * Account management (#3006). Always the signed-in person
 * (`authenticatedUserId`), never an account they have switched into.
 */
const router = express.Router();
router.use(
  rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
  })
);
router.use(authenticate);

const me = (req: Request): string => req.authenticatedUserId;
const uuid = (value: unknown): string => {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw httpError(400, 'Invalid id.');
  return parsed.data;
};
function body<T extends z.ZodType>(schema: T, req: Request): z.output<T> {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw httpError(
      400,
      parsed.error.issues[0]?.message ?? 'Invalid request body.'
    );
  }
  return parsed.data;
}
/** Giving someone access needs a person at the keyboard, not an API key. */
function requireSession(req: Request): void {
  if (req.viaApiKey) {
    throw httpError(403, 'This action cannot be done with an API key.');
  }
}
const done = (res: Response) => res.status(200).json({ success: true });

router.get('/history', async (req, res) => {
  res.json({ events: await listAccountHistory(me(req)) });
});

router.get('/requests', async (req, res) => {
  const userId = me(req);
  res.json({
    shares: await shares.listIncomingShares(userId),
    parentRequests: await children.listParentRequests(userId),
    recoveryContactRequests: await recovery.listContactRequests(userId),
    recoveryRequests: await recovery.listOwnRecoveryRequests(userId),
  });
});

const answer = z.enum(['accept', 'decline']);
const requestKind = z.enum(['share', 'parent', 'recovery-contact']);
router.post('/requests/:kind/:id/:answer', demoGuard, async (req, res) => {
  requireSession(req);
  const answered = answer.safeParse(req.params.answer);
  const kind = requestKind.safeParse(req.params.kind);
  if (!answered.success || !kind.success) {
    throw httpError(400, 'Invalid request.');
  }
  const accept = answered.data === 'accept';
  const id = uuid(req.params.id);
  const respond =
    kind.data === 'share'
      ? shares.answerShare
      : kind.data === 'parent'
        ? children.answerParentRequest
        : recovery.answerContactRequest;
  res.json({ success: true, ...(await respond(me(req), id, accept)) });
});

router.post('/shares/:id/confirm', demoGuard, async (req, res) => {
  requireSession(req);
  await shares.confirmShare(me(req), uuid(req.params.id));
  done(res);
});

router.get('/children', async (req, res) => {
  res.json(await children.getChildAccounts(me(req)));
});

router.post('/children', demoGuard, async (req, res) => {
  requireSession(req);
  const input = body(createChildAccountRequestSchema, req);
  res.status(201).json(await children.createChild(me(req), input));
});

// Another parent can reset the child's password, so the same proof is asked for
// as for doing that directly. Accepting needs none: every request was made with it.
router.post('/children/:childId/parents', demoGuard, async (req, res) => {
  const { email } = body(accountEmailRequestSchema, req);
  await requireFreshProof(req, req.body?.currentPassword);
  await children.addParent(me(req), uuid(req.params.childId), email);
  done(res);
});

router.delete('/children/:childId', demoGuard, async (req, res) => {
  requireSession(req);
  await children.leaveChild(me(req), uuid(req.params.childId));
  done(res);
});

router.put('/children/:childId/date-of-birth', demoGuard, async (req, res) => {
  requireSession(req);
  const input = body(updateChildDateOfBirthRequestSchema, req);
  await children.updateChildDateOfBirth(
    me(req),
    uuid(req.params.childId),
    input.date_of_birth
  );
  done(res);
});

router.put('/children/:childId/password', demoGuard, async (req, res) => {
  const input = body(setChildPasswordRequestSchema, req);
  await requireFreshProof(req, input.currentPassword);
  await children.setChildPassword(
    me(req),
    uuid(req.params.childId),
    input.password
  );
  done(res);
});

// Accepting a parent hands over the account, so an open session is not enough.
router.post('/parents', demoGuard, async (req, res) => {
  const { email } = body(accountEmailRequestSchema, req);
  await requireFreshProof(req, req.body?.currentPassword);
  await children.requestParent(me(req), email);
  done(res);
});

router.post('/parents/:id/confirm', demoGuard, async (req, res) => {
  await requireFreshProof(req, req.body?.currentPassword);
  await children.confirmParent(me(req), uuid(req.params.id));
  done(res);
});

router.delete('/parents/:id', demoGuard, async (req, res) => {
  requireSession(req);
  await children.cancelParentRequest(me(req), uuid(req.params.id));
  done(res);
});

router.get('/recovery', async (req, res) => {
  res.json(await recovery.getRecoveryStatus(me(req)));
});

router.post('/recovery/codes', demoGuard, async (req, res) => {
  const input = body(generateRecoveryCodesRequestSchema, req);
  await requireFreshProof(req, input.currentPassword);
  res.status(201).json(await recovery.generateRecoveryCodes(me(req)));
});

router.post('/recovery/contacts', demoGuard, async (req, res) => {
  const input = body(addRecoveryContactRequestSchema, req);
  await requireFreshProof(req, input.currentPassword);
  await recovery.addRecoveryContact(me(req), input.email, input.wait_days);
  done(res);
});

router.put('/recovery/contacts/:id', demoGuard, async (req, res) => {
  const input = body(updateRecoveryContactRequestSchema, req);
  await requireFreshProof(req, input.currentPassword);
  await recovery.updateRecoveryContact(
    me(req),
    uuid(req.params.id),
    input.wait_days
  );
  done(res);
});

router.post('/recovery/contacts/:id/confirm', demoGuard, async (req, res) => {
  await requireFreshProof(req, req.body?.currentPassword);
  await recovery.confirmRecoveryContact(me(req), uuid(req.params.id));
  done(res);
});

router.delete('/recovery/contacts/:id', demoGuard, async (req, res) => {
  requireSession(req);
  await recovery.removeRecoveryContact(me(req), uuid(req.params.id));
  done(res);
});

router.post('/recovery/for/:userId', demoGuard, async (req, res) => {
  requireSession(req);
  await recovery.startContactRecovery(me(req), uuid(req.params.userId));
  done(res);
});

// Cancelling only ever takes access away, so it needs no extra proof.
router.post('/recovery/requests/:id/cancel', demoGuard, async (req, res) => {
  await recovery.cancelRecoveryRequest(me(req), uuid(req.params.id));
  done(res);
});

router.post('/recovery/requests/:id/claim', demoGuard, async (req, res) => {
  requireSession(req);
  res.json(await recovery.claimContactRecovery(me(req), uuid(req.params.id)));
});

export default router;
