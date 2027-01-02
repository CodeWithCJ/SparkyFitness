import express from 'express';
import {
  copyMealPlannerBodySchema,
  createMealPlannerEntryBodySchema,
  fillMealPlannerBodySchema,
  mealPlannerDayBodySchema,
  mealPlannerRangeQuerySchema,
  mealPlannerShoppingBodySchema,
  updateMealPlannerEntryBodySchema,
} from '@workspace/shared';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import { ShoppingListFullError } from '../../models/shoppingListRepository.js';
import {
  MealPlannerError,
  addPlannerLines,
  copyPlannerDays,
  deletePlannerLine,
  fillFromRepeatingPlan,
  listPlanner,
  logPlannerDay,
  logPlannerLine,
  shopForPlannerRange,
  updatePlannerLine,
} from '../../services/mealPlannerService.js';

/**
 * The dated meal planner: meals, foods and notes placed on any date and meal
 * type, separate from the repeating meal plans. Diary permission, like the
 * diary the lines are logged into; adding to the shopping list is owner-only.
 */
const router = express.Router();

router.use(checkPermissionMiddleware('diary'));

function invalid(res: express.Response, details: unknown) {
  return res.status(400).json({ error: 'Invalid request', details });
}

function plannerError(
  error: unknown,
  res: express.Response,
  next: express.NextFunction
) {
  if (error instanceof MealPlannerError) {
    return res
      .status(error.status)
      .json({ error: error.message, code: error.code });
  }
  if (error instanceof ShoppingListFullError) {
    return res
      .status(409)
      .json({ error: 'The shopping list is full.', code: 'LIST_FULL' });
  }
  return next(error);
}

const actor = (req: express.Request) => req.authenticatedUserId ?? req.userId;

/**
 * @swagger
 * /v2/meal-planner:
 *   get:
 *     summary: Get planned lines for a date range
 *     description: Meals, foods and notes placed from start to end (at most 62 days), each with its planned energy and macros and whether it was logged.
 *     tags: [Nutrition & Meals]
 *     parameters:
 *       - { in: query, name: start, required: true, schema: { type: string, format: date } }
 *       - { in: query, name: end, required: true, schema: { type: string, format: date } }
 *     responses:
 *       200:
 *         description: "{ entries }"
 *       400:
 *         description: Bad range.
 */
router.get('/', async (req, res, next) => {
  const parsed = mealPlannerRangeQuerySchema.safeParse(req.query);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.json({
      entries: await listPlanner(
        req.userId,
        parsed.data.start,
        parsed.data.end,
        req.authenticatedUserId
      ),
    });
  } catch (error) {
    plannerError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/meal-planner/entries:
 *   post:
 *     summary: Plan a meal, food or note on a date
 *     tags: [Nutrition & Meals]
 *     responses:
 *       201:
 *         description: The planned line.
 *       404:
 *         description: The meal or food is not available (code TARGET_NOT_FOUND).
 */
router.post('/entries', async (req, res, next) => {
  const parsed = createMealPlannerEntryBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    const [entry] = await addPlannerLines(
      req.userId,
      [parsed.data],
      req.authenticatedUserId
    );
    res.status(201).json(entry);
  } catch (error) {
    plannerError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/meal-planner/entries/{id}:
 *   patch:
 *     summary: Move a planned line or change its amount or note
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: The line.
 *       404:
 *         description: No such line (code ENTRY_NOT_FOUND).
 *   delete:
 *     summary: Remove a planned line
 *     description: A diary entry it was logged as stays in the diary.
 *     tags: [Nutrition & Meals]
 *     responses:
 *       204:
 *         description: Removed.
 */
router.patch('/entries/:id', async (req, res, next) => {
  const parsed = updateMealPlannerEntryBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.json(
      await updatePlannerLine(
        req.userId,
        req.params.id,
        parsed.data,
        req.authenticatedUserId
      )
    );
  } catch (error) {
    plannerError(error, res, next);
  }
});

router.delete('/entries/:id', async (req, res, next) => {
  try {
    await deletePlannerLine(req.userId, req.params.id, req.authenticatedUserId);
    res.status(204).end();
  } catch (error) {
    plannerError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/meal-planner/entries/{id}/log:
 *   post:
 *     summary: Log a planned meal or food to the diary on its date
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: The line, now logged.
 *       400:
 *         description: A note (code NOTE_NOT_LOGGABLE).
 *       409:
 *         description: >
 *           Already logged (code ALREADY_LOGGED), or the line was changed while
 *           it was being logged (code PLAN_CHANGED). Nothing was written.
 */
router.post('/entries/:id/log', async (req, res, next) => {
  try {
    res.json(await logPlannerLine(req.userId, actor(req), req.params.id));
  } catch (error) {
    plannerError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/meal-planner/log-day:
 *   post:
 *     summary: Log every planned meal and food of a date not yet logged
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: "{ logged, skipped }"
 */
router.post('/log-day', async (req, res, next) => {
  const parsed = mealPlannerDayBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.json(await logPlannerDay(req.userId, actor(req), parsed.data.date));
  } catch (error) {
    plannerError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/meal-planner/copy:
 *   post:
 *     summary: Copy planned lines from one span of days to another
 *     description: Copies are plans again, not logged.
 *     tags: [Nutrition & Meals]
 *     responses:
 *       201:
 *         description: "{ entries } (the copies)"
 */
router.post('/copy', async (req, res, next) => {
  const parsed = copyMealPlannerBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.status(201).json({
      entries: await copyPlannerDays(
        req.userId,
        parsed.data.from_start,
        parsed.data.to_start,
        parsed.data.days,
        req.authenticatedUserId
      ),
    });
  } catch (error) {
    plannerError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/meal-planner/fill:
 *   post:
 *     summary: Place a repeating plan's weekdays on a range of dates
 *     tags: [Nutrition & Meals]
 *     responses:
 *       201:
 *         description: "{ entries } (the lines added)"
 *       404:
 *         description: Not this person's repeating plan (code TEMPLATE_NOT_FOUND).
 */
router.post('/fill', async (req, res, next) => {
  const parsed = fillMealPlannerBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.status(201).json({
      entries: await fillFromRepeatingPlan(
        req.userId,
        parsed.data.template_id,
        parsed.data.start,
        parsed.data.end,
        req.authenticatedUserId
      ),
    });
  } catch (error) {
    plannerError(error, res, next);
  }
});

/**
 * @swagger
 * /v2/meal-planner/shopping-list:
 *   post:
 *     summary: Add a date range's planned meals and foods to the shopping list
 *     description: Owner-only, like the shopping list.
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: "The shopping list after the add: { items }"
 */
router.post('/shopping-list', requireSelfActor, async (req, res, next) => {
  const parsed = mealPlannerShoppingBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.json({
      items: await shopForPlannerRange(
        req.userId,
        parsed.data.start,
        parsed.data.end
      ),
    });
  } catch (error) {
    plannerError(error, res, next);
  }
});

export default router;
