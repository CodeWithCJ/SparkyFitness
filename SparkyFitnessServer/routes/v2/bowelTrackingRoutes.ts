import express from 'express';
import {
  bowelContextQuerySchema,
  bowelHistoryQuerySchema,
  createBowelMovementBodySchema,
  daysBetween,
  isDayString,
  markNoBowelMovementBodySchema,
  updateBowelMovementBodySchema,
} from '@workspace/shared';
import { z } from 'zod';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import bowelTrackingService, {
  MAX_HISTORY_DAYS,
} from '../../services/bowelTrackingService.js';

const router = express.Router();

// Copying old symptom entries is the owner's own choice.
const requireOwnImport = createRequireSelfActor({
  action: 'a bowel tracking import',
  message: 'Forbidden: only the account owner can import their entries.',
});

// The same permission as symptoms: this data was logged as symptoms before, so
// check-in access must not reveal it.
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('symptoms'));

const idSchema = z.string().uuid();

function actors(req: express.Request): {
  userId: string;
  actingUserId: string;
} {
  const userId = req.userId;
  return { userId, actingUserId: req.authenticatedUserId || userId };
}

/** `date`, or `startDate` and `endDate`; null when they are not a valid range. */
function readRange(
  query: express.Request['query']
): { startDate: string; endDate: string } | null {
  const parsed = bowelHistoryQuerySchema.safeParse(
    query.date ? { startDate: query.date, endDate: query.date } : query
  );
  if (!parsed.success) return null;
  const { startDate, endDate } = parsed.data;
  if (!isDayString(startDate) || !isDayString(endDate)) return null;
  const length = daysBetween(startDate, endDate) + 1;
  if (length < 1 || length > MAX_HISTORY_DAYS) return null;
  return { startDate, endDate };
}

const RANGE_ERROR = `Send date, or startDate and endDate, as YYYY-MM-DD covering at most ${MAX_HISTORY_DAYS} days`;

/**
 * @swagger
 * /v2/bowel-tracking/day-summary:
 *   get:
 *     summary: One day's movements, the last one, the seven days ending on it and any "no movement" mark
 *     tags: [Check-In]
 *     parameters:
 *       - in: query
 *         name: date
 *         required: true
 *         schema: { type: string, format: date }
 *     responses:
 *       200: { description: The day summary }
 *       400: { description: Invalid date }
 */
