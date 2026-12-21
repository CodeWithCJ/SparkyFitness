import express from 'express';
import { promises as fsp } from 'fs';
import path from 'path';
import { authenticate } from '../middleware/authMiddleware.js';
import { resolveUploadPathWithinRoot } from '../utils/uploadsPath.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import { log } from '../config/logging.js';
import { clientRequestIdSchema, FOOD_IMPORT_MAX_ROWS } from '@workspace/shared';
import { z } from 'zod';
import foodService from '../services/foodService.js';
import { findOpenFoodFactsPhoto } from '../services/foodCoreService.js';
import foodRepository from '../models/foodRepository.js';
import preferenceService from '../services/preferenceService.js';
import externalProviderService from '../services/externalProviderService.js';
import {
  fetchProviderFoodDetails,
  enrichWithCustomNutrients,
  normalizeFoodForResponse,
} from '../services/foodProviderDetailService.js';
import { NormalizedFoodSchema } from '../schemas/foodSchemas.js';
import { FoodWithProviderNutrients } from '../utils/foodUtils.js';
import labelScanService, {
  type LabelScanErrorCategory,
} from '../services/labelScanService.js';
import foodPhotoEstimationService from '../services/foodPhotoEstimationService.js';
import type {
  FoodPhotoEstimateErrorCode,
  FoodPhotoScaleContext,
} from '@workspace/shared';
import {
  FOOD_ESTIMATE_TEXT_MAX_LENGTH,
  foodPhotoScaleContextSchema,
  isPublicFoodProvider,
} from '@workspace/shared';
import { backfillOffAllergens } from '../utils/backfillAllergens.js';
import { resolveIsAdmin } from '../utils/adminCheck.js';
import {
  INVALID_BARCODE_MESSAGE,
  parseBarcodeParam,
} from '../utils/barcodeParam.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import {
  uploadImages,
  applyImageOrder,
  finalizeUploadedImages,
  cleanupStagedImages,
  stagedFilesFrom,
  parseMultipartBody,
} from '../middleware/imageUpload.js';
const router = express.Router();
const barcodeLookupRateLimiter = createUserRateLimiter(60, 60_000);
const foodUpdateRateLimiter = createUserRateLimiter(60, 60_000);
const foodCreateRateLimiter = createUserRateLimiter(60, 60_000);
const foodImportRateLimiter = createUserRateLimiter(5, 10 * 60_000);
const foodPhotoLookupRateLimiter = createUserRateLimiter(30, 60_000);

const enforceFoodCreateRateLimit: express.RequestHandler = (req, res, next) => {
  const retryAfter = foodCreateRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res
      .status(429)
      .json({ error: 'Too many food creations. Please try again shortly.' });
    return;
  }
  next();
};

const enforceFoodUpdateRateLimit: express.RequestHandler = (req, res, next) => {
  const retryAfter = foodUpdateRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res
      .status(429)
      .json({ error: 'Too many food updates. Please try again shortly.' });
    return;
  }
  next();
};

/** Reads a food payload from either a JSON body or a multipart form. */
function parseFoodBody(req: unknown): Record<string, unknown> {
  return parseMultipartBody(req, ['images'], 'foodData');
}
router.use(express.json());

function getErrorMessage(error: unknown): string | null {
  return error instanceof Error ? error.message : null;
}

// Apply diary permission check to all food routes
router.use(checkPermissionMiddleware('diary'));
// AI-dedicated food search route to handle /api/foods/search
/**
 * @swagger
 * /foods/search:
 *   get:
 *     summary: Search for foods (AI-dedicated)
 *     tags: [Nutrition & Meals]
 *     description: Searches for foods based on a name query. This endpoint is dedicated for AI-powered searches.
 *     parameters:
 *       - in: query
 *         name: name
 *         schema:
 *           type: string
 *         required: true
 *         description: The name of the food to search for.
 *       - in: query
 *         name: exactMatch
 *         schema:
 *           type: boolean
 *         description: If true, performs an exact match search.
 *       - in: query
 *         name: broadMatch
 *         schema:
 *           type: boolean
 *         description: If true, performs a broad match search.
 *       - in: query
 *         name: checkCustom
 *         schema:
 *           type: boolean
 *         description: If true, includes custom foods in the search.
 *     responses:
 *       200:
 *         description: A list of foods matching the search criteria.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Food'
 *       400:
 *         description: Invalid request parameters.
 */
