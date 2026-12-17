import express from 'express';
import { z } from 'zod/v4';
import {
  CreateJournalEntryRequestSchema,
  JournalEntriesQuerySchema,
  UpdateJournalEntryRequestSchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import journalService from '../../services/journalService.js';

const router = express.Router();
const journalRateLimiter = createUserRateLimiter(120, 60_000);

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

// codeql[js/missing-rate-limiting] enforceJournalRateLimit (createUserRateLimiter) bounds per-user requests; CodeQL only recognizes express-rate-limit.
router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('diary'));
router.use(enforceJournalRateLimit);

const JournalEntryIdParamSchema = z.object({ id: z.string().uuid() });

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
 *     parameters:
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: category
 *         schema:
 *           type: string
 *           enum: [diet, weight, exercise, general]
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Journal entries, newest first
 *       400:
 *         description: Invalid query parameters or reversed date range
 *       403:
 *         description: Missing diary permission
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
 * /v2/journal:
 *   post:
 *     summary: Create a journal note
 *     tags: [Diary]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [entry_date, entry_text]
 *             properties:
 *               entry_date:
 *                 type: string
 *                 format: date
 *               category:
 *                 type: string
 *                 enum: [diet, weight, exercise, general]
 *               entry_text:
 *                 type: string
 *     responses:
 *       201:
 *         description: Created journal note
 *       400:
 *         description: Invalid request body
 *       403:
 *         description: Missing diary permission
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
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               entry_date:
 *                 type: string
 *                 format: date
 *               category:
 *                 type: string
 *                 enum: [diet, weight, exercise, general]
 *               entry_text:
 *                 type: string
 *     responses:
 *       200:
 *         description: Updated journal note
 *       400:
 *         description: Invalid request
 *       403:
 *         description: Missing diary permission
 *       404:
 *         description: Journal note not found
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
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Journal note deleted
 *       400:
 *         description: Invalid journal entry id
 *       403:
 *         description: Missing diary permission
 *       404:
 *         description: Journal note not found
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
