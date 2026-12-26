import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { demoGuard } from '../../middleware/demoGuardMiddleware.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import {
  googleTakeoutPreviewRequestSchema,
  googleTakeoutImportRequestSchema,
} from '@workspace/shared';
import {
  previewGoogleTakeout,
  executeGoogleTakeoutImport,
} from '../../services/googleTakeoutIngestionService.js';
import { ValidationError } from '../../utils/errors.js';

export const GOOGLE_TAKEOUT_RATE_LIMIT_MAX = 20;
export const GOOGLE_TAKEOUT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const googleTakeoutRateLimiter = createUserRateLimiter(
  GOOGLE_TAKEOUT_RATE_LIMIT_MAX,
  GOOGLE_TAKEOUT_RATE_LIMIT_WINDOW_MS
);

const router = express.Router();

router.use(authenticate);
router.use(demoGuard);
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('checkin'));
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
      const tz = await loadUserTimezone(req.userId);
      const preview = previewGoogleTakeout(parsed.data.files, tz);
      res.status(200).json(preview);
    } catch (error) {
      next(error);
    }
  }
);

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
