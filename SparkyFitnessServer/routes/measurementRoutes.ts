import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import measurementService from '../services/measurementService.js';
import { CustomCategoryExistsError } from '../utils/errors.js';
import { log } from '../config/logging.js';
import {
  UpsertWaterIntakeBodySchema,
  UpdateWaterIntakeBodySchema,
  UpsertCheckInBodySchema,
  UpdateCheckInBodySchema,
  CreateCustomCategoryBodySchema,
  UpdateCustomCategoryBodySchema,
  UpsertCustomEntryBodySchema,
  DateParamSchema,
  UuidParamSchema,
  DateRangeParamSchema,
  CustomMeasurementsRangeParamSchema,
  LatestCustomEntryQuerySchema,
  ImportHealthDataBodySchema,
} from '../schemas/measurementSchemas.js';
import {
  isDayString,
  customCategoryDeleteModeSchema,
  customMeasurementDayQuerySchema,
  routineLogRequestSchema,
} from '@workspace/shared';
import { canAccessUserData } from '../utils/permissionUtils.js';
import { clearUserTdeeCache } from '../services/AdaptiveTdeeService.js';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../utils/clientIp.js';
import { textQueryParam } from '../utils/queryParams.js';
const router = express.Router();
// Keep unauthenticated bursts off the routine check-in endpoints.
const routinesRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
/**
 * @swagger
 * /measurements/health-data:
 *   post:
 *     summary: Submit health data via API Key
 *     tags: [Wellness & Metrics]
 *     description: Receives health data (e.g., from a mobile app) via an authorized API key.
 *     security:
 *       - apiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: array
 *             items:
 *               type: object
 *               description: Flexible health data object.
 *     responses:
 *       200:
 *         description: >
 *           Request processed. Per-record outcomes are reported in the body:
 *           `processed` lists successful records, `errors` lists rejected
 *           records with their reasons, and `skipped` lists records that were
 *           intentionally not written (e.g. Nutrition records without a
 *           source_id). `errors` and `skipped` are always present, possibly
 *           empty. A 200 response with a non-empty `errors` array means the
 *           remaining records were still saved.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 processed:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       type:
 *                         type: string
 *                       status:
 *                         type: string
 *                         enum: [success]
 *                       data:
 *                         type: object
 *                 errors:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       error:
 *                         type: string
 *                       entry:
 *                         type: object
 *                 skipped:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       reason:
 *                         type: string
 *                       entry:
 *                         type: object
 *       400:
 *         description: Malformed request body (invalid JSON, or entries that are not non-null objects).
 *       401:
 *         description: Unauthorized (missing or invalid API key).
 *       403:
 *         description: Forbidden (API key lacks write permission).
 */
