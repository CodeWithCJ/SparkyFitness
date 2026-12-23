import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import exerciseService from '../services/exerciseService.js';
import { EXERCISE_IMPORT_MAX_ROWS } from '@workspace/shared';
import reportRepository from '../models/reportRepository.js';
import wgerService from '../integrations/wger/wgerService.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'mult... Remove this comment to see the full error message
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { ExternalProviderType } from '../types/externalProvider.js';
import {
  exerciseWriteArrayFieldsSchema,
  type ExerciseWriteArrayFields,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { createUserRateLimiter } from '../utils/userRateLimiter.js';
import { createResponseAbortSignal } from '../utils/responseAbortSignal.js';
import { ValidationError } from '../utils/errors.js';
import {
  imageFileFilter,
  verifyUploadedImageFile,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_COUNT,
  type StagedFile,
} from '../middleware/imageUpload.js';
import { randomUUID } from 'crypto';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../utils/clientIp.js';

import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();
// Per address, on top of the per-user upload limit below.
const exerciseWriteRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});

const baseUploadsDir = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY)
  : path.join(__dirname, '../uploads');
// Setup Multer for file uploads
const storage = multer.diskStorage({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  destination: (req: any, file: any, cb: any) => {
    // Runs per-file, before the route handler (and its exerciseData
    // validation) ever executes — malformed/wrongly-shaped exerciseData must
    // not throw here, or the request fails uncontrolled instead of getting
    // the route handler's clean 400. Same 'unknown-exercise' fallback
    // already used when exerciseData is absent; parseExerciseData in the
    // route handler is what actually rejects the request, regardless of
    // which folder this file landed in.
    let exerciseName = 'unknown-exercise';
    try {
      if (req.body.exerciseData) {
        const name = JSON.parse(req.body.exerciseData).name;
        if (typeof name === 'string' && name.length > 0) {
          exerciseName = name;
        }
      }
    } catch {
      // Malformed JSON, or .name isn't the shape expected, keep the
      // fallback name.
    }
    const uploadPath = path.join(
      baseUploadsDir,
      'exercises',
      exerciseName.replace(/[^a-zA-Z0-9]/g, '_')
    );
    fs.mkdirSync(uploadPath, { recursive: true });
    cb(null, uploadPath);
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filename: (req: any, file: any, cb: any) => {
    // Strip any directory part and odd characters from the client's name, and
    // prefix a random id so two uploads never share a name.
    const safeName = path
      .basename(String(file.originalname ?? ''))
      .replace(/[^\w.-]/g, '_');
    // Keep the end of a long name (its extension) so the whole file name stays
    // inside the 255 bytes a file system allows.
    cb(null, `${randomUUID()}-${safeName.slice(-80)}`);
  },
});
const exerciseImageRateLimiter = createUserRateLimiter(30, 10 * 60_000);
// The picture budget is charged when a request's first picture arrives, so a
// save that sends no pictures never uses it.
const pictureBudgetCharged = new WeakSet<object>();
const pictureBudgetRetryAfter = new WeakMap<object, number>();
const exerciseImageFilter: typeof imageFileFilter = (req, file, cb) => {
  if (!pictureBudgetCharged.has(req)) {
    pictureBudgetCharged.add(req);
    const who = req as { authenticatedUserId?: string; userId?: string };
    const retryAfter = exerciseImageRateLimiter.hit(
      who.authenticatedUserId ?? who.userId ?? ''
    );
    if (retryAfter > 0) {
      pictureBudgetRetryAfter.set(req, retryAfter);
      cb(new Error('Picture upload budget used up'));
      return;
    }
  }
  imageFileFilter(req, file, cb);
};
// Exercise pictures: images only (JPEG, PNG, GIF, WebP), with the same size
// and count limits as the other image uploads.
const upload = multer({
  storage,
  fileFilter: exerciseImageFilter,
  limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGE_COUNT },
});
// The CSV import takes one text file; bound it so one request cannot fill the
// disk or keep the import loop busy for long.
const MAX_EXERCISE_CSV_BYTES = 5 * 1024 * 1024;
const csvUpload = multer({
  storage,
  limits: { fileSize: MAX_EXERCISE_CSV_BYTES, files: 1 },
});
const exerciseImportRateLimiter = createUserRateLimiter(5, 10 * 60_000);
const enforceExerciseImportRateLimit: express.RequestHandler = (
  req,
  res,
  next
) => {
  const retryAfter = exerciseImportRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many exercise import requests. Please try again shortly.',
    });
    return;
  }
  next();
};
const uploadExerciseCsv: express.RequestHandler = (req, res, next) => {
  csvUpload.single('file')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      const tooLarge =
        (err as Error & { code?: string }).code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        error: tooLarge
          ? 'The CSV file is too large (maximum 5 MB).'
          : 'Send one CSV file in the "file" field.',
      });
      return;
    }
    next(err);
  });
};

/**
 * Accepts up to MAX_IMAGE_COUNT exercise pictures under `images`. Refused
 * files answer 400 (not an image, too many) or 413 (too large) instead of
 * reaching the error handler, every file's first bytes must prove an allowed
 * image, and each person may send a limited number of requests with pictures.
 */
