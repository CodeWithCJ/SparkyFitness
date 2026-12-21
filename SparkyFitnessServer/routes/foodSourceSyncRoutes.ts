import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { authenticate } from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import { getClientIp } from '../utils/clientIp.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import { createFoodSourceSyncRequestSchema } from '@workspace/shared';
import foodSourceSyncService from '../services/foodSourceSyncService.js';

const router = express.Router();
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The sync router is mounted beside the food library router, so it does not
// inherit that router's diary permission gate. Apply a router-level request
// limiter, then authenticate and apply the same diary gate as the diary routes.
const syncRouterRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
// Jobs are owner-only (never delegated): the worker runs with the job owner's
// provider credentials, so a switched-profile delegate must not queue them.
const ownerOnly: express.RequestHandler = (req, res, next) => {
  if (!req.authenticatedUserId || req.userId !== req.authenticatedUserId) {
    res
      .status(403)
      .json({ error: 'Only the food owner can sync foods from source.' });
    return;
  }
  next();
};

router.use(syncRouterRateLimiter);
router.use(authenticate, ownerOnly, checkPermissionMiddleware('diary'));

const syncStartRateLimiter = createUserRateLimiter(10, 60_000);
const syncReadRateLimiter = createUserRateLimiter(120, 60_000);
const syncCancelRateLimiter = createUserRateLimiter(20, 60_000);

function enforceUserRateLimit(
  limiter: ReturnType<typeof createUserRateLimiter>,
  message: string
): express.RequestHandler {
  return (req, res, next) => {
    const retryAfter = limiter.hit(req.authenticatedUserId ?? req.userId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      res.status(429).json({ error: message });
      return;
    }
    next();
  };
}

const enforceSyncStartRateLimit = enforceUserRateLimit(
  syncStartRateLimiter,
  'Too many food sync requests. Please try again shortly.'
);
const enforceSyncReadRateLimit = enforceUserRateLimit(
  syncReadRateLimiter,
  'Too many food sync status requests. Please try again shortly.'
);
const enforceSyncCancelRateLimit = enforceUserRateLimit(
  syncCancelRateLimiter,
  'Too many food sync cancel requests. Please try again shortly.'
);

function isValidJobId(jobId: unknown): jobId is string {
  return typeof jobId === 'string' && UUID_RE.test(jobId);
}

function errorStatus(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const record = error as { status?: unknown; name?: unknown };
    if (typeof record.status === 'number') return record.status;
    if (record.name === 'ValidationError') return 400;
  }
  return null;
}

/**
 * @swagger
 * /foods/source-sync:
 *   post:
 *     summary: Start a bulk food source sync job
 *     tags: [Nutrition & Meals]
 *     description: >
 *       Queues a background job that refreshes the selected personal foods from
 *       their external providers. The job runs on server instances that run
 *       scheduled jobs; if scheduled jobs are disabled on every instance, the
 *       job stays queued until one runs them. Only the profile owner can start
 *       a sync job; delegated profiles receive 403.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/FoodSourceSyncCreateRequest'
 *     responses:
 *       200:
 *         description: An active sync job already exists for this owner and is returned.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FoodSourceSyncJobResponse'
 *       202:
 *         description: The sync job was queued.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FoodSourceSyncJobResponse'
 *       400:
 *         description: Invalid food selection or options.
 *       403:
 *         description: Only the profile owner can sync foods from source.
 *       429:
 *         description: Rate limit exceeded.
 */
// codeql[js/missing-rate-limiting] enforceSyncStartRateLimit (createUserRateLimiter) bounds per-user sync starts; CodeQL only recognizes express-rate-limit.
router.post(
  '/',
  enforceSyncStartRateLimit,
  // codeql[js/missing-rate-limiting] enforceSyncStartRateLimit above bounds per-user sync starts.
  async (req, res, next) => {
    const parsed = createFoodSourceSyncRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid sync request.',
        details: parsed.error.flatten(),
      });
    }
    try {
      const result = await foodSourceSyncService.startFoodSourceSync(
        req.userId,
        {
          foodIds: parsed.data.food_ids,
          updateDiaryEntries: parsed.data.update_diary_entries,
          syncDiaryPhotos: parsed.data.sync_diary_photos,
        }
      );
      const status = result.already_active ? 200 : 202;
      res.status(status).json(result);
    } catch (error) {
      if (errorStatus(error) === 400) {
        return res.status(400).json({ error: (error as Error).message });
      }
      next(error);
    }
  }
);

