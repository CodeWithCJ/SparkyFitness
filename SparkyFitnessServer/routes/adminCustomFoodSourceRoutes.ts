import express from 'express';
import {
  CustomFoodSourceConfigSchema,
  CustomFoodSourceTestRequestSchema,
} from '@workspace/shared';
import { authenticate, isAdmin } from '../middleware/authMiddleware.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import { log } from '../config/logging.js';
import customFoodSourceService, {
  CustomFoodSourceError,
} from '../services/customFoodSourceService.js';

const router = express.Router();
const adminCustomFoodSourceRateLimiter = createUserRateLimiter(60, 60_000);

const enforceAdminCustomFoodSourceRateLimit: express.RequestHandler = (
  req,
  res,
  next
) => {
  const retryAfter = adminCustomFoodSourceRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many custom food source requests. Please try again shortly.',
    });
    return;
  }
  next();
};

// Instance-wide admin-only configuration (#2455).
// codeql[js/missing-rate-limiting] enforceAdminCustomFoodSourceRateLimit (createUserRateLimiter) bounds per-user requests; CodeQL only recognizes express-rate-limit.
router.use(authenticate); // codeql[js/missing-rate-limiting] enforceAdminCustomFoodSourceRateLimit below bounds per-user requests; CodeQL only recognizes express-rate-limit.
router.use(enforceAdminCustomFoodSourceRateLimit);
router.use(isAdmin); // codeql[js/missing-rate-limiting] enforceAdminCustomFoodSourceRateLimit above bounds per-user requests; CodeQL only recognizes express-rate-limit.

function handleRouteError(
  error: unknown,
  res: express.Response,
  fallbackMessage: string
): void {
  if (error instanceof CustomFoodSourceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const status =
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as { status?: unknown }).status === 'number'
      ? (error as { status: number }).status
      : 500;
  const message =
    status >= 400 && status < 500 && error instanceof Error
      ? error.message
      : fallbackMessage;
  log(
    'error',
    `${fallbackMessage}: ${error instanceof Error ? error.message : String(error)}`
  );
  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: status >= 400 && status < 500 ? message : fallbackMessage,
  });
}

/**
 * @swagger
 * /admin/custom-food-source:
 *   get:
 *     summary: Get the instance custom food source configuration (Admin Only)
 *     description: Header values are masked. Admin-only instance setting.
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Current configuration, or configured false.
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 */
router.get('/', async (_req, res) => {
  try {
    const config = await customFoodSourceService.getAdminConfig();
    res.status(200).json(config);
  } catch (error) {
    handleRouteError(
      error,
      res,
      'Error retrieving custom food source configuration'
    );
  }
});

/**
 * @swagger
 * /admin/custom-food-source:
 *   put:
 *     summary: Save the instance custom food source (Admin Only)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, searchUrlTemplate]
 *             properties:
 *               name:
 *                 type: string
 *               searchUrlTemplate:
 *                 type: string
 *                 description: HTTP(S) URL template containing {{query}}.
 *               method:
 *                 type: string
 *                 enum: [GET, POST]
 *               headers:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *                 description: Header map; masked values keep the saved value.
 *               bodyTemplate:
 *                 type: string
 *                 nullable: true
 *               resultsPath:
 *                 type: string
 *               fieldMap:
 *                 type: object
 *               nutritionBasis:
 *                 type: string
 *                 enum: [perServing, per100g]
 *     responses:
 *       200:
 *         description: Saved configuration with headers masked.
 *       400:
 *         description: Invalid configuration.
 *       403:
 *         description: Forbidden or blocked URL.
 */
router.put('/', async (req, res) => {
  try {
    const parsed = CustomFoodSourceConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid custom food source configuration',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const adminUserId = req.authenticatedUserId ?? req.userId;
    const saved = await customFoodSourceService.saveCustomFoodSourceConfig(
      parsed.data,
      adminUserId
    );
    res.status(200).json(saved);
  } catch (error) {
    handleRouteError(
      error,
      res,
      'Error saving custom food source configuration'
    );
  }
});

/**
 * @swagger
 * /admin/custom-food-source:
 *   delete:
 *     summary: Remove the instance custom food source (Admin Only)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Configuration removed.
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 */
router.delete('/', async (_req, res) => {
  try {
    const cleared =
      await customFoodSourceService.deleteCustomFoodSourceConfig();
    res.status(200).json(cleared);
  } catch (error) {
    handleRouteError(
      error,
      res,
      'Error deleting custom food source configuration'
    );
  }
});

/**
 * @swagger
 * /admin/custom-food-source/test:
 *   post:
 *     summary: Test a custom food source search (Admin Only)
 *     description: Runs a search with a draft or saved configuration and returns a mapped preview plus diagnostics.
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sampleQuery:
 *                 type: string
 *               config:
 *                 type: object
 *     responses:
 *       200:
 *         description: Mapped preview results and diagnostics.
 *       400:
 *         description: Invalid request or configuration.
 *       502:
 *         description: Upstream request failed.
 *       504:
 *         description: Upstream request timed out.
 */
router.post('/test', async (req, res) => {
  try {
    const parsed = CustomFoodSourceTestRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid custom food source test request',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const result = await customFoodSourceService.testCustomFoodSource(
      parsed.data
    );
    res.status(200).json(result);
  } catch (error) {
    handleRouteError(error, res, 'Error testing custom food source');
  }
});

export default router;