router.get('/day-summary', async (req, res, next) => {
  try {
    const date = String(req.query.date ?? '');
    if (!isDayString(date)) {
      return res
        .status(400)
        .json({ error: 'date query parameter must be YYYY-MM-DD' });
    }
    const { userId, actingUserId } = actors(req);
    res.json(
      await bowelTrackingService.getDaySummary(userId, actingUserId, date)
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/bowel-tracking/history:
 *   get:
 *     summary: Per-day counts, movements and summary numbers for a range (up to 366 days)
 *     tags: [Check-In]
 *     parameters:
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: string, format: date }
 *     responses:
 *       200: { description: The history }
 *       400: { description: Invalid range }
 */
router.get('/history', async (req, res, next) => {
  try {
    const range = readRange(req.query);
    if (!range) return res.status(400).json({ error: RANGE_ERROR });
    const { userId, actingUserId } = actors(req);
    res.json(
      await bowelTrackingService.getHistory(
        userId,
        actingUserId,
        range.startDate,
        range.endDate
      )
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/bowel-tracking/context:
 *   get:
 *     summary: What else was logged around each movement (food, water, fibre, sleep, medication)
 *     tags: [Check-In]
 *     parameters:
 *       - in: query
 *         name: ids
 *         required: true
 *         schema: { type: string, description: Comma-separated movement ids }
 *     responses:
 *       200: { description: One context per movement }
 *       400: { description: Invalid ids }
 */
router.get('/context', async (req, res, next) => {
  try {
    const parsed = bowelContextQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: 'ids must be movement ids' });
    }
    const { userId, actingUserId } = actors(req);
    res.json(
      await bowelTrackingService.getContext(
        userId,
        actingUserId,
        parsed.data.ids
      )
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/bowel-tracking/entries:
 *   get:
 *     summary: Movements of one day or a range, newest first
 *     tags: [Check-In]
 *     responses:
 *       200: { description: The movements }
 *       400: { description: Invalid date or range }
 *   post:
 *     summary: Log a bowel movement; a repeated client_id returns the saved one
 *     tags: [Check-In]
 *     responses:
 *       200: { description: The movement already saved for this client_id }
 *       201: { description: The saved movement }
 *       400: { description: Invalid body }
 */
router.get('/entries', async (req, res, next) => {
  try {
    const range = readRange(req.query);
    if (!range) return res.status(400).json({ error: RANGE_ERROR });
    const { userId, actingUserId } = actors(req);
    res.json(
      await bowelTrackingService.getMovements(
        userId,
        actingUserId,
        range.startDate,
        range.endDate
      )
    );
  } catch (error) {
    next(error);
  }
});

router.post('/entries', async (req, res, next) => {
  try {
    const parsed = createBowelMovementBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    const { userId, actingUserId } = actors(req);
    const { row, created } = await bowelTrackingService.createMovement(
      userId,
      actingUserId,
      parsed.data
    );
    res.status(created ? 201 : 200).json(row);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/bowel-tracking/entries/{id}:
 *   put:
 *     summary: Change a movement; fields sent replace the stored ones
 *     tags: [Check-In]
 *     responses:
 *       200: { description: The updated movement }
 *       400: { description: Invalid body }
 *       404: { description: Not found }
 *   delete:
 *     summary: Delete a movement
 *     tags: [Check-In]
 *     responses:
 *       200: { description: Deleted }
 *       404: { description: Not found }
 */
router.put('/entries/:id', async (req, res, next) => {
  try {
    const id = idSchema.safeParse(req.params.id);
    const parsed = updateBowelMovementBodySchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: 'Invalid request' });
    }
    const { userId, actingUserId } = actors(req);
    const updated = await bowelTrackingService.updateMovement(
      userId,
      actingUserId,
      id.data,
      parsed.data
    );
    if (!updated) {
      return res.status(404).json({ error: 'Bowel movement not found' });
    }
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

router.delete('/entries/:id', async (req, res, next) => {
  try {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      return res.status(400).json({ error: 'Invalid request' });
    }
    const { userId, actingUserId } = actors(req);
    const deleted = await bowelTrackingService.deleteMovement(
      userId,
      actingUserId,
      id.data
    );
    if (!deleted) {
      return res.status(404).json({ error: 'Bowel movement not found' });
    }
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/bowel-tracking/no-movement:
 *   post:
 *     summary: Mark a day as having no bowel movement
 *     tags: [Check-In]
 *     responses:
 *       200: { description: Marked }
 *       400: { description: Invalid body }
 *       409: { description: The day already has a movement }
 * /v2/bowel-tracking/no-movement/{date}:
 *   delete:
 *     summary: Remove the "no movement" mark from a day
 *     tags: [Check-In]
 *     responses:
 *       200: { description: Removed }
 */
router.post('/no-movement', async (req, res, next) => {
  try {
    const parsed = markNoBowelMovementBodySchema.safeParse(req.body);
    if (!parsed.success || !isDayString(parsed.data.entry_date)) {
      return res.status(400).json({ error: 'entry_date must be YYYY-MM-DD' });
    }
    const { userId, actingUserId } = actors(req);
    const marked = await bowelTrackingService.markNoMovement(
      userId,
      actingUserId,
      parsed.data.entry_date
    );
    if (!marked) {
      return res
        .status(409)
        .json({ error: 'A movement is already logged for this day' });
    }
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

router.delete('/no-movement/:date', async (req, res, next) => {
  try {
    if (!isDayString(req.params.date)) {
      return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
    }
    const { userId, actingUserId } = actors(req);
    await bowelTrackingService.unmarkNoMovement(
      userId,
      actingUserId,
      req.params.date
    );
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/bowel-tracking/import:
 *   get:
 *     summary: How many old symptom entries with a Bristol type can be copied (owner only)
 *     tags: [Check-In]
 *     responses:
 *       200: { description: The count }
 *       403: { description: Acting for another account }
 *   post:
 *     summary: Copy them; the symptom entries stay, and repeating it adds nothing (owner only)
 *     tags: [Check-In]
 *     responses:
 *       200: { description: The number copied }
 *       403: { description: Acting for another account }
 */
router.get('/import', requireOwnImport, async (req, res, next) => {
  try {
    res.json({
      available: await bowelTrackingService.countImportable(req.userId),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/import', requireOwnImport, async (req, res, next) => {
  try {
    res.json({
      imported: await bowelTrackingService.importFromSymptoms(req.userId),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