function uploadExerciseImages<P>(
  req: express.Request<P>,
  res: express.Response,
  next: express.NextFunction
): void {
  upload.array('images', MAX_IMAGE_COUNT)(req, res, async (err: unknown) => {
    if (err) {
      const files = (req as { files?: unknown }).files;
      await cleanupUploadedFiles(files);
      if (err instanceof multer.MulterError) {
        const tooLarge =
          (err as Error & { code?: string }).code === 'LIMIT_FILE_SIZE';
        res.status(tooLarge ? 413 : 400).json({
          error: tooLarge
            ? `An exercise picture is too large (maximum ${MAX_IMAGE_BYTES / (1024 * 1024)} MB).`
            : `Send at most ${MAX_IMAGE_COUNT} pictures in the "images" field.`,
        });
        return;
      }
      const budgetRetryAfter = pictureBudgetRetryAfter.get(req);
      if (budgetRetryAfter !== undefined) {
        res.set('Retry-After', String(budgetRetryAfter));
        res.status(429).json({
          error: 'Too many exercise picture uploads. Please try again shortly.',
        });
        return;
      }
      // imageFileFilter refuses a type that is not an allowed image; anything
      // else (a disk write that failed) is a server error.
      if (err instanceof Error && err.message.startsWith('Unsupported image')) {
        res.status(400).json({
          error: 'Exercise pictures must be JPEG, PNG, GIF or WebP images.',
        });
        return;
      }
      next(err);
      return;
    }
    const files = (req as { files?: unknown }).files;
    try {
      for (const file of Array.isArray(files) ? (files as StagedFile[]) : []) {
        await verifyUploadedImageFile(path.dirname(file.path), file);
      }
    } catch (verifyError) {
      await cleanupUploadedFiles(files);
      if (verifyError instanceof ValidationError) {
        res.status(400).json({
          error: 'Exercise pictures must be JPEG, PNG, GIF or WebP images.',
        });
        return;
      }
      next(verifyError);
      return;
    }
    next();
  });
}

type ParsedExerciseData =
  | { ok: true; data: ExerciseWriteArrayFields }
  | { ok: false; body: { error: string; details?: unknown } };

/**
 * Parses the multipart `exerciseData` JSON field and validates it against
 * exerciseWriteArrayFieldsSchema. Returns the standard 400 body instead of
 * writing the response itself, so callers can finish cleaning up rejected
 * uploads before the client is told the request failed. Malformed/missing
 * JSON gets the same clean 400 a shape validation failure does, instead of
 * falling through to the generic error handler.
 */
function parseExerciseData(raw: unknown): ParsedExerciseData {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(String(raw));
  } catch {
    return { ok: false, body: { error: 'Invalid exercise payload.' } };
  }
  const result = exerciseWriteArrayFieldsSchema.safeParse(parsedJson);
  if (!result.success) {
    return {
      ok: false,
      body: {
        error: 'Invalid exercise payload.',
        details: result.error.flatten(),
      },
    };
  }
  return { ok: true, data: result.data };
}

/**
 * multer has already written any uploaded files to disk by the time
 * parseExerciseData can reject the request (validation runs in the route
 * handler, after the upload middleware). Delete them so a rejected request
 * doesn't leave orphaned files under uploads/exercises/. Awaited by callers
 * before they send the 400, so a client that has seen the response can rely
 * on the orphans already being gone. Best-effort: a failed delete is logged,
 * not surfaced to the client.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function cleanupUploadedFiles(files: any): Promise<void> {
  if (!Array.isArray(files)) return;
  await Promise.all(
    files.map(async (file) => {
      const filePath = file?.path;
      if (typeof filePath !== 'string') return;
      try {
        await fs.promises.unlink(filePath);
      } catch (err) {
        log('warn', `Failed to clean up rejected upload ${filePath}:`, err);
      }
    })
  );
}

/**
 * @swagger
 * tags:
 *   name: Fitness & Workouts
 *   description: Exercise database, workout presets, and activity logging.
 */
/**
 * @swagger
 * /exercises:
 *   get:
 *     summary: Retrieve a list of exercises with search, filter, and pagination
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: searchTerm
 *         schema:
 *           type: string
 *         description: Search term for exercise names.
 *       - in: query
 *         name: categoryFilter
 *         schema:
 *           type: string
 *         description: Filter by exercise category.
 *       - in: query
 *         name: ownershipFilter
 *         schema:
 *           type: string
 *         description: Filter by exercise ownership (e.g., 'user', 'public').
 *       - in: query
 *         name: equipmentFilter
 *         schema:
 *           type: string
 *         description: Comma-separated list of equipment to filter by.
 *       - in: query
 *         name: muscleGroupFilter
 *         schema:
 *           type: string
 *         description: Comma-separated list of muscle groups to filter by.
 *       - in: query
 *         name: currentPage
 *         schema:
 *           type: integer
 *           default: 1
 *         description: The current page number for pagination.
 *       - in: query
 *         name: itemsPerPage
 *         schema:
 *           type: integer
 *           default: 10
 *         description: The number of items to return per page.
 *     responses:
 *       200:
 *         description: A list of exercises and the total count.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 exercises:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Exercise'
 *                 totalCount:
 *                   type: integer
 *                   description: Total number of exercises matching the criteria.
 *       403:
 *         description: Forbidden, if the user does not have access.
 *       500:
 *         description: Server error.
 */
