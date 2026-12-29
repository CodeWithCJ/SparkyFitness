import express from 'express';
import { promises as fsp } from 'fs';
import path from 'path';
import { authenticate } from '../middleware/authMiddleware.js';
import { resolveUploadPathWithinRoot } from '../utils/uploadsPath.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import mealService from '../services/mealService.js';
import { log } from '../config/logging.js';
import {
  uploadImages,
  applyImageOrder,
  finalizeUploadedImages,
  cleanupStagedImages,
  stagedFilesFrom,
  parseMultipartBody,
  removeOrphanedImages,
} from '../middleware/imageUpload.js';
const router = express.Router();
const mealUpdateRateLimiter = createUserRateLimiter(60, 60_000);
const mealCreateRateLimiter = createUserRateLimiter(60, 60_000);

const enforceMealCreateRateLimit: express.RequestHandler = (req, res, next) => {
  const retryAfter = mealCreateRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res
      .status(429)
      .json({ error: 'Too many meal creations. Please try again shortly.' });
    return;
  }
  next();
};

const enforceMealUpdateRateLimit: express.RequestHandler = (req, res, next) => {
  const retryAfter = mealUpdateRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res
      .status(429)
      .json({ error: 'Too many meal updates. Please try again shortly.' });
    return;
  }
  next();
};

/** Reads a meal payload from either a JSON body or a multipart form. */
function parseMealBody(req: unknown) {
  return parseMultipartBody(
    req,
    ['images', 'foods', 'tags', 'recipe_steps'],
    'mealData',
    ['tags', 'recipe_steps']
  ) as ReturnType<typeof parseMultipartBody> & {
    name: string;
    images?: string[];
  };
}
router.use(express.json());

function parseRecentMealsLimit(value: unknown) {
  const rawValue = Array.isArray(value) ? value[0] : value;
  const parsed =
    typeof rawValue === 'string' && /^\d+$/.test(rawValue)
      ? Number.parseInt(rawValue, 10)
      : NaN;

  if (!Number.isFinite(parsed)) return 3;
  return Math.min(20, Math.max(1, parsed));
}
// --- Meal Plan Routes ---
/**
 * @swagger
 * /meals/plan:
 *   post:
 *     summary: Create a new meal plan entry
 *     tags: [Nutrition & Meals]
 *     description: Creates a new meal plan entry for the authenticated user.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               meal_plan_template_id:
 *                 type: string
 *                 format: uuid
 *                 description: The ID of the meal plan template to use.
 *               plan_date:
 *                 type: string
 *                 format: date
 *                 description: The date for which the meal plan is created.
 *               meals:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     meal_type:
 *                       type: string
 *                       description: The type of meal (e.g., "Breakfast").
 *                     food_ids:
 *                       type: array
 *                       items:
 *                         type: string
 *                         format: uuid
 *                       description: List of food IDs included in this meal.
 *             required:
 *               - meal_plan_template_id
 *               - plan_date
 *               - meals
 *     responses:
 *       201:
 *         description: The meal plan entry was created successfully.
 *       400:
 *         description: Invalid request body.
 *       403:
 *         description: User does not have permission to create a meal plan entry.
 */
router.post('/plan', authenticate, async (req, res, next) => {
  try {
    const newMealPlanEntry = await mealService.createMealPlanEntry(
      req.userId,
      req.body
    );
    res.status(201).json(newMealPlanEntry);
  } catch (error) {
    log('error', 'Error creating meal plan entry:', error);
    next(error);
  }
});
/**
 * @swagger
 * /meals/plan:
 *   get:
 *     summary: Get meal plan entries for a specific date or date range
 *     tags: [Nutrition & Meals]
 *     description: Retrieves meal plan entries for the authenticated user within a specified date range.
 *     parameters:
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *         required: true
 *         description: The start date of the range (YYYY-MM-DD).
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *         required: true
 *         description: The end date of the range (YYYY-MM-DD).
 *     responses:
 *       200:
 *         description: A list of meal plan entries.
 *       400:
 *         description: startDate and endDate are required.
 *       403:
 *         description: User does not have permission to access this resource.
 */
