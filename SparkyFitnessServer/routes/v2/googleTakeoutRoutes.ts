import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { demoGuard } from '../../middleware/demoGuardMiddleware.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import { getClientIp } from '../../utils/clientIp.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import { canAccessUserData } from '../../utils/permissionUtils.js';
import {
  googleTakeoutPreviewRequestSchema,
  googleTakeoutImportRequestSchema,
  type GoogleTakeoutCategory,
} from '@workspace/shared';
import {
  previewGoogleTakeout,
  executeGoogleTakeoutImport,
} from '../../services/googleTakeoutIngestionService.js';
import { ValidationError } from '../../utils/errors.js';

// The web importer sends one preview and one import request per 7.5 MB batch, so
// a 12-year archive needs about 300 requests in one run.
export const GOOGLE_TAKEOUT_RATE_LIMIT_MAX = 600;
export const GOOGLE_TAKEOUT_IP_RATE_LIMIT_MAX = 1200;
export const GOOGLE_TAKEOUT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

const googleTakeoutIpRateLimiter = rateLimit({
  windowMs: GOOGLE_TAKEOUT_RATE_LIMIT_WINDOW_MS,
  limit: GOOGLE_TAKEOUT_IP_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});

export const googleTakeoutRateLimiter = createUserRateLimiter(
  GOOGLE_TAKEOUT_RATE_LIMIT_MAX,
  GOOGLE_TAKEOUT_RATE_LIMIT_WINDOW_MS
);

const DIARY_CATEGORIES = new Set<GoogleTakeoutCategory>([
  'workouts',
  'hydration',
]);
const CHECKIN_CATEGORIES = new Set<GoogleTakeoutCategory>([
  'steps',
  'measurements',
  'sleep',
  'heart_rate',
  'calories',
]);

function runMiddleware(
  middleware: express.RequestHandler,
  req: Request,
  res: Response
): Promise<void> {
  return new Promise((resolve, reject) => {
    middleware(req, res, (err?: unknown) => {
      if (err) reject(err);
      else if (res.headersSent) resolve();
      else resolve();
    });
  });
}

const router = express.Router();

router.use(googleTakeoutIpRateLimiter);
router.use(authenticate);
router.use(demoGuard);
router.use(onBehalfOfMiddleware);
router.use((req: Request, res: Response, next: NextFunction) => {
  const actorId = (req.originalUserId ||
    req.authenticatedUserId ||
    req.userId) as string;
  const retryAfter = googleTakeoutRateLimiter.hit(actorId);
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({
      error: 'Too many Google Takeout import requests. Try again shortly.',
    });
  }
  next();
});

function actingUsers(req: Request) {
  const targetUserId = req.userId as string;
  const authenticatedUserId = (req.originalUserId ||
    req.authenticatedUserId ||
    req.userId) as string;
  return { targetUserId, authenticatedUserId };
}

/**
 * @swagger
 * /v2/google-takeout/preview:
 *   post:
 *     summary: Preview Google Fit / Google Health Takeout files
 *     tags: [Google Takeout]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [files]
 *             properties:
 *               files:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [path, content]
 *                   properties:
 *                     path: { type: string }
 *                     content: { type: string }
 *     responses:
 *       200:
 *         description: Recognized formats, date span, and per-category counts
 *       400:
 *         description: Validation error
 *       403:
 *         description: Missing checkin or diary permission
 *       429:
 *         description: Rate limit exceeded
 */
router.post(
  '/preview',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = googleTakeoutPreviewRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Invalid preview request'
        );
      }
      const { targetUserId, authenticatedUserId } = actingUsers(req);
      const [hasCheckin, hasDiary] = await Promise.all([
        canAccessUserData(targetUserId, 'checkin', authenticatedUserId),
        canAccessUserData(targetUserId, 'diary', authenticatedUserId),
      ]);
      if (!hasCheckin && !hasDiary) {
        res.status(403).json({
          error:
            'Forbidden: You do not have permission to preview Takeout data.',
        });
        return;
      }
      const tz = await loadUserTimezone(targetUserId);
      const preview = previewGoogleTakeout(parsed.data.files, tz);
      res.status(200).json(preview);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @swagger
 * /v2/google-takeout/import:
 *   post:
 *     summary: Import normalized Google Fit / Google Health Takeout records
 *     tags: [Google Takeout]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [files, categories]
 *             properties:
 *               files:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [path, content]
 *                   properties:
 *                     path: { type: string }
 *                     content: { type: string }
 *               categories:
 *                 type: array
 *                 items:
 *                   type: string
 *                   enum: [steps, measurements, sleep, workouts, heart_rate, hydration, calories]
 *               conflictPolicy:
 *                 type: string
 *                 enum: [skip_existing, overwrite_takeout]
 *                 default: skip_existing
 *               startDate:
 *                 type: string
 *                 format: date
 *               endDate:
 *                 type: string
 *                 format: date
 *     responses:
 *       200:
 *         description: Per-category imported/skipped counts and non-fatal errors
 *       400:
 *         description: Validation error
 *       403:
 *         description: Missing permission for one or more selected categories
 *       429:
 *         description: Rate limit exceeded
 */
router.post(
  '/import',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = googleTakeoutImportRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Invalid import request'
        );
      }

      const needsDiary = parsed.data.categories.some((c) =>
        DIARY_CATEGORIES.has(c)
      );
      const needsCheckin = parsed.data.categories.some((c) =>
        CHECKIN_CATEGORIES.has(c)
      );
      if (needsDiary) {
        await runMiddleware(checkPermissionMiddleware('diary'), req, res);
        if (res.headersSent) return;
      }
      if (needsCheckin) {
        await runMiddleware(checkPermissionMiddleware('checkin'), req, res);
        if (res.headersSent) return;
      }

      const { targetUserId, authenticatedUserId } = actingUsers(req);
      const tz = await loadUserTimezone(targetUserId);
      const result = await executeGoogleTakeoutImport(
        targetUserId,
        parsed.data,
        tz,
        authenticatedUserId
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);

export default router;