router.get('/', authenticate, async (req, res, next) => {
  const {
    searchTerm,
    categoryFilter,
    ownershipFilter,
    equipmentFilter,
    muscleGroupFilter,
    currentPage,
    itemsPerPage,
  } = req.query;
  const equipmentFilterArray = equipmentFilter
    ? // @ts-expect-error TS(2339): Property 'split' does not exist on type 'string | ... Remove this comment to see the full error message
      equipmentFilter.split(',')
    : [];
  const muscleGroupFilterArray = muscleGroupFilter
    ? // @ts-expect-error TS(2339): Property 'split' does not exist on type 'string | ... Remove this comment to see the full error message
      muscleGroupFilter.split(',')
    : [];
  try {
    const { exercises, totalCount } =
      await exerciseService.getExercisesWithPagination(
        req.userId,

        req.userId,
        queryString(searchTerm),
        queryString(categoryFilter),
        queryString(ownershipFilter),
        equipmentFilterArray,
        muscleGroupFilterArray,
        queryString(currentPage),
        queryString(itemsPerPage)
      );
    res.status(200).json({ exercises, totalCount });
  } catch (error) {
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
 * /exercises/suggested:
 *   get:
 *     summary: Retrieve a list of suggested exercises
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 5
 *         description: The maximum number of suggested exercises to return.
 *     responses:
 *       200:
 *         description: A list of suggested exercises.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Exercise'
 *       403:
 *         description: Forbidden, if the user does not have access.
 *       500:
 *         description: Server error.
 */
router.get('/suggested', authenticate, async (req, res, next) => {
  const { limit } = req.query;
  try {
    const suggestedExercises = await exerciseService.getSuggestedExercises(
      req.userId,
      limit
    );
    res.status(200).json(suggestedExercises);
  } catch (error) {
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
 * /exercises/recent:
 *   get:
 *     summary: Retrieve a list of recently performed exercises
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 5
 *         description: The maximum number of recent exercises to return.
 *     responses:
 *       200:
 *         description: A list of recent exercises.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Exercise'
 *       403:
 *         description: Forbidden, if the user does not have access.
 *       500:
 *         description: Server error.
 */
router.get('/recent', authenticate, async (req, res, next) => {
  const { limit } = req.query;
  try {
    const recentExercises = await exerciseService.getRecentExercises(
      req.userId,
      limit
    );
    res.status(200).json(recentExercises);
  } catch (error) {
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
 * /exercises/top:
 *   get:
 *     summary: Retrieve a list of top exercises
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 5
 *         description: The maximum number of top exercises to return.
 *     responses:
 *       200:
 *         description: A list of top exercises.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Exercise'
 *       403:
 *         description: Forbidden, if the user does not have access.
 *       500:
 *         description: Server error.
 */
router.get('/top', authenticate, async (req, res, next) => {
  const { limit } = req.query;
  try {
    const topExercises = await exerciseService.getTopExercises(
      req.userId,
      limit
    );
    res.status(200).json(topExercises);
  } catch (error) {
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
 * /exercises/search:
 *   get:
 *     summary: Search for exercises
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: searchTerm
 *         schema:
 *           type: string
 *         description: Term to search for in exercise names.
 *       - in: query
 *         name: equipmentFilter
 *         schema:
 *           type: string
 *         description: Comma-separated list of equipment to filter by.
 *       - in: query
 *         name: muscleGroupFilter
 *         schema:
 *           type: string
 *         description: Comma-separated list of muscle groups to filter by.
 *     responses:
 *       200:
 *         description: A list of exercises matching the search criteria.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Exercise'
 *       403:
 *         description: Forbidden, if the user does not have access.
 *       500:
 *         description: Server error.
 */
router.get('/search', authenticate, async (req, res, next) => {
  const { searchTerm, equipmentFilter, muscleGroupFilter } = req.query;
  const equipmentFilterArray = equipmentFilter
    ? // @ts-expect-error TS(2339): Property 'split' does not exist on type 'string | ... Remove this comment to see the full error message
      equipmentFilter.split(',')
    : [];
  const muscleGroupFilterArray = muscleGroupFilter
    ? // @ts-expect-error TS(2339): Property 'split' does not exist on type 'string | ... Remove this comment to see the full error message
      muscleGroupFilter.split(',')
    : [];
  // Allow broad search for internal exercises even if searchTerm and filters are empty
  try {
    const exercises = await exerciseService.searchExercises(
      req.userId,
      queryString(searchTerm),

      req.userId,
      equipmentFilterArray,
      muscleGroupFilterArray
    );
    res.status(200).json(exercises);
  } catch (error) {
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
 * /exercises/search-external:
 *   get:
 *     summary: Search for exercises from external providers like Wger
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: query
 *         schema:
 *           type: string
 *         description: Search term for external exercise names.
 *       - in: query
 *         name: providerId
 *         schema:
 *           type: string
 *         required: true
 *         description: The ID of the external provider (e.g., Wger).
 *       - in: query
 *         name: providerType
 *         schema:
 *           type: string
 *         required: true
 *         description: The type of the external provider.
 *       - in: query
 *         name: equipmentFilter
 *         schema:
 *           type: string
 *         description: Comma-separated list of equipment to filter by.
 *       - in: query
 *         name: muscleGroupFilter
 *         schema:
 *           type: string
 *         description: Comma-separated list of muscle groups to filter by.
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *         description: Page number (1-based).
 *       - in: query
 *         name: pageSize
 *         schema:
 *           type: integer
 *           default: 20
 *           maximum: 100
 *         description: Number of results per page.
 *     responses:
 *       200:
 *         description: Paginated list of external exercises matching the search criteria.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 items:
 *                   type: array
 *                   items:
 *                     type: object
 *                     description: >-
 *                       External search projection (see
 *                       externalExerciseSearchItemSchema in @workspace/shared).
 *                       wger and free-exercise-db items include the optional
 *                       detail fields; nutritionix items carry only the base
 *                       fields.
 *                     required:
 *                       - id
 *                       - name
 *                       - source
 *                     properties:
 *                       id:
 *                         type: string
 *                       name:
 *                         type: string
 *                       source:
 *                         type: string
 *                       category:
 *                         type: string
 *                         nullable: true
 *                       modality:
 *                         type: string
 *                         enum: [weight_reps, reps_only, bodyweight_reps, weight_duration, weight_distance, duration, duration_distance]
 *                         description: Derived from the provider category so import previews can pick a set editor.
 *                       calories_per_hour:
 *                         type: number
 *                         nullable: true
 *                       description:
 *                         type: string
 *                       force:
 *                         type: string
 *                         nullable: true
 *                       level:
 *                         type: string
 *                         nullable: true
 *                       mechanic:
 *                         type: string
 *                         nullable: true
 *                       equipment:
 *                         type: array
 *                         items:
 *                           type: string
 *                       primary_muscles:
 *                         type: array
 *                         items:
 *                           type: string
 *                       secondary_muscles:
 *                         type: array
 *                         items:
 *                           type: string
 *                       instructions:
 *                         type: array
 *                         items:
 *                           type: string
 *                       images:
 *                         type: array
 *                         items:
 *                           type: string
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     page:
 *                       type: integer
 *                     pageSize:
 *                       type: integer
 *                     totalCount:
 *                       type: integer
 *                     hasMore:
 *                       type: boolean
 *       400:
 *         description: Bad request, if search query/filters or provider details are missing.
 *       500:
 *         description: Server error.
 */
function queryString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

router.get('/search-external', authenticate, async (req, res, next) => {
  const query = queryString(req.query.query);
  const providerId = queryString(req.query.providerId);
  const providerType = queryString(req.query.providerType);
  const equipmentFilter = queryString(req.query.equipmentFilter);
  const muscleGroupFilter = queryString(req.query.muscleGroupFilter);
  const languageParam = queryString(req.query.language) ?? 'en';

  const page = Math.max(
    1,
    parseInt(queryString(req.query.page) ?? '', 10) || 1
  );
  const rawSize =
    parseInt(queryString(req.query.pageSize) ?? '', 10) ||
    parseInt(queryString(req.query.limit) ?? '', 10) ||
    20;
  const pageSize = Math.min(100, Math.max(1, rawSize));
  const paginated =
    req.query.page !== undefined || req.query.pageSize !== undefined;

  const equipmentFilterArray = equipmentFilter
    ? equipmentFilter.split(',')
    : [];
  const muscleGroupFilterArray = muscleGroupFilter
    ? muscleGroupFilter.split(',')
    : [];

  const hasQuery = query && query.trim().length > 0;
  const hasFilters =
    equipmentFilterArray.length > 0 || muscleGroupFilterArray.length > 0;

  if (!hasQuery && !hasFilters) {
    return res
      .status(400)
      .json({ error: 'Search query or filters are required.' });
  }
  if (!providerId || !providerType) {
    return res.status(400).json({
      error: 'Provider ID and Type are required for external search.',
    });
  }

  try {
    const result = await exerciseService.searchExternalExercises(
      req.authenticatedUserId,
      query ?? '',
      providerId,
      providerType as ExternalProviderType,
      equipmentFilterArray,
      muscleGroupFilterArray,
      languageParam,
      page,
      pageSize
    );
    res.status(200).json(paginated ? result : result.items);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /exercises/equipment:
 *   get:
 *     summary: Retrieve a list of available exercise equipment types
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: A list of equipment types.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: string
 *       500:
 *         description: Server error.
 */
router.get('/equipment', authenticate, async (req, res, next) => {
  try {
    const equipmentTypes = await exerciseService.getAvailableEquipment();
    res.status(200).json(equipmentTypes);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /exercises/muscle-groups:
 *   get:
 *     summary: Retrieve a list of available exercise muscle groups
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: A list of muscle groups.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: string
 *       500:
 *         description: Server error.
 */
router.get('/muscle-groups', authenticate, async (req, res, next) => {
  try {
    const muscleGroups = await exerciseService.getAvailableMuscleGroups();
    res.status(200).json(muscleGroups);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /exercises/wger-filters:
 *   get:
 *     summary: Retrieve unique Wger muscle groups and equipment not present in local database
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: An object containing lists of unique muscle groups and equipment from Wger.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 uniqueMuscles:
 *                   type: array
 *                   items:
 *                     type: string
 *                   description: List of muscle groups from Wger not present locally.
 *                 uniqueEquipment:
 *                   type: array
 *                   items:
 *                     type: string
 *                   description: List of equipment from Wger not present locally.
 *       500:
 *         description: Server error.
 */
router.get('/wger-filters', authenticate, async (req, res, next) => {
  try {
    const wgerMuscles = await wgerService.getWgerMuscleIdMap();
    const wgerEquipment = await wgerService.getWgerEquipmentIdMap();
    const ourMuscles = await exerciseService.getAvailableMuscleGroups();
    const ourEquipment = await exerciseService.getAvailableEquipment();
    const uniqueMuscles = Object.keys(wgerMuscles).filter(
      (m) => !ourMuscles.includes(m)
    );
    const uniqueEquipment = Object.keys(wgerEquipment).filter(
      (e) => !ourEquipment.includes(e)
    );
    res.status(200).json({ uniqueMuscles, uniqueEquipment });
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /exercises/names:
 *   get:
 *     summary: Retrieve exercise names based on muscle and equipment filters
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: muscle
 *         schema:
 *           type: string
 *         description: Filter by muscle group.
 *       - in: query
 *         name: equipment
 *         schema:
 *           type: string
 *         description: Filter by equipment type.
 *     responses:
 *       200:
 *         description: A list of exercise names.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   id:
 *                     type: string
 *                     format: uuid
 *                     description: Exercise ID.
 *                   name:
 *                     type: string
 *                     description: Exercise name.
 *       500:
 *         description: Server error.
 */
router.get('/names', authenticate, async (req, res, next) => {
  try {
    const muscle =
      typeof req.query.muscle === 'string' ? req.query.muscle : undefined;
    const equipment =
      typeof req.query.equipment === 'string' ? req.query.equipment : undefined;
    const exerciseNames = await reportRepository.getExerciseNames(
      req.userId,
      muscle,
      equipment
    );
    res.status(200).json(exerciseNames);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /exercises/add-external:
 *   post:
 *     summary: Add an external exercise (e.g., from Wger) to the user's exercises
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - wgerExerciseId
 *             properties:
 *               wgerExerciseId:
 *                 type: integer
 *                 description: The ID of the external exercise from Wger.
 *     responses:
 *       201:
 *         description: The newly created exercise.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Exercise'
 *       400:
 *         description: Bad request, if Wger exercise ID is missing.
 *       500:
 *         description: Server error.
 */
/**
 * Image values a client may carry over when creating an exercise (e.g. when
 * duplicating one): an http(s) URL, or a library-relative "Folder/file.ext"
 * path under uploads/exercises. Rejects traversal and absolute paths.
 */
function isSafeExerciseImageReference(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500)
    return false;
  if (/^https?:\/\//i.test(value)) return true;
  if (value.startsWith('/') || value.includes('\\')) return false;
  return value.split('/').every((part) => part !== '' && part !== '..');
}

router.post('/add-external', authenticate, async (req, res, next) => {
  const { wgerExerciseId, language } = req.body;
  if (!wgerExerciseId) {
    return res.status(400).json({ error: 'Wger exercise ID is required.' });
  }
  try {
    const newExercise =
      await exerciseService.addExternalExerciseToUserExercises(
        req.userId,
        wgerExerciseId,
        language || 'en'
      );
    res.status(201).json(newExercise);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /exercises/add-nutritionix-exercise:
 *   post:
 *     summary: Add a Nutritionix exercise to the user's exercises
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Nutritionix exercise data.
 *             example:
 *               name: "Dumbbell Bicep Curl"
 *               category: "Strength"
 *               equipment: ["Dumbbell"]
 *               muscle_groups: ["Biceps"]
 *               description: "Curl dumbbells to work biceps."
 *               external_id: "nutritionix_12345"
 *               external_provider: "Nutritionix"
 *     responses:
 *       201:
 *         description: The newly created exercise.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Exercise'
 *       400:
 *         description: Bad request, if Nutritionix exercise data is missing.
 *       500:
 *         description: Server error.
 */
router.post(
  '/add-nutritionix-exercise',
  authenticate,
  async (req, res, next) => {
    const nutritionixExerciseData = req.body;
    if (!nutritionixExerciseData) {
      return res
        .status(400)
        .json({ error: 'Nutritionix exercise data is required.' });
    }
    try {
      const newExercise =
        await exerciseService.addNutritionixExerciseToUserExercises(
          req.userId,
          nutritionixExerciseData
        );
      res.status(201).json(newExercise);
    } catch (error) {
      next(error);
    }
  }
);
// Endpoint to fetch an exercise by ID
/**
 * @swagger
 * /exercises/{id}:
 *   get:
 *     summary: Retrieve an exercise by ID
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the exercise to retrieve.
 *     responses:
 *       200:
 *         description: The exercise object.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Exercise'
 *       400:
 *         description: Bad request, if exercise ID is invalid.
 *       403:
 *         description: Forbidden, if the user does not have access.
 *       404:
 *         description: Exercise not found.
 *       500:
 *         description: Server error.
 */
router.get('/:id', authenticate, async (req, res, next) => {
  const { id } = req.params;
  const uuidRegex =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  if (!id || !uuidRegex.test(id)) {
    return res
      .status(400)
      .json({ error: 'Exercise ID is required and must be a valid UUID.' });
  }
  try {
    const exercise = await exerciseService.getExerciseById(req.userId, id);
    res.status(200).json(exercise);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Exercise not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /exercises/:
 *   post:
 *     summary: Create a new exercise
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               exerciseData:
 *                 type: string
 *                 description: JSON string of exercise data (name, category, modality, load_convention, equipment, muscle_groups, description, instructions, is_public). load_convention (total, per_hand or per_side) says how logged weight and reps count toward volume. modality is one of weight_reps, reps_only, bodyweight_reps, weight_duration, weight_distance, duration, duration_distance; omitted or unrecognized values are derived from the category.
 *                 example: '{"name": "Push-up", "category": "Strength", "modality": "reps_only", "equipment": ["None"], "muscle_groups": ["Chest", "Triceps"], "description": "A classic bodyweight exercise.", "instructions": ["Start in a plank position.", "Lower your body until your chest nearly touches the floor.", "Push back up to the starting position."], "is_public": true}'
 *               images:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: binary
 *                 description: Array of image files for the exercise.
 *     responses:
 *       201:
 *         description: The newly created exercise.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Exercise'
 *       400:
 *         description: Bad request, if exercise data is invalid.
 *       500:
 *         description: Server error.
 */
router.post(
  '/',
  exerciseWriteRateLimiter,
  authenticate,
  uploadExerciseImages,
  async (req, res, next) => {
    try {
      const parsed = parseExerciseData(req.body?.exerciseData);
      if (!parsed.ok) {
        // @ts-expect-error TS(2339): Property 'files' does not exist on type 'Request<{... Remove this comment to see the full error message
        await cleanupUploadedFiles(req.files);
        return res.status(400).json(parsed.body);
      }
      const exerciseData = parsed.data;
      // @ts-expect-error TS(2339): Property 'files' does not exist on type 'Request<{... Remove this comment to see the full error message
      const imagePaths = req.files
        ? // @ts-expect-error TS(2339): Property 'files' does not exist on type 'Request<{... Remove this comment to see the full error message
          req.files.map(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (file: any) =>
              // @ts-expect-error TS(18046): 'exerciseData.name' is of type 'unknown' (passthrough field, not part of exerciseWriteArrayFieldsSchema).
              `${exerciseData.name.replace(/[^a-zA-Z0-9]/g, '_')}/${file.filename}`
          )
        : [];

      // A duplicated exercise carries the original's image references; keep
      // them alongside any new uploads, as PUT does. Only library-relative
      // paths or http(s) URLs are accepted, never traversal or absolute paths.
      const carriedImages = (exerciseData.images ?? []).filter(
        isSafeExerciseImageReference
      );

      const newExercise = await exerciseService.createExercise(req.userId, {
        ...exerciseData,

        user_id: req.userId,
        images: [...carriedImages, ...imagePaths],
      });
      res.status(201).json(newExercise);
    } catch (error) {
      next(error);
    }
  }
);
// Endpoint to import exercises from CSV (file upload)
/**
 * @swagger
 * /exercises/import:
 *   post:
 *     summary: Import exercises from a CSV file
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: >
 *                   CSV file containing exercise data, at most 5 MB and 2000
 *                   rows. Each row downloads at most 10 images, and one
 *                   import at most 200.
 *     responses:
 *       201:
 *         description: Result of the import operation.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 importedCount:
 *                   type: integer
 *                 errors:
 *                   type: array
 *                   items:
 *                     type: string
 *       400:
 *         description: No file was sent, or the file has more than 2000 rows.
 *       413:
 *         description: The file is larger than 5 MB.
 *       500:
 *         description: Server error.
 */
router.post(
  '/import',
  authenticate,
  enforceExerciseImportRateLimit,
  uploadExerciseCsv,
  async (req, res, next) => {
    const { signal, cleanup } = createResponseAbortSignal(res);
    try {
      const file = (req as express.Request & { file?: { path: string } }).file;
      if (!file) {
        return res.status(400).json({ error: 'A CSV file is required.' });
      }
      const result = await exerciseService.importExercisesFromCSV(
        req.userId,
        file.path,
        { signal }
      );
      res.status(201).json(result);
    } catch (error) {
      next(error);
    } finally {
      cleanup();
    }
  }
);
/**
 * @swagger
 * /exercises/import-json:
 *   post:
 *     summary: Import exercises from a JSON array
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - exercises
 *             properties:
 *               exercises:
 *                 type: array
 *                 maxItems: 2000
 *                 items:
 *                   $ref: '#/components/schemas/Exercise'
 *                 description: >
 *                   Array of exercise objects to import. Each downloads at
 *                   most 10 images, and one import at most 200.
 *     responses:
 *       201:
 *         description: Result of the import operation.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 importedCount:
 *                   type: integer
 *                 errors:
 *                   type: array
 *                   items:
 *                     type: string
 *       400:
 *         description: The data format is invalid, or more than 2000 exercises were sent.
 *       409:
 *         description: Conflict, if there are duplicate exercises.
 *       500:
 *         description: Server error.
 */
router.post(
  '/import-json',
  authenticate,
  enforceExerciseImportRateLimit,
  async (req, res, next) => {
    const { signal, cleanup } = createResponseAbortSignal(res);
    try {
      const { exercises } = req.body;
      if (!exercises || !Array.isArray(exercises)) {
        return res.status(400).json({
          error: 'Invalid data format. Expected an array of exercises.',
        });
      }
      if (exercises.length > EXERCISE_IMPORT_MAX_ROWS) {
        return res.status(400).json({
          error: `Too many exercises in one request (maximum ${EXERCISE_IMPORT_MAX_ROWS}).`,
        });
      }
      const result = await exerciseService.importExercisesFromJson(
        req.userId,
        exercises,
        { signal }
      );
      res.status(201).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.status === 409) {
        return (
          res
            .status(409)
            // @ts-expect-error TS(2571): Object is of type 'unknown'.
            .json({ error: error.message, duplicates: error.data.duplicates })
        );
      }
      next(error);
    } finally {
      cleanup();
    }
  }
);
// Endpoint to update an exercise
/**
 * @swagger
 * /exercises/{id}:
 *   put:
 *     summary: Update an existing exercise
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the exercise to update.
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               exerciseData:
 *                 type: string
 *                 description: JSON string of exercise data to update (name, category, modality, load_convention, equipment, muscle_groups, description, instructions, is_public, images - existing image URLs). load_convention (total, per_hand or per_side) says how logged weight and reps count toward volume and also updates the exercise's logged entries; an omitted or unrecognized value leaves it untouched. modality is one of weight_reps, reps_only, bodyweight_reps, weight_duration, weight_distance, duration, duration_distance; omitted or unrecognized values leave the stored modality untouched, and changing the category alone never re-derives it.
 *                 example: '{"name": "Updated Push-up", "category": "Strength", "modality": "reps_only", "equipment": ["None"], "muscle_groups": ["Chest", "Triceps"], "description": "An updated classic bodyweight exercise.", "instructions": ["Start in a plank position.", "Lower your body until your chest nearly touches the floor.", "Push back up to the starting position."], "is_public": true, "images": ["http://example.com/old_image.jpg"]}'
 *               images:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: binary
 *                 description: New image files for the exercise.
 *     responses:
 *       200:
 *         description: The updated exercise object.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Exercise'
 *       400:
 *         description: Bad request, if exercise ID is invalid or data is malformed.
 *       403:
 *         description: Forbidden, if the user does not have access to update the exercise.
 *       404:
 *         description: Exercise not found.
 *       500:
 *         description: Server error.
 */
router.put(
  '/:id',
  exerciseWriteRateLimiter,
  authenticate,
  uploadExerciseImages,
  async (req, res, next) => {
    const { id } = req.params as { id: string };
    const uuidRegex =
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    if (!id || !uuidRegex.test(id)) {
      return res
        .status(400)
        .json({ error: 'Exercise ID is required and must be a valid UUID.' });
    }
    try {
      const parsed = parseExerciseData(req.body?.exerciseData);
      if (!parsed.ok) {
        // @ts-expect-error TS(2339): Property 'files' does not exist on type 'Request<{... Remove this comment to see the full error message
        await cleanupUploadedFiles(req.files);
        return res.status(400).json(parsed.body);
      }
      const exerciseData = parsed.data;
      // @ts-expect-error TS(2339): Property 'files' does not exist on type 'Request<{... Remove this comment to see the full error message
      const newImagePaths = req.files
        ? // @ts-expect-error TS(2339): Property 'files' does not exist on type 'Request<{... Remove this comment to see the full error message
          req.files.map(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (file: any) =>
              // @ts-expect-error TS(18046): 'exerciseData.name' is of type 'unknown' (passthrough field, not part of exerciseWriteArrayFieldsSchema).
              `${exerciseData.name.replace(/[^a-zA-Z0-9]/g, '_')}/${file.filename}`
          )
        : [];
      // Combine existing images with new images. exerciseData.images is a
      // real string[] here (exerciseWriteArrayFieldsSchema normalizes it),
      // not a cast-away lie — a client-sent bare string is coerced to a
      // one-item array before this point instead of spreading into one
      // "image path" per character.
      const existingImages = exerciseData.images ?? [];
      const allImages = [...existingImages, ...newImagePaths];
      const updatedExercise = await exerciseService.updateExercise(
        req.userId,
        id,
        {
          ...exerciseData,
          ...(allImages.length > 0 || !!exerciseData.images
            ? { images: allImages }
            : {}),
        }
      );
      res.status(200).json(updatedExercise);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message === 'Exercise not found or not authorized to update.') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /exercises/{id}/deletion-impact:
 *   get:
 *     summary: Get the impact of deleting an exercise
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the exercise to check deletion impact for.
 *     responses:
 *       200:
 *         description: An object detailing the impact of deletion.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 canDelete:
 *                   type: boolean
 *                   description: Indicates if the exercise can be safely deleted.
 *                 linkedEntries:
 *                   type: integer
 *                   description: Number of exercise entries linked to this exercise.
 *                 message:
 *                   type: string
 *                   description: A message explaining the deletion impact.
 *       400:
 *         description: Bad request, if exercise ID is invalid.
 *       403:
 *         description: Forbidden, if the user does not have access.
 *       404:
 *         description: Exercise not found.
 *       500:
 *         description: Server error.
 */
router.get('/:id/deletion-impact', authenticate, async (req, res, next) => {
  const { id } = req.params;
  const uuidRegex =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  if (!id || !uuidRegex.test(id)) {
    return res
      .status(400)
      .json({ error: 'Exercise ID is required and must be a valid UUID.' });
  }
  try {
    const impact = await exerciseService.getExerciseDeletionImpact(
      req.userId,
      id
    );
    res.status(200).json(impact);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message === 'Exercise not found.') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
// Endpoint to delete an exercise
/**
 * @swagger
 * /exercises/{id}:
 *   delete:
 *     summary: Delete an exercise by its ID
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the exercise to delete.
 *       - in: query
 *         name: mode
 *         schema:
 *           type: string
 *           enum: [hide, delete, delete_with_history]
 *           default: delete
 *         description: >
 *           hide - stop showing the exercise in search, change nothing else.
 *           delete - remove it from the library and from presets/plans; diary
 *           entries are preserved. delete_with_history - also delete the
 *           caller's own diary entries. Another user's diary is never touched;
 *           if anyone else still references the exercise it is hidden instead.
 *       - in: query
 *         name: forceDelete
 *         schema:
 *           type: boolean
 *           default: false
 *         description: Deprecated alias for mode=delete_with_history.
 *     responses:
 *       200:
 *         description: Exercise deleted successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       400:
 *         description: Bad request, if exercise ID is invalid.
 *       403:
 *         description: Forbidden, if the user does not have access to delete the exercise.
 *       404:
 *         description: Exercise not found.
 *       500:
 *         description: Server error.
 */
router.delete('/:id', authenticate, async (req, res, next) => {
  const { id } = req.params;
  const { forceDelete, mode, clientDate } = req.query as {
    forceDelete?: string;
    mode?: string;
    clientDate?: string;
  };
  const uuidRegex =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  if (!id || !uuidRegex.test(id)) {
    return res
      .status(400)
      .json({ error: 'Exercise ID is required and must be a valid UUID.' });
  }
  try {
    // `forceDelete=true` is the pre-mode spelling of delete_with_history; keep
    // honouring it so an older client upgrading mid-release behaves the same.
    const requestedMode =
      mode ?? (forceDelete === 'true' ? 'delete_with_history' : 'delete');
    if (!exerciseService.isExerciseDeleteMode(requestedMode)) {
      return res.status(400).json({
        error: 'mode must be one of: hide, delete, delete_with_history.',
      });
    }
    const result = await exerciseService.deleteExercise(
      req.userId,
      id,
      requestedMode,
      typeof clientDate === 'string' ? clientDate : undefined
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
      error.message === 'Exercise not found.' ||
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message === 'Exercise not found or not authorized to delete.'
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /exercises/needs-review:
 *   get:
 *     summary: Retrieve a list of exercises needing review
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: A list of exercises that need review.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Exercise'
 *       500:
 *         description: Server error.
 */
router.get('/needs-review', authenticate, async (req, res, next) => {
  try {
    const exercisesNeedingReview =
      await exerciseService.getExercisesNeedingReview(req.userId);
    res.status(200).json(exercisesNeedingReview);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /exercises/update-snapshot:
 *   post:
 *     summary: Update the snapshot of exercise entries for a given exercise
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - exerciseId
 *             properties:
 *               exerciseId:
 *                 type: string
 *                 format: uuid
 *                 description: The ID of the exercise for which to update snapshots.
 *     responses:
 *       200:
 *         description: Result of the snapshot update operation.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       400:
 *         description: Bad request, if exercise ID is missing.
 *       500:
 *         description: Server error.
 */
router.post('/update-snapshot', authenticate, async (req, res, next) => {
  const { exerciseId } = req.body;
  if (!exerciseId) {
    return res.status(400).json({ error: 'exerciseId is required.' });
  }
  try {
    const result = await exerciseService.updateExerciseEntriesSnapshot(
      req.userId,
      exerciseId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});
// Endpoint to get Garmin activity details by exercise entry ID
/**
 * @swagger
 * /exercises/garmin-activity-details/{exerciseEntryId}:
 *   get:
 *     summary: Retrieve Garmin activity details by exercise entry ID
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: exerciseEntryId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the exercise entry to retrieve Garmin details for.
 *     responses:
 *       200:
 *         description: Garmin activity details.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 garminActivityId:
 *                   type: string
 *                 activityType:
 *                   type: string
 *                 duration:
 *                   type: number
 *                 calories:
 *                   type: number
 *                 distance:
 *                   type: number
 *       400:
 *         description: Bad request, if exercise entry ID is invalid.
 *       404:
 *         description: Garmin activity details not found for this exercise entry.
 *       500:
 *         description: Server error.
 */
/**
 * @swagger
 * /exercises/garmin-activity-details/{exerciseEntryId}:
 *   get:
 *     summary: Retrieve detailed Garmin activity data for an exercise entry
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: exerciseEntryId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the exercise entry associated with the Garmin activity.
 *     responses:
 *       200:
 *         description: Detailed activity data from Garmin.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       400:
 *         description: Invalid exercise entry ID.
 *       404:
 *         description: Garmin activity details not found.
 *       500:
 *         description: Server error.
 */
router.get(
  '/garmin-activity-details/:exerciseEntryId',
  authenticate,
  async (req, res, next) => {
    const { exerciseEntryId } = req.params;
    const uuidRegex =
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    if (!exerciseEntryId || !uuidRegex.test(exerciseEntryId)) {
      return res.status(400).json({
        error: 'Exercise Entry ID is required and must be a valid UUID.',
      });
    }
    try {
      const garminDetails =
        // @ts-expect-error TS(2339): Property 'getGarminActivityDetailsByExerciseEntryI... Remove this comment to see the full error message
        await exerciseService.getGarminActivityDetailsByExerciseEntryId(
          req.userId,
          exerciseEntryId
        );
      if (!garminDetails) {
        return res.status(404).json({
          error: 'Garmin activity details not found for this exercise entry.',
        });
      }
      res.status(200).json(garminDetails);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /exercises/activity-details/{exerciseEntryId}/{providerName}:
 *   get:
 *     summary: Retrieve activity details by exercise entry ID and provider
 *     tags:
 *       - Exercise & Workouts
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: exerciseEntryId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the exercise entry to retrieve activity details for.
 *       - in: path
 *         name: providerName
 *         schema:
 *           type: string
 *         required: true
 *         description: The name of the external provider (e.g., 'Garmin').
 *     responses:
 *       200:
 *         description: Activity details from the specified provider.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 activityId:
 *                   type: string
 *                 activityType:
 *                   type: string
 *                 duration:
 *                   type: number
 *                 calories:
 *                   type: number
 *                 distance:
 *                   type: number
 *       400:
 *         description: Bad request, if exercise entry ID or provider name is invalid.
 *       404:
 *         description: Activity details not found for this exercise entry and provider.
 *       500:
 *         description: Server error.
 */
router.get(
  '/activity-details/:exerciseEntryId/:providerName',
  authenticate,
  async (req, res, next) => {
    const { exerciseEntryId, providerName } = req.params;
    const uuidRegex =
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    if (!exerciseEntryId || !uuidRegex.test(exerciseEntryId)) {
      return res.status(400).json({
        error: 'Exercise Entry ID is required and must be a valid UUID.',
      });
    }
    if (!providerName) {
      return res.status(400).json({ error: 'Provider name is required.' });
    }
    try {
      const activityDetails =
        await exerciseService.getActivityDetailsByExerciseEntryIdAndProvider(
          req.userId,
          exerciseEntryId,
          providerName
        );
      if (!activityDetails) {
        return res.status(200).json({ activity: null, workout: null });
      }
      res.status(200).json(activityDetails);
    } catch (error) {
      next(error);
    }
  }
);
export default router;
