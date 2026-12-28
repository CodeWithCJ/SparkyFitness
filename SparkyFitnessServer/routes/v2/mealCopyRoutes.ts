import express from 'express';
import type { MealCopyRequest } from '@workspace/shared';
import { mealCopyRequestSchema } from '../../schemas/foodSchemas.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import {
  assertMealCopyOwner,
  createOrReplayMealCopy,
} from '../../services/mealCopyService.js';
import { clearUserTdeeCache } from '../../services/AdaptiveTdeeService.js';

const router = express.Router();
const requireDiary = checkPermissionMiddleware('diary');
type CopyResponse = express.Response<unknown, { mealCopy: MealCopyRequest }>;

/**
 * @swagger
 * /v2/meal-copies/capabilities:
 *   get:
 *     summary: Check for atomic diary copies before choosing a write endpoint
 *     tags: [Food Entries]
 *     responses:
 *       200:
 *         description: Atomic meal copies are supported. The entries flag enables individual diary rows.
 */
router.get('/capabilities', requireDiary, (_req, res) => {
  res.json({ atomic: true, entries: true });
});

/**
 * @swagger
 * /v2/meal-copies:
 *   post:
 *     summary: Copy selected diary rows, one meal to up to 31 dates, selected meals, or a whole day
 *     description: Use a new UUID for a new serving. Retry the original selection with its original UUID. Counts are selected rows for entries, destination meals otherwise.
 *     tags: [Food Entries]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [client_id, expectedOwnerId, kind, sourceDate]
 *             properties:
 *               client_id: { type: string, format: uuid }
 *               expectedOwnerId:
 *                 type: string
 *                 format: uuid
 *                 description: Diary owner shown when the copy was started. Keep this ID on retries.
 *               kind: { type: string, enum: [meal, day, entries] }
 *               sourceDate: { type: string, format: date }
 *             oneOf:
 *               - required: [sourceMealTypeId, targetMealTypeId, targetDates]
 *                 properties:
 *                   kind: { type: string, enum: [meal] }
 *                   sourceMealTypeId: { type: string, format: uuid }
 *                   targetMealTypeId: { type: string, format: uuid }
 *                   targetDates: { type: array, minItems: 1, maxItems: 31, uniqueItems: true, items: {type: string, format: date} }
 *                   useCurrentTime: { type: boolean, default: false, description: Single destination only }
 *                   copyTimezone: { type: string, description: Device time zone for current time }
 *               - required: [targetDate]
 *                 properties:
 *                   kind: { type: string, enum: [day] }
 *                   targetDate: { type: string, format: date }
 *                   mealTypeIds: { type: array, minItems: 1, maxItems: 100, uniqueItems: true, items: {type: string, format: uuid}, description: Omit to copy the whole day }
 *               - required: [targetDate, targetMealTypeId]
 *                 description: Select at least one standalone food or complete logged meal.
 *                 properties:
 *                   kind: { type: string, enum: [entries] }
 *                   targetDate: { type: string, format: date }
 *                   targetMealTypeId: { type: string, format: uuid }
 *                   foodEntryIds: { type: array, items: {type: string, format: uuid} }
 *                   loggedMealIds: { type: array, items: {type: string, format: uuid} }
 *                   useCurrentTime: { type: boolean, default: false }
 *                   copyTimezone: { type: string, description: Device time zone for current time }
 *     responses:
 *       201:
 *         description: Committed. Returns copied and skippedEmpty counts and replayed false.
 *       200:
 *         description: Already committed. Returns the original counts and replayed true.
 *       400:
 *         description: Invalid selection or date
 *       403:
 *         description: Diary access denied
 *       409:
 *         description: The active diary changed (DIARY_OWNER_CHANGED) or the selection changed or the UUID was used for another request.
 */
router.post(
  '/',
  (req, res: CopyResponse, next) => {
    const parsed = mealCopyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid meal copy request.' });
    }
    // A delegate can switch to a read-only diary. Report the switch before
    // checking write access, but never look up a receipt before authorization.
    assertMealCopyOwner(req.userId, parsed.data);
    res.locals.mealCopy = parsed.data;
    next();
  },
  requireDiary,
  async (req, res: CopyResponse) => {
    const result = await createOrReplayMealCopy(
      req.userId,
      req.originalUserId || req.authenticatedUserId || req.userId,
      res.locals.mealCopy
    );
    if (result.copied) clearUserTdeeCache(req.userId);
    return res.status(result.replayed ? 200 : 201).json(result);
  }
);

export default router;
