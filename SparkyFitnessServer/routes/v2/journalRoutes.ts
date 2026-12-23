import express, { RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod/v4';
import {
  CreateJournalEntryRequestSchema,
  JournalEntriesQuerySchema,
  JournalPromptsSchema,
  JournalStatsQuerySchema,
  UpdateJournalEntryRequestSchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import checkInPhotoUpload, {
  getImageExtension,
} from '../../middleware/checkInPhotoUpload.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import { getClientIp } from '../../utils/clientIp.js';
import { log } from '../../config/logging.js';
import journalService from '../../services/journalService.js';

const router = express.Router();
// Global per-IP cap in front of authentication so unauthenticated traffic
// cannot hammer auth lookups; keyed by getClientIp so multi-proxy deployments
// still get a real per-client budget. The per-user limiter below remains the
// real cap for authenticated callers.
const journalIpRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
const journalRateLimiter = createUserRateLimiter(120, 60_000);
const requireSelfJournal = createRequireSelfActor({
  action: 'accessing the private journal',
  message: 'Journal is private. It is only available on your own account.',
});

const enforceJournalRateLimit: express.RequestHandler = (req, res, next) => {
  const retryAfter = journalRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many journal requests. Please try again shortly.',
    });
    return;
  }
  next();
};

// Journal is personal and owner-only. A switched or delegated context is
// refused outright; it does not follow diary or report permissions.
// The Express limiter above guards authentication; enforceJournalRateLimit
// below bounds per-user requests.
router.use(journalIpRateLimiter);
router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(requireSelfJournal);
router.use(enforceJournalRateLimit);

const JournalEntryIdParamSchema = z.object({ id: z.string().uuid() });

const optionalDimensionSchema = z.preprocess(
  (value) => (value === '' || value === undefined ? undefined : value),
  z.coerce.number().int().min(1).max(20000).optional()
);

const JournalPhotoUploadFieldsSchema = z
  .object({
    width: optionalDimensionSchema,
    height: optionalDimensionSchema,
    caption: z
      .preprocess(
        (value) => (value === '' || value === undefined ? undefined : value),
        z.string().trim().max(200).optional()
      )
      .optional(),
  })
  .strict();

function errorStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}

function parseEntryParam(params: unknown) {
  return JournalEntryIdParamSchema.safeParse(params);
}

/**
 * @swagger
 * /v2/journal:
 *   get:
 *     summary: List journal notes
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 */
router.get('/', async (req, res, next) => {
  try {
    const parsed = JournalEntriesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query parameters',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const result = await journalService.getJournalEntries(
      req.userId,
      authenticatedUserId,
      parsed.data
    );
    res.json(result);
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/journal/stats:
 *   get:
 *     summary: Journal totals, streak, entry types, tags and the last 30 days
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 */
router.get('/prompts', async (req, res, next) => {
  try {
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const prompts = await journalService.getJournalPrompts(
      req.userId,
      authenticatedUserId
    );
    res.json({ prompts });
  } catch (error) {
    next(error);
  }
});

router.put('/prompts', async (req, res, next) => {
  try {
    const parsed = JournalPromptsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid reflection prompts',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const prompts = await journalService.updateJournalPrompts(
      req.userId,
      parsed.data.prompts
    );
    res.json({ prompts });
  } catch (error) {
    next(error);
  }
});

router.get('/stats', async (req, res, next) => {
  try {
    const parsed = JournalStatsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query parameters',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const stats = await journalService.getJournalStats(
      req.userId,
      authenticatedUserId,
      parsed.data.today
    );
    res.json(stats);
  } catch (error) {
    next(error);
  }
});

const handlePhotoUpload: RequestHandler = (req, res, next) => {
  checkInPhotoUpload.single('photo')(req, res, (error: unknown) => {
    if (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid photo upload.',
      });
      return;
    }
    next();
  });
};

/**
 * @swagger
 * /v2/journal/photos:
 *   post:
 *     summary: Upload a picture (jpeg, png, gif or webp, up to 10 MB) for a journal note
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 */
router.post('/photos', handlePhotoUpload, async (req, res, next) => {
  try {
    const file = (req as unknown as { file?: { buffer: Buffer } }).file;
    if (!file) {
      res.status(400).json({ error: 'No photo file provided' });
      return;
    }
    const extension = getImageExtension(file.buffer);
    if (!extension) {
      res.status(400).json({
        error: 'Uploaded file is not a valid image (jpeg, png, gif, webp)',
      });
      return;
    }
    const parsed = JournalPhotoUploadFieldsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid photo details',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const photo = await journalService.uploadJournalPhoto(
      req.userId,
      authenticatedUserId,
      extension,
      file.buffer,
      parsed.data.width ?? null,
      parsed.data.height ?? null,
      parsed.data.caption ?? null
    );
    res.status(201).json(photo);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/journal/photos/file/{id}:
 *   get:
 *     summary: Serve a journal picture (authenticated, owner only)
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 */
router.get('/photos/file/:id', async (req, res, next) => {
  try {
    const parsed = parseEntryParam(req.params);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid journal photo id',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const absolutePath = await journalService.getJournalPhotoFile(
      req.userId,
      parsed.data.id,
      authenticatedUserId
    );
    if (!absolutePath) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(absolutePath, (err) => {
      if (err) {
        log('error', 'Failed to stream journal photo', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to serve journal photo' });
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

router.delete('/photos/:id', async (req, res, next) => {
  try {
    const parsed = parseEntryParam(req.params);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid journal photo id',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const deleted = await journalService.deleteJournalPhoto(
      req.userId,
      authenticatedUserId,
      parsed.data.id
    );
    if (!deleted) {
      res.status(404).json({ error: 'Journal photo not found.' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/journal:
 *   post:
 *     summary: Create a journal note
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 */
router.post('/', async (req, res, next) => {
  try {
    const parsed = CreateJournalEntryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    if (parsed.data.client_id) {
      const stored = await journalService.findReplayedJournalEntry(
        req.userId,
        authenticatedUserId,
        parsed.data.client_id
      );
      if (stored) return res.status(200).json(stored);
    }
    const entry = await journalService.createJournalEntry(
      req.userId,
      authenticatedUserId,
      parsed.data
    );
    res.status(201).json(entry);
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/journal/{id}:
 *   patch:
 *     summary: Update a journal note
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 */
router.patch('/:id', async (req, res, next) => {
  try {
    const parsedParam = parseEntryParam(req.params);
    if (!parsedParam.success) {
      return res.status(400).json({
        error: 'Invalid journal entry id',
        details: parsedParam.error.flatten().fieldErrors,
      });
    }
    const parsedBody = UpdateJournalEntryRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsedBody.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const updated = await journalService.updateJournalEntry(
      req.userId,
      authenticatedUserId,
      parsedParam.data.id,
      parsedBody.data
    );
    if (!updated) {
      return res.status(404).json({ error: 'Journal entry not found.' });
    }
    res.json(updated);
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/journal/{id}:
 *   delete:
 *     summary: Delete a journal note
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const parsedParam = parseEntryParam(req.params);
    if (!parsedParam.success) {
      return res.status(400).json({
        error: 'Invalid journal entry id',
        details: parsedParam.error.flatten().fieldErrors,
      });
    }
    const authenticatedUserId = req.authenticatedUserId || req.userId;
    const deleted = await journalService.deleteJournalEntry(
      req.userId,
      authenticatedUserId,
      parsedParam.data.id
    );
    if (!deleted) {
      return res.status(404).json({ error: 'Journal entry not found.' });
    }
    res.json({ success: true, message: 'Journal entry deleted successfully' });
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

export default router;