router.get('/plan', authenticate, async (req, res, next) => {
  try {
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({
        error: 'startDate and endDate are required for meal plan retrieval.',
      });
    }
    const mealPlanEntries = await mealService.getMealPlanEntries(
      req.userId,
      startDate,
      endDate
    );
    res.status(200).json(mealPlanEntries);
  } catch (error) {
    log('error', 'Error getting meal plan entries:', error);
    next(error);
  }
});
/**
 * @swagger
 * /meals/plan/{id}:
 *   put:
 *     summary: Update a meal plan entry
 *     tags: [Nutrition & Meals]
 *     description: Updates an existing meal plan entry.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal plan entry to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               meal_plan_template_id:
 *                 type: string
 *                 format: uuid
 *                 description: The ID of the meal plan template to use.
 *               plan_date:
 *                 type: string
 *                 format: date
 *                 description: The date for which the meal plan is created.
 *               meals:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     meal_type:
 *                       type: string
 *                       description: The type of meal (e.g., "Breakfast").
 *                     food_ids:
 *                       type: array
 *                       items:
 *                         type: string
 *                         format: uuid
 *                       description: List of food IDs included in this meal.
 *             required:
 *               - meal_plan_template_id
 *               - plan_date
 *               - meals
 *     responses:
 *       200:
 *         description: The meal plan entry was updated successfully.
 *       403:
 *         description: User does not have permission to update this meal plan entry.
 *       404:
 *         description: Meal plan entry not found.
 */