router.get('/search', authenticate, async (req, res, next) => {
  const { name, exactMatch, broadMatch, checkCustom } = req.query;
  if (!name) {
    return res.status(400).json({ error: 'Food name is required.' });
  }
  try {
    const foods = await foodService.searchFoods(
      req.userId,
      String(name),

      req.userId,
      exactMatch === 'true',
      broadMatch === 'true',
      checkCustom === 'true'
    );
    res.status(200).json(foods);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Invalid search parameters.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});
// General food search route (should come before specific ID routes)
/**
 * @swagger
 * /foods:
 *   get:
 *     summary: Search for foods
 *     tags: [Nutrition & Meals]
 *     description: Searches for foods based on various criteria.
 *     parameters:
 *       - in: query
 *         name: name
 *         schema:
 *           type: string
 *         description: The name of the food to search for.
 *       - in: query
 *         name: exactMatch
 *         schema:
 *           type: boolean
 *         description: If true, performs an exact match search.
 *       - in: query
 *         name: broadMatch
 *         schema:
 *           type: boolean
 *         description: If true, performs a broad match search.
 *       - in: query
 *         name: checkCustom
 *         schema:
 *           type: boolean
 *         description: If true, includes custom foods in the search.
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: The maximum number of results to return.
 *       - in: query
 *         name: mealType
 *         schema:
 *           type: string
 *         description: The type of meal to filter by.
 *     responses:
 *       200:
 *         description: A list of foods matching the search criteria.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Food'
 *       400:
 *         description: Invalid request parameters.
 */
router.get('/', authenticate, async (req, res, next) => {
  const { name, exactMatch, broadMatch, checkCustom, limit, mealType } =
    req.query;
  try {
    const result = await foodService.searchFoods(
      req.userId,
      name === undefined ? undefined : String(name),

      req.userId,
      exactMatch === 'true',
      broadMatch === 'true',
      checkCustom === 'true',
      parseInt(String(limit), 10),
      mealType === undefined ? undefined : String(mealType)
    );
    res.status(200).json(result);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Invalid search parameters.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /foods:
 *   post:
 *     summary: Create a new food
 *     tags: [Nutrition & Meals]
 *     description: Creates a new food item.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Food'
 *     responses:
 *       201:
 *         description: The food was created successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Food'
 *       403:
 *         description: User does not have permission to create a food.
 */
// codeql[js/missing-rate-limiting] enforceFoodCreateRateLimit (createUserRateLimiter) bounds per-user creations; CodeQL only recognizes express-rate-limit.
router.post(
  '/',
  // codeql[js/missing-rate-limiting] enforceFoodCreateRateLimit below bounds per-user creations.
  authenticate,
  enforceFoodCreateRateLimit,
  uploadImages,
  // codeql[js/missing-rate-limiting] enforceFoodCreateRateLimit above bounds per-user creations.
  async (req, res, next) => {
    try {
      const body = parseFoodBody(req);
      // A name is required by the foods table; reject here so the caller gets a
      // 400 rather than a constraint violation from the insert.
      if (typeof body.name !== 'string' || body.name.trim() === '') {
        return res.status(400).json({ error: 'Food name is required.' });
      }
      // Replay key from the mobile offline queue; a repeat creates nothing new.
      if (body.client_id !== undefined && body.client_id !== null) {
        if (!clientRequestIdSchema.safeParse(body.client_id).success) {
          return res.status(400).json({ error: 'client_id must be a uuid.' });
        }
      }
      const foodData = {
        ...body,
        name: body.name,
        user_id: req.userId, // Ensure user_id is set for the food
      };

      const newFood = await foodService.createFood(req.userId, foodData);

      // Files were staged before the food had an id; move them in now and
      // persist the resulting web paths alongside any images already set.
      const uploadedPaths = await finalizeUploadedImages(
        stagedFilesFrom(req),
        'foods',
        newFood.id
      );
      if (uploadedPaths.length > 0) {
        // The client's `images` array carries __new__<n> placeholders marking
        // where each upload belongs, so a reordered list keeps its order.
        const merged = applyImageOrder(newFood.images, uploadedPaths);
        const updated = await foodService.updateFood(req.userId, newFood.id, {
          images: merged,
        });
        newFood.images = updated?.images ?? merged;
      }

      res.status(201).json(newFood);
    } catch (error) {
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
 * /foods/foods-paginated:
 *   get:
 *     summary: Get foods with pagination
 *     tags: [Nutrition & Meals]
 *     description: Retrieves a paginated list of foods.
 *     parameters:
 *       - in: query
 *         name: searchTerm
 *         schema:
 *           type: string
 *         description: The term to search for.
 *       - in: query
 *         name: foodFilter
 *         schema:
 *           type: string
 *         description: The filter to apply to the food list.
 *       - in: query
 *         name: currentPage
 *         schema:
 *           type: integer
 *         description: The current page number.
 *       - in: query
 *         name: itemsPerPage
 *         schema:
 *           type: integer
 *         description: The number of items to return per page.
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *         description: The field to sort by.
 *       - in: query
 *         name: providerType
 *         schema:
 *           type: string
 *         description: >
 *           Optional filter by data source. A valid provider type (e.g.
 *           'openfoodfacts', 'usda') matches foods imported from that source;
 *           'manual' matches foods without a data source; omit or use 'all'
 *           for no filtering.
 *     responses:
 *       200:
 *         description: A paginated list of foods.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 foods:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Food'
 *                 totalCount:
 *                   type: integer
 */
router.get('/foods-paginated', authenticate, async (req, res, next) => {
  const {
    searchTerm,
    foodFilter,
    currentPage,
    itemsPerPage,
    sortBy,
    providerType,
  } = req.query;
  try {
    const { foods, totalCount } = await foodService.getFoodsWithPagination(
      req.userId,
      String(searchTerm ?? ''),
      String(foodFilter ?? ''),
      String(currentPage ?? ''),
      String(itemsPerPage ?? ''),
      String(sortBy ?? ''),
      String(providerType ?? '')
    );
    res.status(200).json({ foods, totalCount });
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /foods/food-variants:
 *   post:
 *     summary: Create a new food variant
 *     tags: [Nutrition & Meals]
 *     description: Creates a new variant for a food item.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/FoodVariant'
 *     responses:
 *       201:
 *         description: The food variant was created successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FoodVariant'
 *       403:
 *         description: User does not have permission to create a food variant.
 *       404:
 *         description: Food not found.
 */
router.post('/food-variants', authenticate, async (req, res, next) => {
  try {
    const newVariant = await foodService.createFoodVariant(
      req.authenticatedUserId || req.userId,
      req.body
    );
    res.status(201).json(newVariant);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Food not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /foods/food-variants:
 *   get:
 *     summary: Get food variants by food ID
 *     tags: [Nutrition & Meals]
 *     description: Retrieves all variants for a specific food item.
 *     parameters:
 *       - in: query
 *         name: food_id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food to retrieve variants for.
 *     responses:
 *       200:
 *         description: A list of food variants.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/FoodVariant'
 *       400:
 *         description: Food ID is required.
 */
router.get('/food-variants', authenticate, async (req, res, next) => {
  const { food_id } = req.query;
  if (!food_id) {
    return res.status(400).json({ error: 'Food ID is required.' });
  }
  try {
    const variants = await foodService.getFoodVariantsByFoodId(
      req.userId,
      String(food_id)
    );
    res.status(200).json(variants);
  } catch (error) {
    // Let the centralized error handler manage the status codes and messages
    next(error);
  }
});
/**
 * @swagger
 * /foods/food-variants/bulk:
 *   post:
 *     summary: Bulk create food variants
 *     tags: [Nutrition & Meals]
 *     description: Creates multiple food variants in a single request.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: array
 *             maxItems: 500
 *             items:
 *               $ref: '#/components/schemas/FoodVariant'
 *     responses:
 *       201:
 *         description: The food variants were created successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/FoodVariant'
 *       400:
 *         description: The body is not an array, or has more than 500 variants.
 *       403:
 *         description: User does not have permission to create food variants.
 */
router.post('/food-variants/bulk', authenticate, async (req, res, next) => {
  try {
    const variantsData = req.body;
    if (!Array.isArray(variantsData)) {
      return res
        .status(400)
        .json({ error: 'Expected an array of food variants.' });
    }
    if (variantsData.length > 500) {
      return res.status(400).json({
        error: 'Too many food variants in one request (maximum 500).',
      });
    }
    const createdVariants = await foodService.bulkCreateFoodVariants(
      req.authenticatedUserId || req.userId,
      variantsData
    );
    res.status(201).json(createdVariants);
  } catch (error) {
    const message = getErrorMessage(error);
    if (message?.startsWith('Forbidden')) {
      return res.status(403).json({ error: message });
    }
    if (message?.startsWith('Food not found')) {
      return res.status(404).json({ error: message });
    }
    next(error);
  }
});
function handleFoodVariantRouteError(
  error: unknown,
  res: express.Response,
  next: express.NextFunction
) {
  const message = error instanceof Error ? error.message : '';
  if (message.startsWith('Forbidden')) {
    return res.status(403).json({ error: message });
  }
  if (
    message === 'Food variant not found.' ||
    message === 'Associated food not found.'
  ) {
    return res.status(404).json({ error: message });
  }
  if (
    message === 'Cannot delete the last remaining serving size.' ||
    message ===
      'Cannot delete the default serving size. Set another serving as default first.'
  ) {
    return res.status(400).json({ error: message });
  }
  return next(error);
}

/**
 * @swagger
 * /foods/food-variants/{id}:
 *   get:
 *     summary: Get a food variant by ID
 *     tags: [Nutrition & Meals]
 *     description: Retrieves a specific food variant by its ID.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food variant to retrieve.
 *     responses:
 *       200:
 *         description: The requested food variant.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FoodVariant'
 *       400:
 *         description: Food Variant ID is required.
 *       403:
 *         description: User does not have permission to access this resource.
 *       404:
 *         description: Food variant not found.
 */
router.get('/food-variants/:id', authenticate, async (req, res, next) => {
  const { id } = req.params;
  if (!id) {
    return res.status(400).json({ error: 'Food Variant ID is required.' });
  }
  try {
    const variant = await foodService.getFoodVariantById(req.userId, id);
    res.status(200).json(variant);
  } catch (error) {
    handleFoodVariantRouteError(error, res, next);
  }
});

/**
 * @swagger
 * /foods/food-variants/{id}:
 *   put:
 *     summary: Update a food variant
 *     tags: [Nutrition & Meals]
 *     description: Updates an existing food variant.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food variant to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/FoodVariant'
 *     responses:
 *       200:
 *         description: The updated food variant.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FoodVariant'
 *       400:
 *         description: Food Variant ID and Food ID are required.
 *       403:
 *         description: User does not have permission to update this food variant.
 *       404:
 *         description: Food variant not found.
 */
router.put('/food-variants/:id', authenticate, async (req, res, next) => {
  const { id } = req.params;
  const { food_id } = req.body; // food_id is needed for authorization in service layer
  if (!id || !food_id) {
    return res
      .status(400)
      .json({ error: 'Food Variant ID and Food ID are required.' });
  }
  try {
    const updatedVariant = await foodService.updateFoodVariant(
      req.authenticatedUserId || req.userId,
      id,
      req.body
    );
    res.status(200).json(updatedVariant);
  } catch (error) {
    handleFoodVariantRouteError(error, res, next);
  }
});

/**
 * @swagger
 * /foods/food-variants/{id}:
 *   delete:
 *     summary: Delete a food variant
 *     tags: [Nutrition & Meals]
 *     description: Deletes a specific food variant.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food variant to delete.
 *     responses:
 *       200:
 *         description: Food variant deleted successfully.
 *       400:
 *         description: Food Variant ID is required.
 *       403:
 *         description: User does not have permission to delete this food variant.
 *       404:
 *         description: Food variant not found.
 */
router.delete('/food-variants/:id', authenticate, async (req, res, next) => {
  const { id } = req.params;
  if (!id) {
    return res.status(400).json({ error: 'Food Variant ID is required.' });
  }
  try {
    await foodService.deleteFoodVariant(
      req.authenticatedUserId || req.userId,
      id
    );
    res.status(200).json({ message: 'Food variant deleted successfully.' });
  } catch (error) {
    handleFoodVariantRouteError(error, res, next);
  }
});
/**
 * @swagger
 * /foods/barcode/{barcode}:
 *   get:
 *     summary: Look up a food by barcode
 *     tags: [Nutrition & Meals]
 *     description: Checks the local database first, then queries an external barcode provider (USDA, FatSecret, YAZIO, or OpenFoodFacts). The provider can be specified via the providerId query parameter or the user's default_barcode_provider_id preference. If the chosen provider returns no results, OpenFoodFacts is tried as a fallback.
 *     parameters:
 *       - in: path
 *         name: barcode
 *         schema:
 *           type: string
 *         required: true
 *         description: The barcode to look up (8-14 digits, or a store label code of 4-48 letters and digits that is matched only against saved foods).
 *       - in: query
 *         name: providerId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Optional external data provider ID to use for barcode lookup (e.g. a USDA provider). Falls back to the user's default barcode provider preference if not specified.
 *     responses:
 *       200:
 *         description: Barcode lookup result.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 source:
 *                   type: string
 *                   enum: [local, openfoodfacts, usda, fatsecret, yazio, not_found]
 *                 food:
 *                   $ref: '#/components/schemas/Food'
 *       400:
 *         description: Invalid barcode format.
 */
// codeql[js/missing-rate-limiting] barcodeLookupRateLimiter (createUserRateLimiter)
// below bounds per-user lookups; CodeQL only recognizes express-rate-limit.
router.get('/barcode/:barcode', authenticate, async (req, res, next) => {
  const retryAfter = barcodeLookupRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    return res
      .status(429)
      .json({ error: 'Too many barcode lookups. Please try again shortly.' });
  }
  const parsedBarcode = parseBarcodeParam(req.params.barcode);
  if (!parsedBarcode) {
    return res.status(400).json({ error: INVALID_BARCODE_MESSAGE });
  }
  try {
    const result = await foodService.lookupBarcode(
      parsedBarcode.barcode,

      req.userId,
      // Absent means "use the user's default provider", so preserve undefined
      // rather than coercing it to the string "undefined".
      req.query.providerId === undefined
        ? undefined
        : String(req.query.providerId),
      req.authenticatedUserId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});
const LABEL_SCAN_ERROR_HTTP_STATUS: Record<LabelScanErrorCategory, number> = {
  no_ai_configured: 422,
  unsupported_provider: 422,
  api_key_missing: 422,
  custom_url_missing: 422,
  private_network_forbidden: 403,
  unsupported_media: 400,
  image_too_large: 400,
  refused: 422,
  truncated: 422,
  no_content: 422,
  parse_error: 422,
  upstream_error: 502,
  timeout: 504,
};

router.post('/scan-label', authenticate, async (req, res, next) => {
  const { image, mime_type } = req.body;
  if (!image || !mime_type) {
    return res.status(400).json({ error: 'image and mime_type are required.' });
  }
  try {
    const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
    const result = await labelScanService.extractNutritionFromLabel(
      image,
      mime_type,

      req.userId,
      isAdmin
    );
    if (!result.success) {
      const status = LABEL_SCAN_ERROR_HTTP_STATUS[result.category] ?? 500;
      // `code` lets a client word its own message for each failure, such as
      // pointing to the AI settings when no service is configured.
      return res
        .status(status)
        .json({ error: result.error, code: result.category });
    }
    res.status(200).json(result.nutrition);
  } catch (error) {
    next(error);
  }
});

const ALLOWED_PHOTO_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);
const MAX_BASE64_IMAGE_LENGTH = 8 * 1024 * 1024;
const MAX_DESCRIPTION_LENGTH = 500;
const OZ_TO_GRAMS = 28.3495;
const MAX_PHOTO_IMAGES = (() => {
  const raw = Number(process.env.AI_PHOTO_ESTIMATE_MAX_IMAGES);
  return Number.isInteger(raw) && raw > 0 ? raw : 6;
})();
// Upper bound for a real-world AR scale measurement (100 m). Larger values are
// rejected so a broken client cannot inject nonsense into the prompt.
const MAX_SCALE_DIMENSION_CM = 10000;
// Cap the combined base64 payload across all images. The per-image 8MB limit
// alone allows up to MAX_PHOTO_IMAGES * 8MB, which (parsed, mapped, and
// re-stringified for the provider) can spike memory enough to OOM a small box
// under concurrent load.
const MAX_TOTAL_BASE64_LENGTH = 24 * 1024 * 1024;

const PHOTO_ESTIMATION_ERROR_HTTP_STATUS: Record<
  FoodPhotoEstimateErrorCode,
  number
> = {
  INVALID_REQUEST: 400,
  IMAGE_TOO_LARGE: 400,
  UNSUPPORTED_MIME_TYPE: 400,
  NO_AI_CONFIGURED: 422,
  UNSUPPORTED_PROVIDER: 422,
  API_KEY_MISSING: 422,
  CONTENT_BLOCKED: 422,
  PARSE_ERROR: 422,
  UPSTREAM_ERROR: 502,
  PRIVATE_NETWORK_FORBIDDEN: 403,
  TIMEOUT: 504,
};

router.post(
  '/estimate-food-photo',
  authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    const {
      image,
      mime_type,
      images,
      description,
      total_weight,
      weight_unit,
      scaleContext,
    } = req.body ?? {};

    // Text-only mode (#1703): no image at all, a non-empty description of at
    // most FOOD_ESTIMATE_TEXT_MAX_LENGTH characters. Any image field keeps the
    // photo path unchanged.
    const hasPhotoPayload =
      images !== undefined || image !== undefined || mime_type !== undefined;
    const textOnlyMode = !hasPhotoPayload;

    if (textOnlyMode) {
      if (typeof description !== 'string' || description.trim().length === 0) {
        return res.status(400).json({
          error: 'Send an image, or a description of the meal.',
          code: 'INVALID_REQUEST',
        });
      }
      if (description.length > FOOD_ESTIMATE_TEXT_MAX_LENGTH) {
        return res.status(400).json({
          error: `description must be a string of at most ${FOOD_ESTIMATE_TEXT_MAX_LENGTH} characters.`,
          code: 'INVALID_REQUEST',
        });
      }
    }

    // Normalize to an array of { image, mime_type } entries. Accepts the
    // multi-image `images[]` shape or the legacy single `image`/`mime_type`
    // fields (kept for backward compatibility).
    const photoImages: { base64: string; mimeType: string }[] = [];
    if (!textOnlyMode) {
      let rawImages: unknown[];
      if (images !== undefined) {
        if (!Array.isArray(images) || images.length === 0) {
          return res.status(400).json({
            error: 'images must be a non-empty array.',
            code: 'INVALID_REQUEST',
          });
        }
        rawImages = images;
      } else {
        rawImages = [{ image, mime_type }];
      }

      if (rawImages.length > MAX_PHOTO_IMAGES) {
        return res.status(400).json({
          error: `A maximum of ${MAX_PHOTO_IMAGES} images is allowed per estimate.`,
          code: 'INVALID_REQUEST',
        });
      }

      let totalBase64Length = 0;
      for (const entry of rawImages) {
        const img = (entry as { image?: unknown } | null)?.image;
        const mt = (entry as { mime_type?: unknown } | null)?.mime_type;
        if (typeof img !== 'string' || img.length === 0) {
          return res
            .status(400)
            .json({ error: 'image is required.', code: 'INVALID_REQUEST' });
        }
        if (typeof mt !== 'string' || mt.length === 0) {
          return res
            .status(400)
            .json({ error: 'mime_type is required.', code: 'INVALID_REQUEST' });
        }
        const currentMaxLen = process.env.TEST_MAX_BASE64_IMAGE_LENGTH
          ? parseInt(process.env.TEST_MAX_BASE64_IMAGE_LENGTH, 10)
          : MAX_BASE64_IMAGE_LENGTH;
        if (img.length > currentMaxLen) {
          return res.status(400).json({
            error: 'image exceeds the maximum allowed size of 8MB (base64).',
            code: 'IMAGE_TOO_LARGE',
          });
        }
        totalBase64Length += img.length;
        const currentMaxTotalLen = process.env.TEST_MAX_TOTAL_BASE64_LENGTH
          ? parseInt(process.env.TEST_MAX_TOTAL_BASE64_LENGTH, 10)
          : MAX_TOTAL_BASE64_LENGTH;
        if (totalBase64Length > currentMaxTotalLen) {
          return res.status(400).json({
            error:
              'The combined size of all images exceeds the allowed limit of 24MB (base64).',
            code: 'IMAGE_TOO_LARGE',
          });
        }
        if (!ALLOWED_PHOTO_MIME_TYPES.has(mt)) {
          return res.status(400).json({
            error: `Unsupported mime_type '${mt}'. Allowed: ${[...ALLOWED_PHOTO_MIME_TYPES].join(', ')}.`,
            code: 'UNSUPPORTED_MIME_TYPE',
          });
        }
        photoImages.push({ base64: img, mimeType: mt });
      }

      if (description !== undefined) {
        if (
          typeof description !== 'string' ||
          description.length > MAX_DESCRIPTION_LENGTH
        ) {
          return res.status(400).json({
            error: `description must be a string of at most ${MAX_DESCRIPTION_LENGTH} characters.`,
            code: 'INVALID_REQUEST',
          });
        }
      }
    }

    const hasWeight = total_weight !== undefined;
    const hasUnit = weight_unit !== undefined;
    if (hasWeight !== hasUnit) {
      return res.status(400).json({
        error: 'total_weight and weight_unit must be provided together.',
        code: 'INVALID_REQUEST',
      });
    }

    let weightSlot = '';
    if (hasWeight && hasUnit) {
      if (
        typeof total_weight !== 'number' ||
        !Number.isFinite(total_weight) ||
        total_weight <= 0
      ) {
        return res.status(400).json({
          error: 'total_weight must be a positive finite number.',
          code: 'INVALID_REQUEST',
        });
      }
      if (weight_unit !== 'g' && weight_unit !== 'oz') {
        return res.status(400).json({
          error: "weight_unit must be 'g' or 'oz'.",
          code: 'INVALID_REQUEST',
        });
      }
      if (weight_unit === 'oz') {
        const weightGrams = Math.round(total_weight * OZ_TO_GRAMS);
        weightSlot = `${total_weight} oz (approximately ${weightGrams} g)`;
      } else {
        weightSlot = `${total_weight} g`;
      }
    }

    // ARKit table-plane scale (#3131): optional, validated strictly so a
    // malformed client value is rejected instead of reaching the prompt.
    let parsedScaleContext: FoodPhotoScaleContext | undefined;
    if (!textOnlyMode && scaleContext !== undefined && scaleContext !== null) {
      const scaleResult = foodPhotoScaleContextSchema.safeParse(scaleContext);
      if (!scaleResult.success) {
        return res.status(400).json({
          error: 'Invalid scaleContext.',
          code: 'INVALID_REQUEST',
        });
      }
      const { frameWidthCm, frameHeightCm, cameraDistanceCm } =
        scaleResult.data;
      if (
        frameWidthCm > MAX_SCALE_DIMENSION_CM ||
        frameHeightCm > MAX_SCALE_DIMENSION_CM ||
        (cameraDistanceCm !== undefined &&
          cameraDistanceCm > MAX_SCALE_DIMENSION_CM)
      ) {
        return res.status(400).json({
          error: 'Invalid scaleContext.',
          code: 'INVALID_REQUEST',
        });
      }
      parsedScaleContext = {
        frameWidthCm,
        frameHeightCm,
        ...(cameraDistanceCm !== undefined ? { cameraDistanceCm } : {}),
      };
    }

    try {
      const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
      const result =
        await foodPhotoEstimationService.estimateFoodPhotoNutrition({
          images: photoImages,
          userId: req.userId,
          description:
            typeof description === 'string' ? description.trim() : '',
          weightSlot,
          scaleContext: parsedScaleContext,
          actorIsAdmin: isAdmin,
        });
      if (result.success) {
        return res.status(200).json(result.estimate);
      }
      const status = PHOTO_ESTIMATION_ERROR_HTTP_STATUS[result.code] ?? 500;
      return res
        .status(status)
        .json({ error: result.error, code: result.code });
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /foods/{foodId}:
 *   get:
 *     summary: Get a food by ID
 *     tags: [Nutrition & Meals]
 *     description: Retrieves a specific food item by its ID.
 *     parameters:
 *       - in: path
 *         name: foodId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food to retrieve.
 *     responses:
 *       200:
 *         description: The requested food item.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Food'
 *       400:
 *         description: Food ID is required.
 *       403:
 *         description: User does not have permission to access this resource.
 *       404:
 *         description: Food not found.
 */
router.get('/:foodId', authenticate, async (req, res, next) => {
  const { foodId } = req.params;
  if (!foodId) {
    return res.status(400).json({ error: 'Food ID is required.' });
  }
  try {
    const food = await foodService.getFoodById(req.userId, foodId);
    res.status(200).json(food);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Food not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /foods/{id}:
 *   put:
 *     summary: Update a food
 *     tags: [Nutrition & Meals]
 *     description: Updates an existing food item.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Food'
 *     responses:
 *       200:
 *         description: The updated food item.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Food'
 *       400:
 *         description: Food ID is required.
 *       403:
 *         description: User does not have permission to update this food.
 *       404:
 *         description: Food not found or not authorized to update.
 */
// codeql[js/missing-rate-limiting] enforceFoodUpdateRateLimit (createUserRateLimiter) bounds per-user updates; CodeQL only recognizes express-rate-limit.
router.put(
  '/:id',
  // codeql[js/missing-rate-limiting] enforceFoodUpdateRateLimit below bounds per-user updates.
  authenticate,
  enforceFoodUpdateRateLimit,
  uploadImages,
  // codeql[js/missing-rate-limiting] enforceFoodUpdateRateLimit above bounds per-user updates.
  async (req, res, next) => {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) {
      return res.status(400).json({ error: 'Food ID is required.' });
    }
    let uploadedPaths: string[] = [];
    let foodCommitted = false;
    try {
      const foodData = parseFoodBody(req);

      const stagedFiles = stagedFilesFrom(req);
      if (stagedFiles.length > 0) {
        const foodOwnerId = await foodRepository.getFoodOwnerId(id, req.userId);
        if (!foodOwnerId) {
          return res
            .status(404)
            .json({ error: 'Food not found or not authorized to update.' });
        }
        if (foodOwnerId !== req.userId) {
          return res.status(403).json({
            error: 'Forbidden: You do not have permission to update this food.',
          });
        }
      }

      // `images` is the client's desired order, with __new__<n> placeholders
      // marking where each uploaded file belongs. A client that sends `images`
      // without any files is performing a removal and/or a reorder.
      uploadedPaths = await finalizeUploadedImages(stagedFiles, 'foods', id);
      if (foodData.images !== undefined || uploadedPaths.length > 0) {
        foodData.images = applyImageOrder(foodData.images, uploadedPaths);
      }

      const updatedFood = await foodService.updateFood(
        req.userId,
        id,
        foodData
      );
      foodCommitted = true;
      res.status(200).json(updatedFood);
    } catch (error) {
      if (!foodCommitted) {
        for (const webPath of uploadedPaths) {
          const resolved = resolveUploadPathWithinRoot(webPath);
          if (resolved) {
            await fsp.unlink(resolved).catch(() => {});
            await fsp.rmdir(path.dirname(resolved)).catch(() => {});
          }
        }
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message === 'Food not found or not authorized to update.') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    } finally {
      await cleanupStagedImages(req);
    }
  }
);
/**
 * @swagger
 * /foods/{id}/deletion-impact:
 *   get:
 *     summary: Get food deletion impact
 *     tags: [Nutrition & Meals]
 *     description: Retrieves the impact of deleting a specific food item.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food to check.
 *     responses:
 *       200:
 *         description: The deletion impact report.
 *       400:
 *         description: Food ID is required.
 *       403:
 *         description: User does not have permission to access this resource.
 *       404:
 *         description: Food not found.
 */
/**
 * @swagger
 * /foods/{id}/open-food-facts-photo:
 *   get:
 *     summary: Find a picture on Open Food Facts for a food without one
 *     tags: [Nutrition & Meals]
 *     description: >
 *       Looks the food up on Open Food Facts by its Open Food Facts id or
 *       barcode and returns the product picture, if it has one. Nothing is
 *       saved; set the picture with PUT /foods/{id}. Only for the person's own
 *       foods, and only while an Open Food Facts source is switched on.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *     responses:
 *       200:
 *         description: >
 *           `status` is found, not_found, no_barcode, has_photo or
 *           unavailable; `image_url` is set only when found.
 *       403:
 *         description: The food belongs to someone else.
 *       404:
 *         description: Food not found.
 *       429:
 *         description: Too many lookups.
 */
// codeql[js/missing-rate-limiting] foodPhotoLookupRateLimiter (createUserRateLimiter) bounds per-user lookups; CodeQL only recognizes express-rate-limit.
router.get(
  '/:id/open-food-facts-photo',
  authenticate,
  async (req, res, next) => {
    const retryAfter = foodPhotoLookupRateLimiter.hit(
      req.authenticatedUserId ?? req.userId
    );
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res
        .status(429)
        .json({ error: 'Too many photo lookups. Please try again shortly.' });
    }
    const { id } = req.params;
    if (!z.string().uuid().safeParse(id).success) {
      return res.status(404).json({ error: 'Food not found.' });
    }
    try {
      const result = await findOpenFoodFactsPhoto(
        req.authenticatedUserId ?? req.userId,
        id
      );
      res.status(200).json(result);
    } catch (error) {
      const message = getErrorMessage(error);
      if (message?.startsWith('Forbidden')) {
        return res.status(403).json({ error: message });
      }
      if (message === 'Food not found.') {
        return res.status(404).json({ error: message });
      }
      next(error);
    }
  }
);
router.get('/:id/deletion-impact', authenticate, async (req, res, next) => {
  const { id } = req.params;
  if (!id) {
    return res.status(400).json({ error: 'Food ID is required.' });
  }
  try {
    const impact = await foodService.getFoodDeletionImpact(req.userId, id);
    res.status(200).json(impact);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Food not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /foods/{id}:
 *   delete:
 *     summary: Delete a food
 *     tags: [Nutrition & Meals]
 *     description: Deletes a specific food item.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food to delete.
 *       - in: query
 *         name: mode
 *         schema:
 *           type: string
 *           enum: [hide, delete, delete_with_history]
 *           default: delete
 *         description: >
 *           hide - stop showing the food in search, change nothing else.
 *           delete - remove it from the library and from meals/meal plans;
 *           diary entries are preserved. delete_with_history - also delete the
 *           caller's own diary entries. Another user's diary is never touched;
 *           if anyone else still references the food it is hidden instead.
 *       - in: query
 *         name: forceDelete
 *         schema:
 *           type: boolean
 *         description: Deprecated alias for mode=delete_with_history.
 *     responses:
 *       200:
 *         description: Food deleted successfully.
 *       400:
 *         description: Food ID is required.
 *       403:
 *         description: User does not have permission to delete this food.
 *       404:
 *         description: Food not found.
 */
router.delete('/:id', authenticate, async (req, res, next) => {
  const { id } = req.params;
  const { mode, forceDelete, currentClientDate } = req.query;
  if (!id) {
    return res.status(400).json({ error: 'Food ID is required.' });
  }
  try {
    // `forceDelete=true` is the pre-mode spelling of delete_with_history; keep
    // honouring it so an older client upgrading mid-release behaves the same.
    const requestedMode =
      mode ?? (forceDelete === 'true' ? 'delete_with_history' : 'delete');
    if (!foodService.isFoodDeleteMode(requestedMode)) {
      return res.status(400).json({
        error: 'mode must be one of: hide, delete, delete_with_history.',
      });
    }
    const result = await foodService.deleteFood(
      req.userId,
      id,
      requestedMode,
      typeof currentClientDate === 'string' ? currentClientDate : undefined
    );
    // Based on the result status, return appropriate messages and status codes
    if (
      result.status === 'deleted' ||
      result.status === 'deleted_with_history' ||
      result.status === 'hidden'
    ) {
      res.status(200).json({ message: result.message, status: result.status });
    } else {
      // Fallback for unexpected status
      res
        .status(500)
        .json({ error: 'An unexpected error occurred during deletion.' });
    }
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message === 'Food not found.' ||
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message === 'Food not found or not authorized to delete.'
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /foods/{id}/refresh-from-source:
 *   post:
 *     summary: Refresh food data from its source
 *     tags: [Nutrition & Meals]
 *     description: >
 *       Re-fetches the food's details from the external data source it was
 *       originally imported from (identified by the food's provider_type and
 *       provider_external_id) and returns the updated data. Nothing is saved:
 *       the client applies the data to the open form and persists it on save.
 *       Only the owning user's own foods can be refreshed.
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the food to refresh.
 *     responses:
 *       200:
 *         description: The refreshed food data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 food:
 *                   $ref: '#/components/schemas/Food'
 *       400:
 *         description: Food ID is required, the food has no external source, or no active provider is configured.
 *       403:
 *         description: User does not own this food.
 *       404:
 *         description: Food not found or no longer available at its source.
 */
router.post(
  '/:id/refresh-from-source',
  authenticate,
  async (req, res, next) => {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: 'Food ID is required.' });
    }
    try {
      // RLS-scoped fetch; null means the food is invisible to this data context.
      const food = await foodService.getFoodById(req.userId, id);
      if (!food || !food.provider_type || !food.provider_external_id) {
        return res.status(404).json({ error: 'Food not found.' });
      }
      // Only the owner can refresh their own foods. The fetch above is
      // RLS-scoped, so user_id is present for owned foods and null for
      // system foods, which stay out of scope (no provider_external_id).
      if (food.user_id !== req.userId) {
        return res
          .status(403)
          .json({ error: 'Forbidden: You do not own this food.' });
      }

      const userPrefs = await preferenceService.getUserPreferences(
        req.userId,
        req.userId
      );
      const language = userPrefs?.language || 'en';

      // The foods table only stores the source type and external id, so
      // resolve the caller's active provider row for that type to pass along
      // as providerId. If the user has more than one active provider of the
      // same type, there is no way to tell which one the food was imported
      // from; the first match wins and a warning is logged for visibility.
      const providers =
        await externalProviderService.getExternalDataProvidersForUser(
          req.authenticatedUserId,
          req.authenticatedUserId
        );
      const activeProviders = providers.filter(
        (p) => p.provider_type === food.provider_type && p.is_active
      );
      if (activeProviders.length > 1) {
        log(
          'warn',
          `Multiple active ${food.provider_type} providers for user ${req.authenticatedUserId}; using the first match.`,
          activeProviders.map((p) => ({
            id: p.id,
            provider_name: p.provider_name,
          }))
        );
      }
      const providerId =
        typeof activeProviders[0]?.id === 'string'
          ? activeProviders[0].id
          : undefined;
      if (!isPublicFoodProvider(food.provider_type) && !providerId) {
        return res.status(400).json({
          error: `No active ${food.provider_type} provider is configured.`,
        });
      }

      const refreshed = await fetchProviderFoodDetails({
        credentialUserId: req.authenticatedUserId,
        dataUserId: req.userId,
        providerType: food.provider_type,
        externalId: food.provider_external_id,
        providerId,
        language,
      });
      if (!refreshed) {
        return res.status(404).json({ error: 'Food not found at source.' });
      }

      await enrichWithCustomNutrients(req.userId, [
        refreshed,
      ] as FoodWithProviderNutrients[]);

      const normalized = NormalizedFoodSchema.parse(
        normalizeFoodForResponse(refreshed)
      );
      res.status(200).json({ food: normalized });
    } catch (error: unknown) {
      if (error instanceof Error && error.message === 'Food not found.') {
        return res.status(404).json({ error: 'Food not found.' });
      }
      if (error instanceof Error && error.name === 'ZodError') {
        log('error', 'refresh-from-source response validation failed:', error);
        next(
          Object.assign(new Error('Internal response validation failed'), {
            status: 500,
          })
        );
        return;
      }
      if (
        error instanceof Error &&
        typeof (error as unknown as Record<string, unknown>).status === 'number'
      ) {
        const status = (error as unknown as Record<string, unknown>)
          .status as number;
        if (status >= 500) {
          // Server-side/upstream failure: keep the full error server-side and
          // return a generic message so internal details (URLs, provider
          // payloads) are not leaked to the client.
          log('error', 'refresh-from-source upstream failure:', error);
          res.status(status).json({
            error: 'Failed to refresh food from source.',
          });
          return;
        }
        res.status(status).json({ error: error.message });
        return;
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /foods/import-from-csv:
 *   post:
 *     summary: Import foods from CSV
 *     tags: [Nutrition & Meals]
 *     description: Imports a list of foods from a CSV file.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               foods:
 *                 type: array
 *                 items:
 *                   $ref: '#/components/schemas/Food'
 *     responses:
 *       200:
 *         description: Food data imported successfully.
 *       400:
 *         description: Food data is required.
 */
router.post('/import-from-csv', authenticate, async (req, res, next) => {
  const retryAfter = foodImportRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    return res
      .status(429)
      .json({ error: 'Too many food imports. Please try again shortly.' });
  }
  // req.body is undefined for a non-JSON content-type; default to {} so a
  // malformed request hits the 400 below instead of a raw destructure 500.
  const { foods, overwrite } = req.body ?? {};
  if (!Array.isArray(foods)) {
    return res.status(400).json({ error: 'Food data must be an array.' });
  }
  if (foods.length > FOOD_IMPORT_MAX_ROWS) {
    return res.status(400).json({
      error: `Too many foods in one request (maximum ${FOOD_IMPORT_MAX_ROWS}).`,
    });
  }
  if (
    foods.some(
      (food) => !food || typeof food !== 'object' || Array.isArray(food)
    )
  ) {
    return res.status(400).json({ error: 'Each food must be an object.' });
  }
  try {
    await foodService.importFoodsInBulk(req.userId, foods, overwrite === true);
    res.status(200).json({ message: 'Food data imported successfully.' });
  } catch (error) {
    const status =
      error && typeof error === 'object' && 'status' in error
        ? (error as { status?: number }).status
        : undefined;
    if (status === 429) {
      res.set('Retry-After', '1');
      return res.status(429).json({
        error:
          error instanceof Error
            ? error.message
            : 'Another food import is already running. Please try again shortly.',
      });
    }
    if (
      error instanceof Error &&
      (error.name === 'ValidationError' || status === 400)
    ) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /foods/needs-review:
 *   get:
 *     summary: Get foods needing review
 *     tags: [Nutrition & Meals]
 *     description: Retrieves a list of foods that need to be reviewed.
 *     responses:
 *       200:
 *         description: A list of foods needing review.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Food'
 */
router.get('/needs-review', authenticate, async (req, res, next) => {
  try {
    const foodsNeedingReview = await foodService.getFoodsNeedingReview(
      req.userId
    );
    res.status(200).json(foodsNeedingReview);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /foods/update-snapshot:
 *   post:
 *     summary: Update food entries snapshot
 *     tags: [Nutrition & Meals]
 *     description: Updates the snapshot of food entries.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               foodId:
 *                 type: string
 *                 format: uuid
 *               variantId:
 *                 type: string
 *                 format: uuid
 *               syncImages:
 *                 type: boolean
 *                 default: true
 *                 description: >
 *                   When true (the default), past entries are forced onto the
 *                   food's current photos, replacing photos the user set on
 *                   individual diary entries; the replaced files are unlinked.
 *                   When false, nutrition is rewritten and every entry keeps
 *                   the photo it is showing.
 *     responses:
 *       200:
 *         description: The result of the snapshot update.
 *       400:
 *         description: foodId is required.
 */
router.post('/update-snapshot', authenticate, async (req, res, next) => {
  const { foodId, variantId, syncImages } = req.body;
  if (!foodId) {
    return res.status(400).json({ error: 'foodId is required.' });
  }
  // Rejected rather than coerced: every non-empty string is truthy, so a
  // stringly-typed `"false"` would silently select the path that overwrites
  // and deletes diary-specific photos.
  if (syncImages !== undefined && typeof syncImages !== 'boolean') {
    return res.status(400).json({ error: 'syncImages must be a boolean.' });
  }
  try {
    const result = await foodService.updateFoodEntriesSnapshot(
      req.userId,
      foodId,
      variantId,
      // Defaults to true so a client that predates this flag keeps syncing
      // photos, which is what it has always done.
      syncImages ?? true
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

router.post('/sync-allergens', authenticate, async (req, res, next) => {
  try {
    const result = await backfillOffAllergens(req.userId);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

export default router;
