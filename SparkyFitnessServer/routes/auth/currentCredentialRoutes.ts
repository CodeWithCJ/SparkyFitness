import express from 'express';
import { z } from 'zod';
import { apiKeyScopeSchema } from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import { demoRestrictionGuard } from '../../middleware/demoGuardMiddleware.js';

const router = express.Router();

const noParameters = z.strictObject({});
const currentCredentialSchema = z.strictObject({
  authenticatedUserId: z.string().min(1),
  activeUserId: z.string().min(1),
  credentialType: z.enum(['apiKey', 'session']),
  scope: apiKeyScopeSchema,
  expiresAt: z.date().nullable(),
});

/**
 * @swagger
 * /identity/current-credential:
 *   get:
 *     summary: Check the account and scope of the current credential
 *     tags: [Identity & Security]
 *     description: |
 *       Send one API key (X-API-Key or Bearer) or a signed-in session, with no
 *       parameters. Use this instead of listing the account's keys, which now
 *       requires an interactive session. Legacy unscoped keys have full access.
 *       Scope describes the credential. Each write still enforces permissions
 *       for the active account, including any family sharing restrictions.
 *     responses:
 *       200:
 *         description: Current credential only. A null expiry means the key never expires.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [authenticatedUserId, activeUserId, credentialType, scope, expiresAt]
 *               properties:
 *                 authenticatedUserId:
 *                   type: string
 *                 activeUserId:
 *                   type: string
 *                 credentialType:
 *                   type: string
 *                   enum: [apiKey, session]
 *                 scope:
 *                   type: string
 *                   enum: [read, full]
 *                 expiresAt:
 *                   type: string
 *                   format: date-time
 *                   nullable: true
 *       400:
 *         description: Unexpected parameters or ambiguous credentials.
 *       401:
 *         description: Missing, invalid, revoked or expired credential.
 *       403:
 *         description: Disabled credential or account.
 *       429:
 *         description: Rate or usage limit reached.
 *       503:
 *         description: Authentication temporarily unavailable.
 */
router.get(
  '/current-credential',
  (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Node can discard duplicate Authorization fields in req.headers.
    // Check each original occurrence before the Bearer bridge runs.
    const { authorization = [], 'x-api-key': keys = [] } = req.headersDistinct;
    // A reverse proxy may forward its own Basic credentials. Ignore only a
    // single Basic header, so duplicates still fail before authentication.
    const proxyBasic =
      authorization.length === 1 &&
      /^Basic +[A-Za-z0-9+/]+={0,2}$/i.test(authorization[0]);
    const credentials = proxyBasic ? [] : authorization;
    if (
      !noParameters.safeParse(req.query).success ||
      req.body !== undefined ||
      req.headers['x-on-behalf-of-user-id'] !== undefined ||
      keys.length + credentials.length > 1 ||
      (keys.length === 1 && !/^[^\s,]+$/.test(keys[0])) ||
      (credentials.length === 1 && !/^Bearer [^\s,]+$/.test(credentials[0]))
    ) {
      return res
        .status(400)
        .json({ error: 'Supply only the current credential.' });
    }
    if (proxyBasic) delete req.headers.authorization;
    return authenticate(req, res, next, { inspectCredential: true });
  },
  demoRestrictionGuard,
  (req, res) => {
    res.json(
      currentCredentialSchema.parse({
        authenticatedUserId: req.authenticatedUserId,
        activeUserId: req.activeUserId,
        credentialType: req.viaApiKey ? 'apiKey' : 'session',
        scope: req.apiKeyReadOnly ? 'read' : 'full',
        expiresAt: req.credentialExpiresAt,
      })
    );
  }
);

export default router;
