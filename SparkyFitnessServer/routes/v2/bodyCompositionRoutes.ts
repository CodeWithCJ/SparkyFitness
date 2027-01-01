import express from 'express';
import type { Request } from 'express';
import rateLimit from 'express-rate-limit';
import {
  bodyCompositionScanRequestSchema,
  compareDays,
  importBodyCompositionBodySchema,
  todayInZone,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { clearUserTdeeCache } from '../../services/AdaptiveTdeeService.js';
import { scanBodyCompositionSheet } from '../../services/bodyCompositionScanService.js';
import { importBodyComposition } from '../../services/bodyCompositionImportService.js';
import type { DocumentScanErrorCategory } from '../../services/documentScanService.js';
import { resolveIsAdmin } from '../../utils/adminCheck.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';

const router = express.Router();

/** Each scan reads a document and calls the user's AI provider, so keep it modest. */
export const SCAN_RATE_LIMIT_MAX = 10;
export const SCAN_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const bodyCompositionScanRateLimiter = createUserRateLimiter(
  SCAN_RATE_LIMIT_MAX,
  SCAN_RATE_LIMIT_WINDOW_MS
);

const SCAN_ERROR_HTTP_STATUS: Record<DocumentScanErrorCategory, number> = {
  no_ai_configured: 422,
  unsupported_provider: 422,
  api_key_missing: 422,
  custom_url_missing: 422,
  private_network_forbidden: 403,
  unsupported_media: 400,
  image_too_large: 400,
  document_too_large: 400,
  unreadable_pdf: 422,
  refused: 422,
  truncated: 422,
  no_content: 422,
  parse_error: 422,
  upstream_error: 502,
  timeout: 504,
  busy: 503,
};

/** Per address, ahead of the sign-in and database work of every route here. */
router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
  })
);
router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('checkin'));

const todayFor = async (req: Request) =>
  todayInZone(await loadUserTimezone(req.userId));

/**
 * @swagger
 * /v2/body-composition/scan:
 *   post:
 *     summary: Read a body composition result sheet with the user's AI provider
 *     description: >
 *       Reads a PDF or a photo of a result sheet and returns the values for the
 *       person to review. Nothing is stored.
 *     tags: [Wellness & Metrics]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [document, mime_type]
 *             properties:
 *               document: { type: string, description: Base64 of the file. }
 *               mime_type: { type: string }
 *     responses:
 *       200: { description: The values read, and a scanned PDF's first page. }
 *       400: { description: Invalid request, or a file that is too large or not supported. }
 *       403: { description: Missing check-in permission. }
 *       422: { description: No AI service is set up, or the sheet could not be read. }
 *       429: { description: Too many scans. }
 *       502: { description: The AI provider failed. }
 *       503: { description: Too many PDFs are being read at the same time. }
 *       504: { description: The AI provider timed out. }
 */
// POST /api/v2/body-composition/scan
router.post('/scan', async (req, res, next) => {
  try {
    const body = bodyCompositionScanRequestSchema.safeParse(req.body);
    if (!body.success) {
      return res
        .status(400)
        .json({ error: 'Invalid request', details: body.error.flatten() });
    }
    const retryAfter = bodyCompositionScanRateLimiter.hit(req.userId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res
        .status(429)
        .json({ error: 'Too many scans. Try again shortly.' });
    }
    const result = await scanBodyCompositionSheet({
      base64Document: body.data.document,
      mimeType: body.data.mime_type,
      userId: req.userId,
      actorIsAdmin: await resolveIsAdmin(req.user, req.authenticatedUserId),
      today: await todayFor(req),
    });
    if (!result.success) {
      return res
        .status(SCAN_ERROR_HTTP_STATUS[result.category] ?? 500)
        .json({ error: result.error });
    }
    res.json({ scan: result.scan, page_image: result.page_image });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/body-composition/import:
 *   post:
 *     summary: Save the reviewed values of one result sheet
 *     description: >
 *       Saves every value or none. A value the day already holds is kept unless
 *       its item says to replace it. Masses are in kg.
 *     tags: [Wellness & Metrics]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [entry_date, items]
 *             properties:
 *               entry_date: { type: string, format: date }
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [field, value]
 *                   properties:
 *                     field:
 *                       type: string
 *                       enum: [weight, body_fat_percentage, body_fat_mass, skeletal_muscle_mass, total_body_water, visceral_fat_level, visceral_fat_area, bmr, lean_body_mass, dry_lean_mass, intracellular_water, extracellular_water, ecw_tbw_ratio, smi]
 *                     value: { type: number }
 *                     replace: { type: boolean, default: false }
 *                     destination:
 *                       description: >
 *                         For a custom measurement: an existing one by
 *                         category_id, or the name of one to find or create.
 *                         Left out, the usual measurement is used.
 *                       oneOf:
 *                         - type: object
 *                           required: [category_id]
 *                           properties:
 *                             category_id: { type: string, format: uuid }
 *                         - type: object
 *                           required: [name]
 *                           properties:
 *                             name: { type: string, maxLength: 50 }
 *     responses:
 *       200: { description: The fields saved, and those kept as they were. }
 *       400: { description: Invalid body, a future date, or a value that cannot be saved. }
 *       403: { description: Missing check-in permission. }
 */
// POST /api/v2/body-composition/import
router.post('/import', async (req, res, next) => {
  try {
    const body = importBodyCompositionBodySchema.safeParse(req.body);
    if (!body.success) {
      return res
        .status(400)
        .json({ error: 'Invalid request', details: body.error.flatten() });
    }
    if (compareDays(body.data.entry_date, await todayFor(req)) > 0) {
      return res
        .status(400)
        .json({ error: 'The test date cannot be after today' });
    }
    const result = await importBodyComposition(
      req.userId,
      req.originalUserId || req.userId,
      body.data
    );
    // Weight and BMR feed the adaptive TDEE, as in an ordinary check-in save.
    clearUserTdeeCache(req.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

export default router;