router.post(
  '/health-data',
  express.text({ type: '*/*' }),
  async (req, res, next) => {
    const rawBody = req.body;
    let healthDataArray = [];
    if (typeof rawBody === 'object' && rawBody !== null) {
      if (Array.isArray(rawBody)) {
        healthDataArray = rawBody;
      } else {
        healthDataArray = [rawBody];
      }
    } else if (typeof rawBody === 'string') {
      if (rawBody.startsWith('[') && rawBody.endsWith(']')) {
        try {
          healthDataArray = JSON.parse(rawBody);
        } catch {
          return res.status(400).json({ error: 'Invalid JSON array format.' });
        }
      } else if (rawBody.includes('}{')) {
        const jsonStrings = rawBody
          .split('}{')
          .map((part: string, index: number, arr: string[]) => {
            if (index === 0) return part + '}';
            if (index === arr.length - 1) return '{' + part;
            return '{' + part + '}';
          });
        for (const jsonStr of jsonStrings) {
          try {
            healthDataArray.push(JSON.parse(jsonStr));
          } catch (parseError) {
            log(
              'error',
              `Error parsing individual concatenated JSON string (length ${jsonStr.length}):`,
              parseError
            );
          }
        }
      } else {
        try {
          healthDataArray.push(JSON.parse(rawBody));
        } catch {
          return res.status(400).json({ error: 'Invalid single JSON format.' });
        }
      }
    } else {
      return res.status(400).json({ error: 'Invalid request body format.' });
    }
    if (
      healthDataArray.some(
        (item: unknown) => typeof item !== 'object' || item === null
      )
    ) {
      return res.status(400).json({
        error:
          'Invalid health data format. All entries must be non-null objects.',
      });
    }
    try {
      // Backwards compatibility (issue #1903): clients on the seconds-based set
      // model send X-Workout-Model-Version: 2 (or higher). Older clients omit
      // the header and send per-set duration in minutes.
      const workoutModelVersion =
        Number(req.header('x-workout-model-version')) || 1;
      const result = await measurementService.processHealthData(
        healthDataArray,

        req.userId,

        req.originalUserId || req.userId,
        { legacyWorkoutSetMinutes: workoutModelVersion < 2 }
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/import-health-data:
 *   post:
 *     summary: Import health data from a CSV (session authenticated)
 *     tags: [Wellness & Metrics]
 *     description: >
 *       Bulk-imports client-parsed health data rows (body measurements, sleep,
 *       vitals, daily activity totals, hydration) through the same
 *       processHealthData pipeline used by mobile sync. Rows without a `source`
 *       default to `CSV_Import` so re-imports dedup on the same natural keys.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [items]
 *             properties:
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   description: Flat health data object (type + value/date + optional unit/source).
 *     responses:
 *       200:
 *         description: >
 *           Request processed. Per-record outcomes are reported in the body:
 *           `processed`, `errors`, and `skipped`. A 200 with a non-empty
 *           `errors` array means the remaining rows were still saved.
 *       400:
 *         description: Malformed request body (fails schema validation).
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden (lacks checkin permission).
 */
router.post(
  '/import-health-data',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const parsed = ImportHealthDataBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues.map((i) => i.message).join(', '),
      });
    }
    // Default the source per row so re-imports dedup on the same natural key
    // that mobile sync relies on. Keep processHealthData itself untouched.
    const items = parsed.data.items.map((item) => ({
      ...item,
      source: item.source || 'CSV_Import',
    }));
    try {
      const result = await measurementService.processHealthData(
        items,
        req.userId,
        req.authenticatedUserId || req.userId
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/water-intake/{date}:
 *   get:
 *     summary: Get water intake for a date
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Date in YYYY-MM-DD format.
 *       - in: query
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Optional user ID to fetch water intake for (requires diary permission).
 *     responses:
 *       200:
 *         description: Aggregated water intake for the date.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 water_ml:
 *                   type: number
 *                   description: Total water consumed in milliliters.
 *       400:
 *         description: Invalid date format.
 *       403:
 *         description: Forbidden.
 */
router.get(
  '/water-intake/:date',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = DateParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { date } = paramResult.data;
    const { userId } = req.query;

    const targetUserId = userId || req.userId;
    // Permission check if explicit userId is provided

    if (userId && userId !== req.userId) {
      const hasPermission = await { canAccessUserData }.canAccessUserData(
        userId,
        'diary',

        req.authenticatedUserId || req.userId
      ); // Assuming diary permission covers water log
      if (!hasPermission) return res.status(403).json({ error: 'Forbidden' });
    }
    try {
      const waterData = await measurementService.getWaterIntake(
        req.userId,
        String(targetUserId),
        date
      );
      res.status(200).json(waterData);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/water-intake:
 *   post:
 *     summary: Upsert water intake
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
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
 *                 description: Date in YYYY-MM-DD format.
 *               change_drinks:
 *                 type: number
 *                 description: Number of drinks to add (positive) or remove (negative).
 *               container_id:
 *                 type: number
 *                 nullable: true
 *                 description: The water container ID used for volume calculation.
 *               user_id:
 *                 type: string
 *                 format: uuid
 *                 description: Optional target user ID (requires checkin permission).
 *               client_id:
 *                 type: string
 *                 format: uuid
 *                 description: Optional idempotency key. Only valid with change_drinks of 1. A repeat returns the current totals without logging another drink.
 *             required: [entry_date, change_drinks, container_id]
 *     responses:
 *       200:
 *         description: Water intake upserted successfully.
 *       400:
 *         description: Validation error.
 *       403:
 *         description: Forbidden.
 */
router.post(
  '/water-intake',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const bodyResult = UpsertWaterIntakeBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { entry_date, change_drinks, container_id, user_id, client_id } =
      bodyResult.data;

    const targetUserId = user_id || req.userId;
    // Check permission if explicitly management for another user

    if (user_id && user_id !== req.userId) {
      const hasPermission = await { canAccessUserData }.canAccessUserData(
        user_id,
        'checkin',

        req.authenticatedUserId || req.userId
      ); // Corrected to 'checkin'
      if (!hasPermission) return res.status(403).json({ error: 'Forbidden' });
    }
    try {
      const result = await measurementService.upsertWaterIntake(
        targetUserId,

        req.originalUserId || req.userId,
        entry_date,
        change_drinks,
        container_id ?? null,
        client_id ?? null
      );
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/water-intake/entry/{id}:
 *   get:
 *     summary: Get a specific water intake entry by ID
 *     tags: [Wellness & Metrics]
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
 *         description: The water intake entry.
 */
router.get(
  '/water-intake/entry/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    try {
      const entry = await measurementService.getWaterIntakeEntryById(
        req.userId,
        id
      );
      res.status(200).json(entry);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message === 'Water intake entry not found.') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/water-intake/{id}:
 *   put:
 *     summary: Update a water intake entry
 *     tags: [Wellness & Metrics]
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
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               water_ml:
 *                 type: number
 *                 description: Water amount in milliliters.
 *               entry_date:
 *                 type: string
 *                 format: date
 *                 description: Date in YYYY-MM-DD format.
 *               source:
 *                 type: string
 *                 description: Source of the water intake entry (e.g. manual, healthkit).
 *     responses:
 *       200:
 *         description: Water intake entry updated successfully.
 *       400:
 *         description: Validation error.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Water intake entry not found.
 */
router.put(
  '/water-intake/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    const bodyResult = UpdateWaterIntakeBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const updateData = bodyResult.data;
    try {
      // @ts-expect-error TS(2554): Expected 4 arguments, but got 3.
      const updatedEntry = await measurementService.updateWaterIntake(
        req.userId,
        id,
        updateData
      );
      res.status(200).json(updatedEntry);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
        'Water intake entry not found or not authorized to update.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/water-intake/{id}:
 *   delete:
 *     summary: Delete a water intake entry
 *     tags: [Wellness & Metrics]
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
 *         description: Water intake entry deleted successfully.
 */
router.delete(
  '/water-intake/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    try {
      // @ts-expect-error TS(2554): Expected 3 arguments, but got 2.
      const result = await measurementService.deleteWaterIntake(req.userId, id);
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message === 'Water intake entry not found.' ||
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
          'Water intake entry not found or not authorized to delete.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/check-in:
 *   post:
 *     summary: Upsert check-in measurements
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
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
 *                 description: Date in YYYY-MM-DD format.
 *               weight:
 *                 type: number
 *                 nullable: true
 *               neck:
 *                 type: number
 *                 nullable: true
 *               waist:
 *                 type: number
 *                 nullable: true
 *               hips:
 *                 type: number
 *                 nullable: true
 *               steps:
 *                 type: number
 *                 nullable: true
 *               height:
 *                 type: number
 *                 nullable: true
 *               body_fat_percentage:
 *                 type: number
 *                 nullable: true
 *             required: [entry_date]
 *     responses:
 *       200:
 *         description: Check-in measurements upserted successfully.
 *       400:
 *         description: Validation error.
 */
router.post(
  '/check-in',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const bodyResult = UpsertCheckInBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { entry_date, ...measurements } = bodyResult.data;
    try {
      const result = await measurementService.upsertCheckInMeasurements(
        req.userId,

        req.originalUserId || req.userId,
        entry_date,
        measurements
      );
      clearUserTdeeCache(req.userId);
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/check-in/latest-on-or-before-date:
 *   get:
 *     summary: Get latest check-in measurements on or before a date
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: The latest check-in measurements.
 */
router.get(
  '/check-in/latest-on-or-before-date',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const queryResult = DateParamSchema.safeParse(req.query);
    if (!queryResult.success) {
      return res.status(400).json({
        error: queryResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { date } = queryResult.data;
    try {
      const measurement =
        await measurementService.getLatestCheckInMeasurementsOnOrBeforeDate(
          req.originalUserId || req.userId,

          req.userId,
          date
        );
      res.status(200).json(measurement);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/check-in/{date}:
 *   get:
 *     summary: Get check-in measurements for a specific date
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Date in YYYY-MM-DD format.
 *       - in: query
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Optional user ID to fetch measurements for (requires checkin permission).
 *     responses:
 *       200:
 *         description: Check-in measurements for the date.
 *       400:
 *         description: Invalid date format.
 *       403:
 *         description: Forbidden.
 */
router.get(
  '/check-in/:date',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = DateParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { date } = paramResult.data;
    const { userId } = req.query; // Check query param

    const targetUserId = userId || req.userId;
    // Permission check if explicit userId is provided

    if (userId && userId !== req.userId) {
      const hasPermission = await { canAccessUserData }.canAccessUserData(
        userId,
        'checkin',

        req.authenticatedUserId || req.userId
      ); // Corrected to 'checkin'
      if (!hasPermission) return res.status(403).json({ error: 'Forbidden' });
    }
    try {
      const measurement = await measurementService.getCheckInMeasurements(
        req.originalUserId || req.userId,
        targetUserId,
        date
      );
      res.status(200).json(measurement);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/check-in/{id}:
 *   put:
 *     summary: Update a check-in measurement entry
 *     tags: [Wellness & Metrics]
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
 *                 description: Date in YYYY-MM-DD format.
 *               weight:
 *                 type: number
 *               neck:
 *                 type: number
 *               waist:
 *                 type: number
 *               hips:
 *                 type: number
 *               steps:
 *                 type: number
 *               height:
 *                 type: number
 *               body_fat_percentage:
 *                 type: number
 *             required: [entry_date]
 *     responses:
 *       200:
 *         description: Measurement updated successfully.
 *       400:
 *         description: Validation error or missing entry_date.
 *       404:
 *         description: Check-in measurement not found.
 */
router.put(
  '/check-in/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    const bodyResult = UpdateCheckInBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { entry_date, ...updateData } = bodyResult.data;
    if (!entry_date) {
      return res.status(400).json({ error: 'Entry date is required.' });
    }
    try {
      const updatedMeasurement =
        await measurementService.updateCheckInMeasurements(
          req.userId,
          req.originalUserId || req.userId,
          entry_date,
          updateData,
          id
        );
      clearUserTdeeCache(req.userId);
      res.status(200).json(updatedMeasurement);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
        'Check-in measurement not found or not authorized to update.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/check-in/{id}:
 *   delete:
 *     summary: Delete a check-in measurement entry
 *     tags: [Wellness & Metrics]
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
 *         description: Measurement deleted successfully.
 */
router.delete(
  '/check-in/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    try {
      const result = await measurementService.deleteCheckInMeasurements(
        req.userId,
        id,
        req.originalUserId || req.userId
      );
      clearUserTdeeCache(req.userId);
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message === 'Check-in measurement not found.' ||
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
          'Check-in measurement not found or not authorized to delete.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-categories:
 *   get:
 *     summary: Get all custom measurement categories
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: A list of custom measurement categories.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/CustomMeasurementCategory'
 */
router.get(
  '/custom-categories',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const categories = await measurementService.getCustomCategories(
        req.authenticatedUserId ?? req.userId,
        req.userId
      );
      res.status(200).json(categories);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-categories:
 *   post:
 *     summary: Create a new custom measurement category
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               display_name:
 *                 type: string
 *                 nullable: true
 *               frequency:
 *                 type: string
 *                 enum: [All, Daily, Hourly]
 *                 description: Tracking frequency. All is shown as Unlimited in the apps.
 *               measurement_type:
 *                 type: string
 *               data_type:
 *                 type: string
 *                 nullable: true
 *                 description: Data type (e.g. numeric, boolean, text).
 *             required: [name, frequency, measurement_type]
 *     responses:
 *       201:
 *         description: Custom category created successfully.
 *       400:
 *         description: Validation error.
 *       409:
 *         description: A category with that name already exists.
 */
router.post(
  '/custom-categories',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const bodyResult = CreateCustomCategoryBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    try {
      const newCategory = await measurementService.createCustomCategory(
        req.userId,

        req.originalUserId || req.userId,

        { ...bodyResult.data, user_id: req.userId }
      );
      res.status(201).json(newCategory);
    } catch (error) {
      if (error instanceof CustomCategoryExistsError) {
        return res.status(409).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/routines:
 *   get:
 *     summary: List routine trackers with due, done and streak state for a day
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Calendar day (YYYY-MM-DD).
 *     responses:
 *       200:
 *         description: Every routine category with due, done and streak.
 *       400:
 *         description: The date query parameter was missing or not a valid YYYY-MM-DD day.
 *       403:
 *         description: Forbidden (lacks checkin permission).
 */
router.get(
  '/routines',
  routinesRateLimiter,
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const date = req.query.date;
    if (typeof date !== 'string' || !isDayString(date)) {
      return res
        .status(400)
        .json({ error: 'date must be a valid YYYY-MM-DD day.' });
    }
    try {
      const result = await measurementService.getRoutinesForDay(
        req.authenticatedUserId || req.originalUserId || req.userId,
        req.userId,
        date
      );
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Forbidden')) {
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/routines/{id}/log:
 *   put:
 *     summary: Tick or untick a routine for a day
 *     tags: [Wellness & Metrics]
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
 *               date:
 *                 type: string
 *                 format: date
 *               done:
 *                 type: boolean
 *             required: [date, done]
 *     responses:
 *       200:
 *         description: Routine tick stored (a repeat replaces the same day's value). Returns id, date, done and the updated routine with its due state and streak.
 *       400:
 *         description: Validation error.
 *       404:
 *         description: Routine not found.
 *       403:
 *         description: Forbidden (lacks checkin permission).
 */
router.put(
  '/routines/:id/log',
  routinesRateLimiter,
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const bodyResult = routineLogRequestSchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    try {
      const result = await measurementService.logRoutine(
        req.userId,
        paramResult.data.id,
        bodyResult.data.date,
        bodyResult.data.done
      );
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Forbidden')) {
        return res.status(403).json({ error: error.message });
      }
      if (error instanceof Error && error.message === 'Routine not found.') {
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-entries:
 *   post:
 *     summary: Upsert a custom measurement entry
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               category_id:
 *                 type: string
 *                 format: uuid
 *               value:
 *                 oneOf:
 *                   - type: number
 *                   - type: string
 *                 description: Measurement value (type depends on category data_type).
 *               entry_date:
 *                 type: string
 *                 format: date
 *                 description: Date in YYYY-MM-DD format.
 *               entry_hour:
 *                 type: integer
 *                 nullable: true
 *                 description: Hour of day (0-23) for hourly measurements.
 *               entry_timestamp:
 *                 type: string
 *                 format: date-time
 *                 description: Full timestamp for the entry.
 *               notes:
 *                 type: string
 *               source:
 *                 type: string
 *                 description: Source of the entry (e.g. manual, healthkit).
 *             required: [category_id, value, entry_date]
 *     responses:
 *       201:
 *         description: Custom entry upserted successfully.
 *       400:
 *         description: Validation error.
 */
router.post(
  '/custom-entries',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const bodyResult = UpsertCustomEntryBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    try {
      const newEntry = await measurementService.upsertCustomMeasurementEntry(
        req.userId,

        req.originalUserId || req.userId,
        bodyResult.data
      );
      res.status(201).json(newEntry);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-entries/{id}:
 *   delete:
 *     summary: Delete a custom measurement entry
 *     tags: [Wellness & Metrics]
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
 *         description: Entry deleted successfully.
 */
router.delete(
  '/custom-entries/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    try {
      const result = await measurementService.deleteCustomMeasurementEntry(
        req.userId,
        id,
        req.authenticatedUserId || req.originalUserId || req.userId
      );
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message === 'Custom measurement entry not found.' ||
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
          'Custom measurement entry not found or not authorized to delete.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-categories/{id}:
 *   put:
 *     summary: Update a custom measurement category
 *     tags: [Wellness & Metrics]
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
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               display_name:
 *                 type: string
 *                 nullable: true
 *               frequency:
 *                 type: string
 *                 enum: [All, Daily, Hourly]
 *                 description: Tracking frequency. An empty string leaves it unchanged.
 *               measurement_type:
 *                 type: string
 *               data_type:
 *                 type: string
 *                 nullable: true
 *               is_archived:
 *                 type: boolean
 *                 description: Set to false to show a hidden category again.
 *     responses:
 *       200:
 *         description: Category updated successfully.
 *       400:
 *         description: Validation error.
 *       404:
 *         description: Custom category not found.
 */
router.put(
  '/custom-categories/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    const bodyResult = UpdateCustomCategoryBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return res.status(400).json({
        error: bodyResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const updateData = bodyResult.data;
    try {
      const updatedCategory = await measurementService.updateCustomCategory(
        req.userId,
        id,
        updateData,
        req.authenticatedUserId || req.originalUserId || req.userId
      );
      res.status(200).json(updatedCategory);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
        'Custom category not found or not authorized to update.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-categories/{id}:
 *   delete:
 *     summary: Hide a custom measurement category or permanently delete it and its readings
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: mode
 *         schema:
 *           type: string
 *           enum: [hide, delete_with_history]
 *           default: hide
 *     responses:
 *       200:
 *         description: Category hidden or permanently deleted.
 *       400:
 *         description: Invalid mode or category ID.
 */
router.delete(
  '/custom-categories/:id',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = UuidParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { id } = paramResult.data;
    const mode = customCategoryDeleteModeSchema
      .default('hide')
      .safeParse(req.query.mode);
    if (!mode.success) {
      return res
        .status(400)
        .json({ error: 'mode must be one of: hide, delete_with_history.' });
    }
    try {
      const result = await measurementService.deleteCustomCategory(
        req.userId,
        id,
        req.authenticatedUserId || req.originalUserId || req.userId,
        mode.data
      );
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message === 'Custom category not found.' ||
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message ===
          'Custom category not found or not authorized to delete.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-entries/latest-manual-on-or-before-date:
 *   get:
 *     summary: Get the latest manual custom value per category on or before a date
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: >-
 *           Calendar day (YYYY-MM-DD). Each category resolves to its most recent
 *           manual value on or before this day.
 *     responses:
 *       200:
 *         description: >-
 *           At most one entry per category. Categories with no manual value on
 *           or before the date are omitted entirely.
 *       400:
 *         description: The date query parameter was missing or not a valid YYYY-MM-DD day.
 *       403:
 *         description: Forbidden (lacks checkin_read permission for the target user).
 */
// Registered before /custom-entries/:date so the literal segment is not
// swallowed by the date parameter route.
router.get(
  '/custom-entries/latest-manual-on-or-before-date',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const queryResult = LatestCustomEntryQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      return res.status(400).json({
        error: queryResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { date } = queryResult.data;
    try {
      const entries =
        await measurementService.getLatestManualCustomEntriesOnOrBeforeDate(
          req.originalUserId || req.userId,
          req.userId,
          date
        );
      res.status(200).json(entries);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-entries/{date}:
 *   get:
 *     description: >-
 *       Normally filters stored entry_date. With byTimestamp=true, returns
 *       entries whose timestamp falls in the account-local day, including
 *       imported records with a different entry_date. Retains source and category metadata.
 *     summary: Get custom measurement entries for a specific date
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: byTimestamp
 *         schema: { type: string, enum: ['true', 'false'] }
 *       - in: path
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Date in YYYY-MM-DD format.
 *     responses:
 *       200:
 *         description: List of custom measurement entries for the date.
 *       400:
 *         description: Invalid date format.
 */
router.get(
  '/custom-entries/:date',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = DateParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { date } = paramResult.data;
    const queryResult = customMeasurementDayQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      return res
        .status(400)
        .json({ error: 'byTimestamp must be true or false' });
    }
    try {
      const entries =
        queryResult.data.byTimestamp === 'true'
          ? await measurementService.getCustomMeasurementTimelineEntries(
              req.authenticatedUserId ?? req.userId,
              req.userId,
              date
            )
          : await measurementService.getCustomMeasurementEntriesByDate(
              req.authenticatedUserId ?? req.userId,
              req.userId,
              date
            );
      res.status(200).json(entries);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-entries:
 *   get:
 *     summary: Get custom measurement entries with filtering
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *       - in: query
 *         name: orderBy
 *         schema:
 *           type: string
 *       - in: query
 *         name: category_id
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: List of custom measurement entries.
 */
router.get(
  '/custom-entries',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const { limit, filter, category_id } = req.query; // Extract category_id
    try {
      const entries = await measurementService.getCustomMeasurementEntries(
        req.userId,
        limit,
        textQueryParam(req.query, 'orderBy'),
        // @ts-expect-error TS(2698): Spread types may only be created from object types... Remove this comment to see the full error message
        { ...filter, category_id },
        req.authenticatedUserId ?? req.userId
      ); // Pass category_id in filter object
      res.status(200).json(entries);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/first-measurement-day:
 *   get:
 *     summary: Get the earliest day with a check-in or custom measurement
 *     description: Lets Reports > Measurements offer an "All time" range that starts at the first record.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The day as YYYY-MM-DD, or null when nothing is recorded.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 day:
 *                   type: string
 *                   format: date
 *                   nullable: true
 */
router.get(
  '/first-measurement-day',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const day = await measurementService.getFirstMeasurementDay(req.userId);
      res.status(200).json({ day });
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/check-in-measurements-range/{startDate}/{endDate}:
 *   get:
 *     summary: Get check-in measurements within a date range
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: startDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: path
 *         name: endDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: List of check-in measurements.
 */
router.get(
  '/check-in-measurements-range/:startDate/:endDate',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = DateRangeParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { startDate, endDate } = paramResult.data;
    try {
      const measurements =
        await measurementService.getCheckInMeasurementsByDateRange(
          req.userId,

          req.userId,
          startDate,
          endDate
        );
      res.status(200).json(measurements);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/water-intake-range/{startDate}/{endDate}:
 *   get:
 *     summary: Get water intake totals within a date range
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: startDate
 *         required: true
 *         description: Calendar day, YYYY-MM-DD.
 *         schema:
 *           type: string
 *           format: date
 *       - in: path
 *         name: endDate
 *         required: true
 *         description: Calendar day, YYYY-MM-DD.
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: One total per day that has logged water in the range.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   entry_date:
 *                     type: string
 *                     format: date
 *                   water_ml:
 *                     type: number
 *                     description: Total water consumed that day, in milliliters.
 *       400:
 *         description: startDate or endDate is not a YYYY-MM-DD calendar date.
 *       403:
 *         description: Forbidden.
 */
router.get(
  '/water-intake-range/:startDate/:endDate',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = DateRangeParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { startDate, endDate } = paramResult.data;
    try {
      const waterTotals = await measurementService.getWaterIntakeByDateRange(
        req.userId,

        req.userId,
        startDate,
        endDate
      );
      res.status(200).json(waterTotals);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/custom-measurements-range/{categoryId}/{startDate}/{endDate}:
 *   get:
 *     summary: Get custom measurements within a date range
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: categoryId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: startDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: path
 *         name: endDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: List of custom measurements.
 */
router.get(
  '/custom-measurements-range/:categoryId/:startDate/:endDate',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const paramResult = CustomMeasurementsRangeParamSchema.safeParse(
      req.params
    );
    if (!paramResult.success) {
      return res.status(400).json({
        error: paramResult.error.issues.map((i) => i.message).join(', '),
      });
    }
    const { categoryId, startDate, endDate } = paramResult.data;
    try {
      const measurements =
        await measurementService.getCustomMeasurementsByDateRange(
          req.authenticatedUserId ?? req.userId,
          req.userId,
          categoryId,
          startDate,
          endDate
        );
      res.status(200).json(measurements);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /measurements/most-recent/{measurementType}:
 *   get:
 *     summary: Get most recent measurement of a specific type
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: measurementType
 *         required: true
 *         schema:
 *           type: string
 *         description: weight, steps, body_fat_percentage, etc.
 *       - in: query
 *         name: date
 *         required: false
 *         schema:
 *           type: string
 *           format: date
 *         description: >-
 *           Restrict the lookup to this single day (YYYY-MM-DD) instead of
 *           returning the newest value ever recorded. Used for measured BMR,
 *           which only applies on the day it was taken.
 *     responses:
 *       200:
 *         description: The most recent measurement.
 *       400:
 *         description: The date query parameter was present but not a valid YYYY-MM-DD day.
 */
router.get(
  '/most-recent/:measurementType',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    const { measurementType } = req.params;
    // Optional `?date=YYYY-MM-DD` pins the lookup to that single day instead of
    // returning the newest value ever recorded. The Diary uses it for BMR, which
    // is only meaningful on the day it was measured.
    //
    // A malformed date is rejected rather than ignored: silently dropping it would
    // fall back to "newest ever", which for BMR is exactly the carry-forward this
    // change removes — and the caller would get it with a 200 and no signal.
    const rawDate = req.query.date;
    if (rawDate !== undefined) {
      if (typeof rawDate !== 'string' || !isDayString(rawDate)) {
        return res
          .status(400)
          .json({ error: 'date must be a valid YYYY-MM-DD day string.' });
      }
    }
    const onDate = typeof rawDate === 'string' ? rawDate : undefined;
    try {
      const measurement = await measurementService.getMostRecentMeasurement(
        req.userId,
        measurementType,
        onDate
      );
      res.status(200).json(measurement);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
export default router;
