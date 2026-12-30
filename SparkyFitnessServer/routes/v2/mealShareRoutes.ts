import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../../utils/clientIp.js';
import type { Request, Response } from 'express';
import {
  createMealShareBodySchema,
  mealShareCodeBodySchema,
  mealShareLinkIdSchema,
} from '@workspace/shared';
import type { z } from 'zod';
import { authenticate } from '../../middleware/authMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import * as mealShareService from '../../services/mealShareService.js';

const router = express.Router();

// Sharing a copy hands the owner's recipe to someone else, and adding one
// writes into the opener's own library, so both are for your own account:
// a family delegate or a switched account gets 403.
const requireSelf = createRequireSelfActor({
  action: 'a meal share action',
  message: 'Forbidden: meal sharing is only available for your own account.',
});

// A ceiling per client address in front of the session lookup. The tighter
// per-account limits on making and opening links are kept in the service,
// where they are shared between server instances.
router.use(
  rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
  })
);
router.use(authenticate);
router.use(requireSelf);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A malformed id can never name a meal; answer as for any unknown one.
router.param('mealId', (_req, res, next, id: string) => {
  if (UUID_RE.test(id)) return next();
  res.status(404).json({ error: 'Meal not found', code: 'MEAL_NOT_FOUND' });
});

function invalid(res: Response, error: z.ZodError): void {
  res.status(400).json({
    error: 'Invalid request',
    details: error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  });
}

const me = (req: Request): string => req.userId;

/**
 * @swagger
 * /v2/meal-shares/preview:
 *   post:
 *     summary: What a share link holds, before adding a copy
 *     tags: [Meal Sharing]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [code]
 *             properties:
 *               code: { type: string }
 *     responses:
 *       200: { description: The shared meal's name, servings and ingredients }
 *       404: { description: The code is not valid or has expired }
 *       429: { description: Too many attempts }
 */
router.post('/preview', async (req, res, next) => {
  try {
    const parsed = mealShareCodeBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(res, parsed.error);
    res.json(await mealShareService.preview(me(req), parsed.data.code));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/meal-shares/redeem:
 *   post:
 *     summary: Add your own copy of a shared meal to your library
 *     description: The meal, the meals it links and the foods the owner made are copied into your account; public foods are linked. The copy is yours to change.
 *     tags: [Meal Sharing]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [code]
 *             properties:
 *               code: { type: string }
 *     responses:
 *       200: { description: "{ meal_id, name, already_added: true }: this link was used before, the earlier copy is returned" }
 *       201: { description: "{ meal_id, name, already_added: false } of the new meal" }
 *       404: { description: The code is not valid or has expired }
 *       429: { description: Too many attempts }
 */
router.post('/redeem', async (req, res, next) => {
  try {
    const parsed = mealShareCodeBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(res, parsed.error);
    const result = await mealShareService.redeem(me(req), parsed.data.code);
    // 200 when this link was used before and the earlier copy is returned.
    res.status(result.already_added ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/meal-shares/{mealId}:
 *   parameters:
 *     - in: path
 *       name: mealId
 *       required: true
 *       schema: { type: string, format: uuid }
 *   get:
 *     summary: Whether your meal has a live share link
 *     tags: [Meal Sharing]
 *     responses:
 *       200: { description: "{ active, expires_at }" }
 *       404: { description: Not one of your meals }
 *   post:
 *     summary: Make a share link for your meal (replacing any earlier one). The code is returned once
 *     tags: [Meal Sharing]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               expires_in_days: { type: integer, minimum: 1, maximum: 90 }
 *     responses:
 *       201: { description: "{ code, expires_at }" }
 *       404: { description: Not one of your meals }
 *       422: { description: The meal uses too many foods or meals to share }
 *       429: { description: Too many links made }
 *   delete:
 *     summary: Stop the meal's share link
 *     tags: [Meal Sharing]
 *     parameters:
 *       - in: query
 *         name: link
 *         required: false
 *         description: Stop only this link generation (link_id from the status)
 *         schema: { type: string, pattern: '^[0-9a-f]{16}$' }
 *     responses:
 *       204: { description: Stopped }
 *       409: { description: A newer link has been made since }
 */
router.get('/:mealId', async (req, res, next) => {
  try {
    res.json(await mealShareService.getStatus(me(req), req.params.mealId));
  } catch (error) {
    next(error);
  }
});

router.post('/:mealId', async (req, res, next) => {
  try {
    const parsed = createMealShareBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return invalid(res, parsed.error);
    res
      .status(201)
      .json(
        await mealShareService.createLink(
          me(req),
          req.params.mealId,
          parsed.data.expires_in_days
        )
      );
  } catch (error) {
    next(error);
  }
});

router.delete('/:mealId', async (req, res, next) => {
  try {
    // Optional: stop only this link generation (409 when a newer one exists).
    const link = req.query.link;
    let linkId: string | undefined;
    if (link !== undefined) {
      const parsed = mealShareLinkIdSchema.safeParse(link);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid link id', code: 'VALIDATION_ERROR' });
        return;
      }
      linkId = parsed.data;
    }
    await mealShareService.revokeLink(me(req), req.params.mealId, linkId);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
