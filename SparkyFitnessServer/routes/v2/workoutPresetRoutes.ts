import express, { RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import {
  suggestedSetTargetsParamsSchema,
  suggestedSetTargetsQuerySchema,
  suggestedSetTargetsResponseSchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import {
  SuggestedTargetsPresetNotFoundError,
  SuggestedTargetsPresetTooLargeError,
  getSuggestedSetTargets,
} from '../../services/suggestedSetTargetsService.js';
import { log } from '../../config/logging.js';
import { getClientIp } from '../../utils/clientIp.js';

const router = express.Router();
const presetReadRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
router.use(presetReadRateLimiter);

router.use(authenticate);

/**
 * @swagger
 * /v2/workout-presets/{id}/suggested-targets:
 *   get:
 *     summary: Suggested weight and reps for every set of a workout preset
 *     tags: [Exercise & Workouts]
 *     description: |
 *       Works out what each set of the preset should be done with next, the way the mobile app's live workout
 *       does: last session's sets of this preset raised by its progression settings or lowered by a deload,
 *       the adaptive coaching adjustment, the within-session ramp, planned warm-ups scaled to today's working
 *       weight, and the linked machine's weight stack. Tabata and EMOM presets are expanded to their rounds as
 *       a live start does. Read-only; works with read-only API keys and needs the same read access to the
 *       diary as the exercise stats.
 *
 *       Weights are kg in `weight_kg` and in the account's unit (`weight_unit`) in `weight`; durations are
 *       seconds and distances km. Each exercise carries the progression engine's `status`, the adaptive
 *       adjustment that was applied, the nominal kg step (`increment_kg`) and the deload factor, as ids and
 *       numbers for the client to word. `increment_kg` is the step before the weight is put on a loadable
 *       value: on a machine stack the set goes up to the next position, so the actual increase can be larger
 *       (40 kg with a 2.5 kg step on a 5 kg stack becomes 45 kg); the sets carry the resolved weights.
 *
 *       A preset with more than 100 different exercises, or more than 5,000 sets once Tabata/EMOM rounds are
 *       added, is refused with 400.
 *
 *       The mobile app keeps two settings on the phone ("Use planned values as placeholders" and the warm-up
 *       rounding), so the server uses their defaults; `settings` says which values were used.
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *         description: The workout preset.
 *       - in: query
 *         name: excludePresetEntryId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: A workout in progress to leave out, so its saved sets don't count as the last session.
 *     responses:
 *       200:
 *         description: The preset's suggested targets, one item per preset exercise in preset order.
 *       400:
 *         description: Invalid id or excludePresetEntryId, or a preset too large to work out.
 *       401:
 *         description: Unauthenticated.
 *       403:
 *         description: Forbidden (no diary permission when acting on behalf of another user).
 *       404:
 *         description: Workout preset not found or not visible.
 *       500:
 *         description: Internal server error.
 */
const suggestedTargetsHandler: RequestHandler = async (req, res, next) => {
  try {
    const params = suggestedSetTargetsParamsSchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({
        error: 'Invalid preset id',
        details: params.error.flatten().fieldErrors,
      });
      return;
    }
    const query = suggestedSetTargetsQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({
        error: 'Invalid excludePresetEntryId',
        details: query.error.flatten().fieldErrors,
      });
      return;
    }
    const targets = await getSuggestedSetTargets(
      req.userId,
      req.authenticatedUserId || req.userId,
      params.data.id,
      query.data.excludePresetEntryId ?? null
    );
    res.status(200).json(suggestedSetTargetsResponseSchema.parse(targets));
  } catch (error: unknown) {
    if (error instanceof SuggestedTargetsPresetNotFoundError) {
      res.status(404).json({ error: error.message });
      return;
    }
    if (error instanceof SuggestedTargetsPresetTooLargeError) {
      res.status(400).json({ error: error.message });
      return;
    }
    if (error instanceof Error && error.name === 'ZodError') {
      log(
        'error',
        'v2 workout preset suggested targets response validation failed:',
        error
      );
      next(
        Object.assign(new Error('Internal response validation failed'), {
          status: 500,
        })
      );
      return;
    }
    next(error);
  }
};

router.get(
  '/:id/suggested-targets',
  checkPermissionMiddleware('diary'),
  suggestedTargetsHandler
);

export default router;