router.put('/plan/:id', authenticate, async (req, res, next) => {
  try {
    const updatedMealPlanEntry = await mealService.updateMealPlanEntry(
      req.userId,
      req.params.id,
      req.body
    );
    res.status(200).json(updatedMealPlanEntry);
  } catch (error) {
    log('error', `Error updating meal plan entry ${req.params.id}:`, error);
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Meal plan entry not found or not authorized.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /meals/plan/{id}:
 *   delete:
 *     summary: Delete a meal plan entry
 *     tags: [Nutrition & Meals]
 *     description: Deletes a specific meal plan entry.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal plan entry to delete.
 *     responses:
 *       200:
 *         description: Meal plan entry deleted successfully.
 *       403:
 *         description: User does not have permission to delete this meal plan entry.
 *       404:
 *         description: Meal plan entry not found.
 */
router.delete('/plan/:id', authenticate, async (req, res, next) => {
  try {
    await mealService.deleteMealPlanEntry(req.userId, req.params.id);
    res.status(200).json({ message: 'Meal plan entry deleted successfully.' });
  } catch (error) {
    log('error', `Error deleting meal plan entry ${req.params.id}:`, error);
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Meal plan entry not found or not authorized.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
// --- Meal Template Routes ---
/**
 * @swagger
 * /meals:
 *   post:
 *     summary: Create a new meal template
 *     tags: [Nutrition & Meals]
 *     description: Creates a new meal template for the authenticated user.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 description: The name of the meal.
 *               description:
 *                 type: string
 *                 description: A description of the meal.
 *               is_public:
 *                 type: boolean
 *                 description: Whether the meal is publicly visible.
 *               serving_size:
 *                 type: number
 *                 description: Quantity of one serving in serving_unit (e.g. 250 for 250 ml). Forced to 1 when serving_unit is 'serving'.
 *               serving_unit:
 *                 type: string
 *                 description: Unit of measurement for one serving (e.g. ml, g, cup, serving).
 *               total_servings:
 *                 type: number
 *                 description: How many servings the recipe yields. Full recipe quantity = serving_size × total_servings.
 *               prep_minutes:
 *                 type: integer
 *                 nullable: true
 *                 description: Recipe preparation time in minutes (0 to 10080).
 *               cook_minutes:
 *                 type: integer
 *                 nullable: true
 *                 description: Recipe cooking time in minutes (0 to 10080).
 *               source_url:
 *                 type: string
 *                 nullable: true
 *                 description: The http(s) page the recipe came from.
 *               tags:
 *                 type: array
 *                 description: Free-text recipe tags (at most 30, trimmed, case-insensitive duplicates dropped).
 *                 items:
 *                   type: string
 *               recipe_steps:
 *                 type: array
 *                 description: Ordered instruction steps (at most 200).
 *                 items:
 *                   type: object
 *                   properties:
 *                     text:
 *                       type: string
 *                       description: The step, in markdown.
 *                     section:
 *                       type: string
 *                       nullable: true
 *                       description: Optional group heading, such as "Sauce".
 *                     timer_seconds:
 *                       type: integer
 *                       nullable: true
 *                       description: Optional timer offered in cook mode.
 *                   required:
 *                     - text
 *               foods:
 *                 type: array
 *                 description: >
 *                   The meal's flat ingredient list. Each item is either a food
 *                   (item_type "food", default) or a reusable sub-meal
 *                   (item_type "meal"). A linked meal's quantity/unit scale its
 *                   full recipe (serving_size × total_servings) the same way a
 *                   food's quantity scales its serving_size. Linking a meal that
 *                   would create a cycle, exceed the max nesting depth, or that
 *                   the caller cannot access is rejected with a 400.
 *                 items:
 *                   type: object
 *                   properties:
 *                     item_type:
 *                       type: string
 *                       enum: [food, meal]
 *                       default: food
 *                       description: Discriminates a food ingredient from a linked sub-meal.
 *                     food_id:
 *                       type: string
 *                       format: uuid
 *                       description: Required when item_type is "food".
 *                     child_meal_id:
 *                       type: string
 *                       format: uuid
 *                       description: Required when item_type is "meal"; the linked sub-meal's id.
 *                     quantity:
 *                       type: number
 *                     unit:
 *                       type: string
 *                   required:
 *                     - quantity
 *                     - unit
 *             required:
 *               - name
 *               - foods
 *     responses:
 *       201:
 *         description: The meal was created successfully.
 *       400:
 *         description: Validation error (e.g. serving_size/total_servings not positive, ambiguous or inaccessible ingredient, cycle, or nesting depth exceeded).
 *       403:
 *         description: User does not have permission to create a meal.
 */
// codeql[js/missing-rate-limiting] enforceMealCreateRateLimit (createUserRateLimiter) bounds per-user creations; CodeQL only recognizes express-rate-limit.
router.post(
  '/',
  // codeql[js/missing-rate-limiting] enforceMealCreateRateLimit below bounds per-user creations.
  authenticate,
  enforceMealCreateRateLimit,
  uploadImages,
  // codeql[js/missing-rate-limiting] enforceMealCreateRateLimit above bounds per-user creations.
  async (req, res, next) => {
    try {
      const newMeal = await mealService.createMeal(
        req.userId,
        parseMealBody(req)
      );

      // Files were staged before the meal had an id; move them in now and
      // persist the resulting web paths alongside any images already set.
      const uploadedPaths = await finalizeUploadedImages(
        stagedFilesFrom(req),
        'meals',
        newMeal.id
      );
      if (uploadedPaths.length > 0) {
        // The client's `images` array carries __new__<n> placeholders marking
        // where each upload belongs, so a reordered list keeps its order.
        const merged = applyImageOrder(newMeal.images, uploadedPaths);
        const updated = await mealService.updateMeal(req.userId, newMeal.id, {
          images: merged,
        });
        newMeal.images = updated?.images ?? merged;
      }

      res.status(201).json(newMeal);
    } catch (error) {
      log('error', 'Error creating meal:', error);
      next(error);
    } finally {
      await cleanupStagedImages(req);
    }
  }
);
/**
 * @swagger
 * /meals:
 *   get:
 *     summary: Get all meal templates for the user
 *     tags: [Nutrition & Meals]
 *     description: Retrieves all meal templates owned by the authenticated user, and public ones.
 *     parameters:
 *       - in: query
 *         name: filter
 *         schema:
 *           type: string
 *         description: Filter meals (e.g., "public", "private").
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search term for meal names.
 *     responses:
 *       200:
 *         description: A list of meal templates.
 *       403:
 *         description: User does not have permission to access this resource.
 */
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { filter, search } = req.query;
    // @ts-expect-error TS(2339): Property 'userId' does not exist on type 'Request<... Remove this comment to see the full error message
    const meals = await mealService.getMeals(req.userId, filter, search);
    res.status(200).json(meals);
  } catch (error) {
    log('error', 'Error getting meals:', error);
    next(error);
  }
});
/**
 * @swagger
 * /meals/recent:
 *   get:
 *     summary: Get recently logged meal templates
 *     tags: [Nutrition & Meals]
 *     description: Retrieves meal templates recently logged by the authenticated user.
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 3
 *           minimum: 1
 *           maximum: 20
 *         description: The maximum number of recent meals to return.
 *     responses:
 *       200:
 *         description: A list of recently logged meal templates.
 *       403:
 *         description: User does not have permission to access this resource.
 */
router.get('/recent', authenticate, async (req, res, next) => {
  try {
    const limit = parseRecentMealsLimit(req.query.limit);
    const meals = await mealService.getRecentMeals(req.userId, limit);
    res.status(200).json(meals);
  } catch (error) {
    log('error', 'Error getting recent meals:', error);
    next(error);
  }
});
/**
 * @swagger
 * /meals/top:
 *   get:
 *     summary: Get most frequently logged meal templates
 *     tags: [Nutrition & Meals]
 *     description: Retrieves the meal templates the authenticated user logs most often, ranked by usage count.
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 3
 *           minimum: 1
 *           maximum: 20
 *         description: The maximum number of top meals to return.
 *     responses:
 *       200:
 *         description: A list of the most frequently logged meal templates.
 *       403:
 *         description: User does not have permission to access this resource.
 */
router.get('/top', authenticate, async (req, res, next) => {
  try {
    const limit = parseRecentMealsLimit(req.query.limit);
    const meals = await mealService.getTopMeals(req.userId, limit);
    res.status(200).json(meals);
  } catch (error) {
    log('error', 'Error getting top meals:', error);
    next(error);
  }
});
/**
 * @swagger
 * /meals/search:
 *   get:
 *     summary: Search for meal templates
 *     tags: [Nutrition & Meals]
 *     description: Searches for meal templates based on a search term.
 *     parameters:
 *       - in: query
 *         name: searchTerm
 *         schema:
 *           type: string
 *         required: true
 *         description: The term to search for.
 *     responses:
 *       200:
 *         description: A list of meal templates matching the search term.
 *       400:
 *         description: Search term is required.
 */
router.get('/search', authenticate, async (req, res, next) => {
  try {
    const { searchTerm } = req.query;
    if (!searchTerm) {
      return res.status(400).json({ error: 'Search term is required.' });
    }

    const meals = await mealService.searchMeals(req.userId, searchTerm);
    res.status(200).json(meals);
  } catch (error) {
    log('error', 'Error searching meals:', error);
    next(error);
  }
});
/**
 * @swagger
 * /meals/{id}:
 *   get:
 *     summary: Get a specific meal template by ID
 *     tags: [Nutrition & Meals]
 *     description: Retrieves a specific meal template by its ID.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal template to retrieve.
 *     responses:
 *       200:
 *         description: >
 *           The requested meal template. Each entry in `foods` carries
 *           `item_type` ("food" or "meal"). Food rows have `food_id`,
 *           `food_name`, `variant_id`, and a nutrition snapshot. Linked-meal
 *           rows have `child_meal_id`, `child_meal_name`,
 *           `child_meal_serving_unit`, `child_meal_total_servings`, and the
 *           same nutrition fields populated with the sub-meal's *resolved*
 *           full-recipe totals (recursively aggregated through any further
 *           nested sub-meals) so external tools can compute a scaled
 *           contribution the same way as for a food row: value × quantity /
 *           serving_size.
 *       403:
 *         description: User does not have permission to access this resource.
 *       404:
 *         description: Meal not found.
 */
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const meal = await mealService.getMealById(req.userId, req.params.id);
    res.status(200).json(meal);
  } catch (error) {
    log('error', `Error getting meal by ID ${req.params.id}:`, error);
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Meal not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /meals/{id}:
 *   put:
 *     summary: Update an existing meal template
 *     tags: [Nutrition & Meals]
 *     description: Updates an existing meal template.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal template to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 description: The name of the meal.
 *               description:
 *                 type: string
 *                 description: A description of the meal.
 *               is_public:
 *                 type: boolean
 *                 description: Whether the meal is publicly visible.
 *               serving_size:
 *                 type: number
 *                 description: Quantity of one serving in serving_unit. Forced to 1 when serving_unit is 'serving'.
 *               serving_unit:
 *                 type: string
 *                 description: Unit of measurement for one serving (e.g. ml, g, cup, serving).
 *               total_servings:
 *                 type: number
 *                 description: How many servings the recipe yields. Full recipe quantity = serving_size × total_servings.
 *               prep_minutes:
 *                 type: integer
 *                 nullable: true
 *                 description: Recipe preparation time in minutes (0 to 10080).
 *               cook_minutes:
 *                 type: integer
 *                 nullable: true
 *                 description: Recipe cooking time in minutes (0 to 10080).
 *               source_url:
 *                 type: string
 *                 nullable: true
 *                 description: The http(s) page the recipe came from.
 *               tags:
 *                 type: array
 *                 description: Free-text recipe tags (at most 30, trimmed, case-insensitive duplicates dropped).
 *                 items:
 *                   type: string
 *               recipe_steps:
 *                 type: array
 *                 description: Ordered instruction steps (at most 200).
 *                 items:
 *                   type: object
 *                   properties:
 *                     text:
 *                       type: string
 *                       description: The step, in markdown.
 *                     section:
 *                       type: string
 *                       nullable: true
 *                       description: Optional group heading, such as "Sauce".
 *                     timer_seconds:
 *                       type: integer
 *                       nullable: true
 *                       description: Optional timer offered in cook mode.
 *                   required:
 *                     - text
 *               foods:
 *                 type: array
 *                 description: >
 *                   The meal's flat ingredient list. Each item is either a food
 *                   (item_type "food", default) or a reusable sub-meal
 *                   (item_type "meal"). Linking a meal that would create a
 *                   cycle, exceed the max nesting depth, or that the caller
 *                   cannot access is rejected with a 400.
 *                 items:
 *                   type: object
 *                   properties:
 *                     item_type:
 *                       type: string
 *                       enum: [food, meal]
 *                       default: food
 *                       description: Discriminates a food ingredient from a linked sub-meal.
 *                     food_id:
 *                       type: string
 *                       format: uuid
 *                       description: Required when item_type is "food".
 *                     child_meal_id:
 *                       type: string
 *                       format: uuid
 *                       description: Required when item_type is "meal"; the linked sub-meal's id.
 *                     quantity:
 *                       type: number
 *                     unit:
 *                       type: string
 *                   required:
 *                     - quantity
 *                     - unit
 *             required:
 *               - name
 *               - foods
 *     responses:
 *       200:
 *         description: The meal template was updated successfully.
 *       400:
 *         description: Validation error (e.g. serving_size/total_servings not positive, ambiguous or inaccessible ingredient, cycle, or nesting depth exceeded).
 *       403:
 *         description: User does not have permission to update this meal.
 *       404:
 *         description: Meal not found.
 */
// codeql[js/missing-rate-limiting] enforceMealUpdateRateLimit (createUserRateLimiter) bounds per-user updates; CodeQL only recognizes express-rate-limit.
router.put(
  '/:id',
  // codeql[js/missing-rate-limiting] enforceMealUpdateRateLimit below bounds per-user updates.
  authenticate,
  enforceMealUpdateRateLimit,
  uploadImages,
  // codeql[js/missing-rate-limiting] enforceMealUpdateRateLimit above bounds per-user updates.
  async (req, res, next) => {
    const mealId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    let uploadedPaths: string[] = [];
    let mealCommitted = false;
    try {
      const mealData = parseMealBody(req);

      const stagedFiles = stagedFilesFrom(req);
      let existingMeal: Awaited<
        ReturnType<typeof mealService.getMealById>
      > | null = null;
      if (stagedFiles.length > 0 || mealData.images !== undefined) {
        existingMeal = await mealService.getMealById(req.userId, mealId);
        if (
          existingMeal?.user_id !== undefined &&
          existingMeal.user_id !== req.userId
        ) {
          return res.status(403).json({
            error: 'Forbidden: You do not own this meal.',
          });
        }
      }

      // `images` is the client's desired order, with __new__<n> placeholders
      // marking where each uploaded file belongs. A client that sends `images`
      // without any files is performing a removal and/or a reorder.
      uploadedPaths = await finalizeUploadedImages(
        stagedFiles,
        'meals',
        mealId
      );
      if (mealData.images !== undefined || uploadedPaths.length > 0) {
        mealData.images = applyImageOrder(mealData.images, uploadedPaths);
      }

      const previousImages =
        mealData.images === undefined ? null : (existingMeal?.images ?? []);

      const { confirmationMessage, ...updatedMeal } =
        await mealService.updateMeal(req.userId, mealId, mealData);
      mealCommitted = true;

      // Drop upload files the user removed. Best-effort: the database already
      // reflects the new list, so a failed unlink must not fail the update.
      if (previousImages && Array.isArray(updatedMeal.images)) {
        await removeOrphanedImages(previousImages, updatedMeal.images, {
          domain: 'meals',
          entityId: mealId,
        }).catch((unlinkError) =>
          log('warn', 'Error removing orphaned meal images:', unlinkError)
        );
      }

      res.status(200).json({ ...updatedMeal, confirmationMessage });
    } catch (error) {
      if (!mealCommitted) {
        for (const webPath of uploadedPaths) {
          const resolved = resolveUploadPathWithinRoot(webPath);
          if (resolved) {
            await fsp.unlink(resolved).catch(() => {});
            await fsp.rmdir(path.dirname(resolved)).catch(() => {});
          }
        }
      }
      log('error', `Error updating meal ${req.params.id}:`, error);
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message === 'Meal not found.') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    } finally {
      await cleanupStagedImages(req);
    }
  }
);
/**
 * @swagger
 * /meals/{id}:
 *   delete:
 *     summary: Delete a meal template
 *     tags: [Nutrition & Meals]
 *     description: Deletes a specific meal template.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal template to delete.
 *     responses:
 *       200:
 *         description: Meal deleted successfully.
 *       403:
 *         description: User does not have permission to delete this meal.
 *       404:
 *         description: Meal not found.
 */
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    await mealService.deleteMeal(req.userId, req.params.id);
    res.status(200).json({ message: 'Meal deleted successfully.' });
  } catch (error) {
    log('error', `Error deleting meal ${req.params.id}:`, error);
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Meal not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /meals/{id}/deletion-impact:
 *   get:
 *     summary: Get the deletion impact for a meal
 *     tags: [Nutrition & Meals]
 *     description: Retrieves the impact of deleting a specific meal template.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal to check.
 *     responses:
 *       200:
 *         description: The deletion impact report.
 *       403:
 *         description: User does not have permission to access this resource.
 *       404:
 *         description: Meal not found.
 */
router.get('/:id/deletion-impact', authenticate, async (req, res, next) => {
  try {
    const deletionImpact = await mealService.getMealDeletionImpact(
      req.userId,
      req.params.id
    );
    res.status(200).json(deletionImpact);
  } catch (error) {
    log(
      'error',
      `Error getting meal deletion impact for meal ${req.params.id}:`,
      error
    );
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Meal not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
// --- Logging Meal Plan to Food Entries ---
/**
 * @swagger
 * /meals/plan/{id}/log-to-diary:
 *   post:
 *     summary: Log a specific meal plan entry to the food diary
 *     tags: [Nutrition & Meals]
 *     description: Logs a specific meal plan entry to the user's food diary for a target date.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal plan entry to log.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               target_date:
 *                 type: string
 *                 format: date
 *                 description: The date to log the meal plan entry to.
 *             required:
 *               - target_date
 *     responses:
 *       201:
 *         description: The food entries were created successfully.
 *       403:
 *         description: User does not have permission to perform this action.
 *       404:
 *         description: Meal plan entry or associated meal template not found.
 */
router.post('/plan/:id/log-to-diary', authenticate, async (req, res, next) => {
  try {
    const { target_date } = req.body;
    const createdFoodEntries = await mealService.logMealPlanEntryToDiary(
      req.userId,
      req.params.id,
      target_date,
      req.authenticatedUserId ?? req.userId
    );
    res.status(201).json(createdFoodEntries);
  } catch (error) {
    log(
      'error',
      `Error logging meal plan entry ${req.params.id} to diary:`,
      error
    );
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message === 'Meal plan entry not found or not authorized.' ||
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message === 'Associated meal template not found.'
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /meals/plan/log-day-to-diary:
 *   post:
 *     summary: Log all meal plan entries for a specific day to the food diary
 *     tags: [Nutrition & Meals]
 *     description: Logs all meal plan entries for a given plan date to the user's food diary for a target date.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               plan_date:
 *                 type: string
 *                 format: date
 *                 description: The date of the meal plan to log.
 *               target_date:
 *                 type: string
 *                 format: date
 *                 description: The date to log the meal plan entries to.
 *             required:
 *               - plan_date
 *               - target_date
 *     responses:
 *       201:
 *         description: The food entries were created successfully.
 *       400:
 *         description: plan_date is required.
 *       403:
 *         description: User does not have permission to perform this action.
 */
router.post('/plan/log-day-to-diary', authenticate, async (req, res, next) => {
  try {
    const { plan_date, target_date } = req.body;
    if (!plan_date) {
      return res.status(400).json({ error: 'plan_date is required.' });
    }
    const createdFoodEntries = await mealService.logDayMealPlanToDiary(
      req.userId,
      plan_date,
      target_date,
      req.authenticatedUserId ?? req.userId
    );
    res.status(201).json(createdFoodEntries);
  } catch (error) {
    log(
      'error',
      `Error logging day meal plan to diary for date ${req.body.plan_date}:`,
      error
    );
    next(error);
  }
});
/**
 * @swagger
 * /meals/needs-review:
 *   get:
 *     summary: Get meals needing review
 *     tags: [Nutrition & Meals]
 *     description: Retrieves a list of meals that need to be reviewed.
 *     responses:
 *       200:
 *         description: A list of meals needing review.
 *       403:
 *         description: User does not have permission to access this resource.
 */
router.get('/needs-review', authenticate, async (req, res, next) => {
  try {
    const mealsNeedingReview = await mealService.getMealsNeedingReview(
      req.userId
    );
    res.status(200).json(mealsNeedingReview);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /meals/update-snapshot:
 *   post:
 *     summary: Update meal entries snapshot
 *     tags: [Nutrition & Meals]
 *     description: Updates the snapshot of meal entries.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               mealId:
 *                 type: string
 *                 format: uuid
 *                 description: The ID of the meal to update the snapshot for.
 *             required:
 *               - mealId
 *     responses:
 *       200:
 *         description: The result of the snapshot update.
 *       400:
 *         description: mealId is required.
 *       403:
 *         description: User does not have permission to perform this action.
 */
router.post('/update-snapshot', authenticate, async (req, res, next) => {
  const { mealId } = req.body;
  if (!mealId) {
    return res.status(400).json({ error: 'mealId is required.' });
  }
  try {
    const result = await mealService.updateMealEntriesSnapshot(
      req.userId,
      mealId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /meals/create-meal-from-diary:
 *   post:
 *     summary: Create a meal from diary entries
 *     tags: [Nutrition & Meals]
 *     description: Creates a new meal template from existing food diary entries for a specific date and meal type.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               date:
 *                 type: string
 *                 format: date
 *                 description: The date of the diary entries to use.
 *               mealType:
 *                 type: string
 *                 description: The meal type of the diary entries to use.
 *               mealName:
 *                 type: string
 *                 description: A name for the new meal template.
 *               description:
 *                 type: string
 *                 description: A description for the new meal template.
 *               isPublic:
 *                 type: boolean
 *                 description: Whether the new meal template should be publicly visible.
 *             required:
 *               - date
 *               - mealType
 *     responses:
 *       201:
 *         description: The new meal template was created successfully.
 *       400:
 *         description: Date and mealType are required, or no food entries found, or cannot create meal.
 *       403:
 *         description: User does not have permission to perform this action.
 */
router.post('/create-meal-from-diary', authenticate, async (req, res, next) => {
  try {
    const { date, mealType, mealName, description, isPublic } = req.body;
    if (!date || !mealType) {
      return res.status(400).json({
        error:
          'Date and mealType are required to create a meal from diary entries.',
      });
    }
    const newMeal = await mealService.createMealFromDiaryEntries(
      req.userId,
      date,
      mealType,
      mealName,
      description,
      isPublic
    );
    res.status(201).json(newMeal);
  } catch (error) {
    log('error', 'Error creating meal from diary entries:', error);
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('No food entries found') ||
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('Cannot create meal')
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});
export default router;
