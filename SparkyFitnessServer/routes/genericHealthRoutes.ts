import express, { RequestHandler } from 'express';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import * as genericHealthRepo from '../models/genericHealthRepository.js';
import * as workoutTelemetryRepo from '../models/workoutTelemetryRepository.js';
import {
  type FlatHealthSample,
  type SampleWriteOptions,
  upsertSamplesByDay,
} from '../services/healthMetricSampleWriter.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { attachHeartRateToImportedWorkouts } from '../services/importedWorkoutHeartRate.js';
import { log } from '../config/logging.js';
import { trackBackgroundWork } from '../utils/shutdownHooks.js';
import {
  healthMetricSchema,
  healthMetricSamplesWriteBodySchema,
  bloodPressureCreateSchema,
  bloodPressureUpdateSchema,
  isBloodPressureInFuture,
  addDays,
  compareDays,
  instantToDay,
  unpackHealthMetricSamplesBody,
} from '@workspace/shared';

const router = express.Router();
router.use(express.json());
// checkPermissionMiddleware('checkin') resolves GETs to 'checkin_read' (see
// checkPermissionMiddleware.ts), matching how fastingRoutes and moodRoutes guard
// read-only check-in data, and keeps 'checkin' for the one write route,
// POST /samples. The inline canAccessUserData calls below must use
// 'checkin_read' for the same reason: hardcoding 'checkin' there demanded write
// access and locked out delegates holding only can_view_reports or
// can_manage_diary.
router.use(checkPermissionMiddleware('checkin'));

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/health-data/metrics?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 */
const getMetricsHandler: RequestHandler = async (req, res, next) => {
  try {
    const startDate =
      (req.query.startDate as string) || (req.query.date as string);
    const endDate = (req.query.endDate as string) || startDate;

    if (!startDate || !DATE_REGEX.test(startDate)) {
      res
        .status(400)
        .json({ error: 'Missing or invalid startDate (expected YYYY-MM-DD)' });
      return;
    }

    const queryUserId = req.query.userId as string | undefined;
    const targetUserId = queryUserId || req.userId;
    const actorUserId = req.originalUserId || req.userId;

    if (targetUserId !== actorUserId) {
      const hasPermission = await canAccessUserData(
        targetUserId,
        'checkin_read',
        actorUserId
      );
      if (!hasPermission) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    const metrics = await genericHealthRepo.getDailyHealthMetrics(
      targetUserId,
      actorUserId,
      startDate,
      endDate
    );
    res.status(200).json({ data: metrics });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/health-data/samples?metric=heart_rate&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 *
 * Replaces the former /heart-rate, /hrv, /respiration, /spo2 endpoints — all
 * four metrics now live in one table (health_metric_samples), one JSONB bucket
 * per day. See PLAN/telemetry_redesign_phase_3_server.md.
 */
const getHealthMetricSamplesHandler: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const metricResult = healthMetricSchema.safeParse(req.query.metric);
    if (!metricResult.success) {
      res.status(400).json({
        error: `Missing or invalid metric (expected one of: ${healthMetricSchema.options.join(', ')})`,
      });
      return;
    }

    const startDate =
      (req.query.startDate as string) || (req.query.date as string);
    const endDate = (req.query.endDate as string) || startDate;

    if (!startDate || !DATE_REGEX.test(startDate)) {
      res
        .status(400)
        .json({ error: 'Missing or invalid startDate (expected YYYY-MM-DD)' });
      return;
    }

    const targetUserId = (req.query.userId as string) || req.userId;
    const actorUserId = req.originalUserId || req.userId;

    if (targetUserId !== actorUserId) {
      const hasPermission = await canAccessUserData(
        targetUserId,
        'checkin_read',
        actorUserId
      );
      if (!hasPermission) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    const entries = await genericHealthRepo.getHealthMetricSamples(
      targetUserId,
      actorUserId,
      metricResult.data,
      startDate,
      endDate
    );
    res.status(200).json({ data: entries });
  } catch (error) {
    next(error);
  }
};

/**
 * @swagger
 * /generic-health/samples:
 *   post:
 *     summary: Store passive health samples from an external source
 *     tags: [Wellness & Metrics]
 *     description: >-
 *       Stores all-day readings (heart rate, stress, SpO2 and the other
 *       sample metrics) from a source without a server-side integration, in
 *       the table GET /generic-health/samples reads. `merge` (default)
 *       requires `window` and replaces only this source's stored samples
 *       inside it; `replace` overwrites every day the samples touch. Stored
 *       samples linked to a workout or sleep session are kept in both modes.
 *       In `merge` mode `samples` may be empty, which clears this source's
 *       samples inside `window` (for a window that has no readings left).
 *       For metric blood_glucose, every sample requires t and mmol_l (mmol/L,
 *       greater than zero and at most 100); source_bundle_id is optional.
 *       For metric steps, every sample requires t (interval start), steps
 *       (whole number) and seconds (interval length).
 *       heart_rate, steps and blood_glucose also accept `samples_packed`, the
 *       samples as one text value, in place of `samples`.
 *       See docs/src/developer/api-reference.md for the field of each metric.
 *     security:
 *       - cookieAuth: []
 *       - apiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [metric, source, samples]
 *             properties:
 *               metric:
 *                 type: string
 *                 enum: [heart_rate, hrv, respiration, spo2, stress, body_battery, skin_temperature, blood_glucose, steps]
 *               source:
 *                 type: string
 *                 maxLength: 64
 *               device_name:
 *                 type: string
 *               mode:
 *                 type: string
 *                 enum: [merge, replace]
 *                 default: merge
 *               window:
 *                 type: object
 *                 properties:
 *                   start: { type: string, format: date-time }
 *                   end: { type: string, format: date-time }
 *               samples:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [t]
 *                   properties:
 *                     t: { type: string, format: date-time }
 *                     mmol_l:
 *                       type: number
 *                       minimum: 0
 *                       exclusiveMinimum: true
 *                       maximum: 100
 *                       description: Required for blood_glucose only; concentration in mmol/L.
 *                     source_bundle_id:
 *                       type: string
 *                       description: Optional source application identifier for blood_glucose.
 *                     steps:
 *                       type: integer
 *                       minimum: 0
 *                       description: Required for steps only; steps counted in the interval.
 *                     seconds:
 *                       type: integer
 *                       minimum: 1
 *                       description: Required for steps only; length of the interval that starts at t.
 *             oneOf:
 *               - properties:
 *                   metric: { enum: [blood_glucose] }
 *                   samples:
 *                     items:
 *                       required: [t, mmol_l]
 *               - properties:
 *                   metric: { enum: [steps] }
 *                   samples:
 *                     items:
 *                       required: [t, steps, seconds]
 *               - properties:
 *                   metric:
 *                     enum: [heart_rate, hrv, respiration, spo2, stress, body_battery, skin_temperature]
 *     responses:
 *       200:
 *         description: Samples stored; returns days and samples written.
 *       400:
 *         description: The body failed validation.
 *       403:
 *         description: No write permission for the active user, or a read-only API key.
 */
/** How many of an upload's latest days get their imported workouts filled. */
const UPLOAD_FILL_DAYS = 31;

/**
 * Fills in heart rate for imported strength workouts (Liftosaur, Hevy) on
 * these days that may have been waiting for these readings. That writes the
 * owner's diary, which this route's check-in permission does not cover, so a
 * delegate also needs diary access; without it the readings are stored as
 * `checkin_only`, which no later fill uses, and the workouts are left alone.
 * Best effort: it never fails the upload.
 */
async function fillImportedWorkoutHeartRate(
  userId: string,
  actorUserId: string,
  days: string[]
): Promise<void> {
  try {
    if (!(await canAccessUserData(userId, 'diary', actorUserId))) return;
    const sorted = [...days].sort();
    const lastDay = sorted[sorted.length - 1]!;
    // An upload can span years (replace mode has no window limit). Only its
    // latest days are filled here; older workouts are filled by a sync of
    // their days (a full sync or Sync Range covers them).
    const earliest = addDays(lastDay, -(UPLOAD_FILL_DAYS - 1));
    const firstDay =
      compareDays(sorted[0]!, earliest) < 0 ? earliest : sorted[0]!;
    // Written as the actor, so a delegate's own access is checked at the
    // write, not only here before the pass (which can wait for another).
    // This runs after the upload has replied, so it may wait for the lock.
    await attachHeartRateToImportedWorkouts(userId, firstDay, lastDay, {
      actingUserId: actorUserId,
      waitForLock: true,
    });
  } catch (error) {
    log(
      'warn',
      `Could not fill in heart rate for imported workouts of user ${userId}: ${(error as Error).message}`
    );
  }
}

/**
 * POST /api/generic-health/samples
 *
 * Stores passive readings (all-day heart rate, stress, SpO2, ...) from a
 * source without a server-side integration, in the table GET /samples reads.
 * Each sample lands on the user's calendar day of its timestamp. `merge`
 * replaces only this source's stored samples inside `window`, so sending the
 * same window again replaces instead of duplicating. Samples a workout or
 * sleep session stored under the same source (`ex`/`sl`) are kept.
 */
const postHealthMetricSamplesHandler: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = healthMetricSamplesWriteBodySchema.safeParse(
      unpackHealthMetricSamplesBody(req.body)
    );
    if (!parsed.success) {
      res.status(400).json({
        error: 'Request body failed schema validation.',
        issues: parsed.error.issues,
      });
      return;
    }
    const body = parsed.data;
    const userId = req.userId;
    const actorUserId = req.originalUserId || req.userId;

    // A later sync fills workouts as the owner, from whatever is stored, so
    // readings from someone without diary access are marked to keep them out.
    const checkinOnly =
      body.metric === 'heart_rate' &&
      actorUserId !== userId &&
      !(await canAccessUserData(userId, 'diary', actorUserId));

    const tz = await loadUserTimezone(userId);
    const flatSamples: FlatHealthSample[] = body.samples.map(
      ({ t, ...fields }) => ({
        entry_date: instantToDay(t, tz),
        timestamp: new Date(t),
        device_name: body.device_name ?? null,
        ...fields,
        ...(checkinOnly ? { checkin_only: true } : {}),
      })
    );
    let options: SampleWriteOptions = { mode: 'replace', keepLinked: true };
    if (body.mode === 'merge' && body.window) {
      // Every day the window touches, so a day whose readings are gone from
      // a resend is cleared too, not only the days that still have samples.
      const days: string[] = [];
      const lastDay = instantToDay(body.window.end, tz);
      for (
        let day = instantToDay(body.window.start, tz);
        compareDays(day, lastDay) <= 0;
        day = addDays(day, 1)
      ) {
        days.push(day);
      }
      options = {
        mode: 'merge',
        window: {
          startMs: Date.parse(body.window.start),
          endMs: Date.parse(body.window.end),
        },
        days,
        keepLinked: true,
      };
    }

    const daysWritten = await upsertSamplesByDay(
      userId,
      actorUserId,
      body.metric,
      body.source,
      flatSamples,
      options
    );
    res.status(200).json({
      metric: body.metric,
      source: body.source,
      mode: body.mode,
      days_written: daysWritten,
      samples_written: flatSamples.length,
    });
    // After the response, so the upload never waits on it. Tracked, so a
    // graceful shutdown waits for it before closing the pools.
    if (body.metric === 'heart_rate' && flatSamples.length > 0) {
      void trackBackgroundWork(
        fillImportedWorkoutHeartRate(
          userId,
          actorUserId,
          flatSamples.map((sample) => sample.entry_date)
        )
      );
    }
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/generic-health/vitals?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 */
const getVitalsHandler: RequestHandler = async (req, res, next) => {
  try {
    const startDate =
      (req.query.startDate as string) || (req.query.date as string);
    const endDate = (req.query.endDate as string) || startDate;

    if (!startDate || !DATE_REGEX.test(startDate)) {
      res
        .status(400)
        .json({ error: 'Missing or invalid startDate (expected YYYY-MM-DD)' });
      return;
    }

    const targetUserId = (req.query.userId as string) || req.userId;
    const actorUserId = req.originalUserId || req.userId;

    if (targetUserId !== actorUserId) {
      const hasPermission = await canAccessUserData(
        targetUserId,
        'checkin_read',
        actorUserId
      );
      if (!hasPermission) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    const entries = await genericHealthRepo.getVitalsEntries(
      targetUserId,
      actorUserId,
      startDate,
      endDate
    );
    res.status(200).json({ data: entries });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/generic-health/vitals/blood-pressure
 * Logs one reading by hand (source `manual`).
 */
const postBloodPressureHandler: RequestHandler = async (req, res, next) => {
  try {
    const parsed = bloodPressureCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid blood pressure reading',
        issues: parsed.error.issues,
      });
      return;
    }
    const body = parsed.data;
    const userId = req.userId;
    const actorUserId = req.originalUserId || req.userId;
    const tz = await loadUserTimezone(userId);
    const at = body.timestamp ?? new Date().toISOString();
    if (isBloodPressureInFuture(at)) {
      res
        .status(400)
        .json({ error: 'The reading time cannot be in the future' });
      return;
    }

    const result = await genericHealthRepo.createManualBloodPressure(
      userId,
      actorUserId,
      {
        entry_date: instantToDay(at, tz),
        timestamp: new Date(at),
        systolic_mmhg: body.systolic_mmhg,
        diastolic_mmhg: body.diastolic_mmhg,
        pulse_bpm: body.pulse_bpm,
        arm: body.arm,
        body_position: body.body_position,
        note: body.note,
      }
    );
    if (result.status === 'duplicate') {
      res
        .status(409)
        .json({ error: 'A reading already exists at this exact time' });
      return;
    }
    if (result.status !== 'ok') {
      res.status(500).json({ error: 'Could not save the reading' });
      return;
    }
    res.status(201).json({ data: result.entry });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/generic-health/vitals/blood-pressure/:id
 * Edits a reading. A synced reading takes only arm, position, pulse and note;
 * changing its values or time is refused (409), as a sync would restore them.
 */
const putBloodPressureHandler: RequestHandler = async (req, res, next) => {
  try {
    const parsed = bloodPressureUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid blood pressure update',
        issues: parsed.error.issues,
      });
      return;
    }
    const body = parsed.data;
    const id = req.params.id as string;
    const userId = req.userId;
    const actorUserId = req.originalUserId || req.userId;
    const tz = await loadUserTimezone(userId);

    if (
      body.timestamp !== undefined &&
      isBloodPressureInFuture(body.timestamp)
    ) {
      res
        .status(400)
        .json({ error: 'The reading time cannot be in the future' });
      return;
    }

    const result = await genericHealthRepo.updateBloodPressure(
      id,
      userId,
      actorUserId,
      {
        ...(body.timestamp !== undefined
          ? {
              timestamp: new Date(body.timestamp),
              entry_date: instantToDay(body.timestamp, tz),
            }
          : {}),
        systolic_mmhg: body.systolic_mmhg,
        diastolic_mmhg: body.diastolic_mmhg,
        pulse_bpm: body.pulse_bpm,
        arm: body.arm,
        body_position: body.body_position,
        note: body.note,
      }
    );
    if (result.status === 'invalid') {
      res.status(400).json({ error: result.reason });
      return;
    }
    if (result.status === 'not_found') {
      res.status(404).json({ error: 'Reading not found' });
      return;
    }
    if (result.status === 'not_editable') {
      res.status(409).json({
        error:
          'The values and time of a synced reading cannot be changed; only arm, position, pulse and note can',
      });
      return;
    }
    if (result.status === 'duplicate') {
      res
        .status(409)
        .json({ error: 'A reading already exists at this exact time' });
      return;
    }
    res.status(200).json({ data: result.entry });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/generic-health/vitals/blood-pressure/:id
 */
const deleteBloodPressureHandler: RequestHandler = async (req, res, next) => {
  try {
    const deleted = await genericHealthRepo.deleteBloodPressure(
      req.params.id as string,
      req.userId,
      req.originalUserId || req.userId
    );
    if (!deleted) {
      res.status(404).json({ error: 'Reading not found' });
      return;
    }
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/health-data/workout-laps/:exerciseEntryId
 */
const getWorkoutLapsHandler: RequestHandler = async (req, res, next) => {
  try {
    const exerciseEntryId = req.params.exerciseEntryId as string;
    const actorUserId = req.originalUserId || req.userId;

    if (!exerciseEntryId) {
      res.status(400).json({ error: 'Missing exerciseEntryId' });
      return;
    }

    const laps = await workoutTelemetryRepo.getLapsForExerciseEntry(
      exerciseEntryId,
      actorUserId
    );
    res.status(200).json({ data: laps });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/health-data/workout-gps/:exerciseEntryId
 *
 * Returns `{ data: ExerciseEntryGpsPoints | null }` — one row per workout
 * holding the whole track as `points`, not a list of point-rows.
 */
const getWorkoutGpsHandler: RequestHandler = async (req, res, next) => {
  try {
    const exerciseEntryId = req.params.exerciseEntryId as string;
    const actorUserId = req.originalUserId || req.userId;

    if (!exerciseEntryId) {
      res.status(400).json({ error: 'Missing exerciseEntryId' });
      return;
    }

    const points = await workoutTelemetryRepo.getGpsPointsForExerciseEntry(
      exerciseEntryId,
      actorUserId
    );
    res.status(200).json({ data: points });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/health-data/workout-hr-zones/:exerciseEntryId
 */
const getWorkoutHrZonesHandler: RequestHandler = async (req, res, next) => {
  try {
    const exerciseEntryId = req.params.exerciseEntryId as string;
    const actorUserId = req.originalUserId || req.userId;

    if (!exerciseEntryId) {
      res.status(400).json({ error: 'Missing exerciseEntryId' });
      return;
    }

    const zones = await workoutTelemetryRepo.getHrZonesForExerciseEntry(
      exerciseEntryId,
      actorUserId
    );
    res.status(200).json({ data: zones });
  } catch (error) {
    next(error);
  }
};

router.get('/metrics', getMetricsHandler);
router.get('/samples', getHealthMetricSamplesHandler);
router.post('/samples', postHealthMetricSamplesHandler);
router.get('/vitals', getVitalsHandler);
router.post('/vitals/blood-pressure', postBloodPressureHandler);
router.put('/vitals/blood-pressure/:id', putBloodPressureHandler);
router.delete('/vitals/blood-pressure/:id', deleteBloodPressureHandler);
router.get('/workout-laps/:exerciseEntryId', getWorkoutLapsHandler);
router.get('/workout-gps/:exerciseEntryId', getWorkoutGpsHandler);
router.get('/workout-hr-zones/:exerciseEntryId', getWorkoutHrZonesHandler);

export default router;