/**
 * @swagger
 * /foods/source-sync/active:
 *   get:
 *     summary: Get the owner's active food source sync job
 *     tags: [Nutrition & Meals]
 *     description: >
 *       Returns the queued or running sync job for the profile owner, or null
 *       when none is active. Owner-only; delegated profiles receive 403.
 *     responses:
 *       200:
 *         description: The active sync job, or null.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ActiveFoodSourceSyncResponse'
 *       403:
 *         description: Only the profile owner can read sync jobs.
 *       429:
 *         description: Rate limit exceeded.
 */
// codeql[js/missing-rate-limiting] enforceSyncReadRateLimit (createUserRateLimiter) bounds per-user sync status reads; CodeQL only recognizes express-rate-limit.
router.get(
  '/active',
  enforceSyncReadRateLimit,
  // codeql[js/missing-rate-limiting] enforceSyncReadRateLimit above bounds per-user sync status reads.
  async (req, res, next) => {
    try {
      const result = await foodSourceSyncService.getActiveFoodSourceSync(
        req.userId
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @swagger
 * /foods/source-sync/{jobId}:
 *   get:
 *     summary: Get a food source sync job and its item results
 *     tags: [Nutrition & Meals]
 *     description: >
 *       Returns one sync job owned by the profile owner, including per-food
 *       outcomes. Owner-only; delegated profiles receive 403.
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The sync job ID.
 *     responses:
 *       200:
 *         description: The sync job with its items.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FoodSourceSyncJobResponse'
 *       403:
 *         description: Only the profile owner can read sync jobs.
 *       404:
 *         description: Sync job not found.
 *       429:
 *         description: Rate limit exceeded.
 */
// codeql[js/missing-rate-limiting] enforceSyncReadRateLimit (createUserRateLimiter) bounds per-user sync status reads; CodeQL only recognizes express-rate-limit.
router.get(
  '/:jobId',
  enforceSyncReadRateLimit,
  // codeql[js/missing-rate-limiting] enforceSyncReadRateLimit above bounds per-user sync status reads.
  async (req, res, next) => {
    if (!isValidJobId(req.params.jobId)) {
      return res.status(404).json({ error: 'Food source sync job not found.' });
    }
    try {
      const result = await foodSourceSyncService.getFoodSourceSyncJob(
        req.userId,
        req.params.jobId
      );
      res.status(200).json(result);
    } catch (error) {
      if (errorStatus(error) === 404) {
        return res.status(404).json({ error: (error as Error).message });
      }
      next(error);
    }
  }
);

/**
 * @swagger
 * /foods/source-sync/{jobId}/cancel:
 *   post:
 *     summary: Request cancellation of a food source sync job
 *     tags: [Nutrition & Meals]
 *     description: >
 *       Marks a queued or running sync job for cancellation and stops pending
 *       items. Owner-only; delegated profiles receive 403.
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The sync job ID.
 *     responses:
 *       200:
 *         description: The sync job with cancellation requested.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FoodSourceSyncJobResponse'
 *       403:
 *         description: Only the profile owner can cancel sync jobs.
 *       404:
 *         description: Sync job not found.
 *       429:
 *         description: Rate limit exceeded.
 */
// codeql[js/missing-rate-limiting] enforceSyncCancelRateLimit (createUserRateLimiter) bounds per-user sync cancels; CodeQL only recognizes express-rate-limit.
router.post(
  '/:jobId/cancel',
  enforceSyncCancelRateLimit,
  // codeql[js/missing-rate-limiting] enforceSyncCancelRateLimit above bounds per-user sync cancels.
  async (req, res, next) => {
    if (!isValidJobId(req.params.jobId)) {
      return res.status(404).json({ error: 'Food source sync job not found.' });
    }
    try {
      const result = await foodSourceSyncService.cancelFoodSourceSync(
        req.userId,
        req.params.jobId
      );
      res.status(200).json(result);
    } catch (error) {
      if (errorStatus(error) === 404) {
        return res.status(404).json({ error: (error as Error).message });
      }
      next(error);
    }
  }
);

export default router;
