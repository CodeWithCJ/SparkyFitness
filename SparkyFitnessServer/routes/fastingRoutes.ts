import express from 'express';
import fastingRepository, {
  FASTING_LOG_CLIENT_ID_INDEX,
} from '../models/fastingRepository.js';
import fastingPreferencesRepository from '../models/fastingPreferencesRepository.js';
import fastingAutoCalculationService from '../services/fastingAutoCalculationService.js';
import moodRepository from '../models/moodRepository.js';
import { log } from '../config/logging.js';
import { describeError } from '../utils/errors.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  todayInZone,
  addDays,
  userFastingPreferencesMutatorSchema,
  clampStoredMoodValue,
  instantToDay,
  clientRequestIdSchema,
  fastingOutcomeFieldsSchema,
  manualFastRequestSchema,
  normalizeFastingOutcomeFields,
  type FastingOutcomeFields,
} from '@workspace/shared';
import { authenticate } from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
const router = express.Router();

// Logs the optional end-of-fast mood as a manual check-in stamped at the end
// of the fast and dated in the user's timezone. Writes nothing when the fast
// ended without a mood value, or when a check-in at that end time already
// exists: a retried end then neither duplicates the mood nor loses one whose
// first write failed after the fast had ended.
async function saveFastingMoodCheckin(
  userId: string,
  moodValue: number | null,
  notes: string | null | undefined,
  endTime: string
): Promise<void> {
  if (moodValue === null) return;
  if (await moodRepository.hasManualCheckinAt(userId, endTime)) return;
  const tz = await loadUserTimezone(userId);
  await moodRepository.createCheckin(userId, {
    moodValue,
    notes: notes || null,
    entryTimestamp: endTime,
    entryDate: instantToDay(endTime, tz),
  });
}
const OUTCOME_KEYS = [
  'outcome',
  'end_reason',
  'secondary_reasons',
  'difficulty',
  'notes',
] as const;

// Reads the optional "how did it end" fields out of a request body. Returns
// undefined when none were sent, so existing clients behave exactly as before.
function parseOutcomeFields(
  body: Record<string, unknown>
): { ok: true; fields: FastingOutcomeFields | undefined } | { ok: false } {
  const picked: Record<string, unknown> = {};
  for (const key of OUTCOME_KEYS) {
    if (body[key] !== undefined) picked[key] = body[key];
  }
  if (Object.keys(picked).length === 0) return { ok: true, fields: undefined };
  const parsed = fastingOutcomeFieldsSchema.safeParse(picked);
  if (!parsed.success) return { ok: false };
  return { ok: true, fields: normalizeFastingOutcomeFields(parsed.data) };
}

/**
 * @swagger
 * tags:
 *   name: Wellness & Metrics
 *   description: Health metrics, weight tracking, measurements, sleep, mood, and fasting.
 */
router.use(authenticate);
// Fasting logs are check-in data (RLS uses the check-in policy). Guard every
// endpoint with the matching permission: GET maps to checkin_read (also allows
// can_view_reports), writes require can_manage_checkin.
router.use(checkPermissionMiddleware('checkin'));
// Get current active fast
/**
 * @swagger
 * /fasting/current:
 *   get:
 *     summary: Get current active fast
 *     tags: [Wellness & Metrics]
 *     description: Retrieves the currently active fast for the authenticated user.
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: The active fast or null if none.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FastingLog'
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.get('/current', async (req, res) => {
  const { userId } = req.query;

  const targetUserId = (userId as string) || req.userId;
  log('debug', `GET /current: Fetching fast for userId: ${targetUserId}`);
  try {
    const currentFast = await fastingRepository.getCurrentFast(targetUserId);
    if (currentFast) {
      return res.json(currentFast);
    }

    const tz = await loadUserTimezone(targetUserId);
    // If no manual fast is active, check if auto-calculation is enabled
    const autoFast = await fastingAutoCalculationService.getCurrentAutoFast(
      targetUserId,
      tz
    );
    res.json(autoFast || null);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error fetching current fast: ${error.message}`, error);
    res.status(500).json({ error: 'Failed to fetch current fast' });
  }
});
// Start a new fast
/**
 * @swagger
 * /fasting/start:
 *   post:
 *     summary: Start a new fast
 *     tags: [Wellness & Metrics]
 *     description: Starts a new fasting period for the authenticated user.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - start_time
 *               - fasting_type
 *             properties:
 *               start_time:
 *                 type: string
 *                 format: date-time
 *                 description: The start time of the fast.
 *               target_end_time:
 *                 type: string
 *                 format: date-time
 *                 description: The target end time of the fast.
 *               fasting_type:
 *                 type: string
 *                 description: The type of fast (e.g., "Intermittent Fasting").
 *               client_id:
 *                 type: string
 *                 format: uuid
 *                 description: Optional client-minted UUID for idempotent fast start replays.
 *     responses:
 *       200:
 *         description: Idempotent replay of an existing fast created with the same client_id.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FastingLog'
 *       201:
 *         description: Success starting fast.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FastingLog'
 *       400:
 *         description: Validation error or active fast already exists.
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.post('/start', async (req, res) => {
  const userId = req.userId;
  const { start_time, target_end_time, fasting_type, client_id } = req.body;
  let normalizedClientId: string | null = null;
  try {
    // Validation
    if (!start_time || !fasting_type) {
      return res
        .status(400)
        .json({ error: 'Start time and fasting type are required' });
    }
    if (client_id !== undefined && client_id !== null) {
      const parsedClientId = clientRequestIdSchema.safeParse(client_id);
      if (!parsedClientId.success) {
        return res.status(400).json({ error: 'client_id must be a UUID.' });
      }
      normalizedClientId = parsedClientId.data;
    }
    if (normalizedClientId) {
      const existing = await fastingRepository.findFastingLogByClientId(
        userId,
        normalizedClientId
      );
      if (existing) {
        return res.status(200).json(existing);
      }
    }
    // Check if there is already an active fast
    const activeFast = await fastingRepository.getCurrentFast(userId);
    if (activeFast) {
      if (normalizedClientId) {
        const racedExisting = await fastingRepository.findFastingLogByClientId(
          userId,
          normalizedClientId
        );
        if (racedExisting) {
          return res.status(200).json(racedExisting);
        }
      }
      return res.status(400).json({ error: 'There is already an active fast' });
    }
    const newFast = await fastingRepository.createFastingLog(
      userId,
      start_time,
      target_end_time,
      fasting_type,
      normalizedClientId
    );
    res.status(201).json(newFast);
  } catch (error) {
    if (
      normalizedClientId &&
      isUniqueViolationOn(error, FASTING_LOG_CLIENT_ID_INDEX)
    ) {
      try {
        const winner = await fastingRepository.findFastingLogByClientId(
          userId,
          normalizedClientId
        );
        if (winner) {
          return res.status(200).json(winner);
        }
      } catch (lookupError) {
        log(
          'error',
          `Error recovering fasting log after client_id conflict: ${describeError(lookupError)}`
        );
      }
    }
    log('error', `Error starting fast: ${describeError(error)}`);
    res.status(500).json({ error: 'Failed to start fast' });
  }
});
/**
 * @swagger
 * /fasting/end:
 *   post:
 *     summary: End an active fast
 *     tags: [Wellness & Metrics]
 *     description: Ends an active fasting period, calculates duration, and optionally logs mood.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - id
 *               - end_time
 *             properties:
 *               id:
 *                 type: string
 *                 description: The ID of the fast to end (UUID or auto-* identifier).
 *               start_time:
 *                 type: string
 *                 format: date-time
 *                 description: Optional start time to override.
 *               target_end_time:
 *                 type: string
 *                 format: date-time
 *                 description: Optional target end time of the fast.
 *               fasting_type:
 *                 type: string
 *                 description: Optional fasting protocol (e.g. 16:8).
 *               end_time:
 *                 type: string
 *                 format: date-time
 *                 description: The end time of the fast.
 *               outcome:
 *                 type: string
 *                 nullable: true
 *                 enum: [completed, ended_early, extended, interrupted, manual, null]
 *                 description: How the fast ended. Optional; omitted keeps the stored value, null clears it.
 *               end_reason:
 *                 type: string
 *                 nullable: true
 *                 description: Main reason the fast ended. Optional; omitted keeps the stored value, null clears it.
 *               secondary_reasons:
 *                 type: array
 *                 nullable: true
 *                 items:
 *                   type: string
 *                 description: Other reasons. Optional; omitted keeps the stored value, null clears it.
 *               difficulty:
 *                 type: integer
 *                 nullable: true
 *                 minimum: 0
 *                 maximum: 10
 *                 description: How hard the fast was, 0 to 10. Optional; omitted keeps the stored value, null clears it.
 *               notes:
 *                 type: string
 *                 nullable: true
 *                 description: A note about the fast. Optional; omitted keeps the stored value, null clears it.
 *               mood:
 *                 type: object
 *                 properties:
 *                   value:
 *                     type: integer
 *                     description: Mood intensity on a 10-100 scale; see the MoodEntry schema for the band boundaries.
 *                   notes:
 *                     type: string
 *     responses:
 *       200:
 *         description: Success ending fast.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FastingLog'
 *       400:
 *         description: Validation error.
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: Fast not found.
 *       409:
 *         description: Conflict (overlapping fast, cancelled fast, or mismatched completed fast).
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *       500:
 *         description: Internal server error.
 */
// End an active fast
router.post('/end', async (req, res) => {
  const userId = req.userId;
  const { id, start_time, end_time, target_end_time, fasting_type, mood } =
    req.body; // mood: { value, notes }
  if (!id || !end_time) {
    return res.status(400).json({ error: 'Fast ID and end time are required' });
  }
  const outcomeParse = parseOutcomeFields(req.body);
  if (!outcomeParse.ok) {
    return res.status(400).json({ error: 'Invalid fasting outcome fields' });
  }
  const outcomeFields = outcomeParse.fields;
  // The mood lands in the same 10-100 column `POST /api/mood` writes, so it is
  // brought into range the same way, and an unparseable value is rejected here,
  // before either branch writes anything, rather than reaching the column. A
  // mood with no value logs no check-in.
  let storedMoodValue: number | null = null;
  if (mood && mood.value !== null && mood.value !== undefined) {
    storedMoodValue = clampStoredMoodValue(mood.value);
    if (storedMoodValue === null) {
      return res.status(400).json({ error: 'Mood value must be a number' });
    }
  }
  try {
    if (!id || typeof id !== 'string') {
      return res.status(400).json({ error: 'Valid fast id is required' });
    }
    if (id.startsWith('auto-eating-window-')) {
      return res
        .status(400)
        .json({ error: 'Cannot end an eating window as a fast' });
    }
    const isAutoFast = id === 'auto-current' || id.startsWith('auto-');
    if (isAutoFast) {
      const tz = await loadUserTimezone(userId);
      const activeAuto = await fastingAutoCalculationService.getCurrentAutoFast(
        userId,
        tz
      );
      if (!activeAuto && !start_time) {
        return res.status(404).json({ error: 'Fast not found' });
      }

      const startUsed = start_time || activeAuto?.start_time;
      if (!startUsed) {
        return res.status(400).json({ error: 'Start time is required' });
      }
      const startTimeMs = new Date(startUsed).getTime();
      const endTimeMs = new Date(end_time).getTime();
      if (isNaN(startTimeMs) || isNaN(endTimeMs)) {
        return res
          .status(400)
          .json({ error: 'Valid start_time and end_time are required' });
      }
      if (startTimeMs > endTimeMs) {
        return res
          .status(400)
          .json({ error: 'start_time must be before end_time' });
      }

      const durationMinutes = Math.max(
        0,
        Math.round((endTimeMs - startTimeMs) / 60000)
      );
      const targetEnd = target_end_time || activeAuto?.target_end_time || null;
      const fastingType = fasting_type || activeAuto?.fasting_type || '16:8';

      const runLocked = fastingRepository.withUserLock
        ? <T>(
            fn: (
              dbClient?: Parameters<
                typeof fastingRepository.hasOverlappingFast
              >[3]
            ) => Promise<T>
          ) => fastingRepository.withUserLock(userId, fn)
        : <T>(
            fn: (
              dbClient?: Parameters<
                typeof fastingRepository.hasOverlappingFast
              >[3]
            ) => Promise<T>
          ) => fn(undefined);

      const outcomeResult = await runLocked(async (dbClient) => {
        // A fast starting nearby is this one (handled below). With none, one
        // that covers part of the period, added by hand say, must not be
        // doubled.
        const nearby = await fastingRepository.findFastNearStartTime(
          userId,
          new Date(startUsed),
          60,
          ...(dbClient ? ([dbClient] as const) : [])
        );
        if (
          !nearby &&
          (await fastingRepository.hasOverlappingFast(
            userId,
            startUsed,
            end_time,
            ...(dbClient ? ([dbClient] as const) : [])
          ))
        ) {
          return {
            status: 409 as const,
            error: 'Another fast already covers part of this time.',
          };
        }

        const completed = dbClient
          ? await fastingRepository.createCompletedFast(
              userId,
              startUsed,
              end_time,
              targetEnd,
              durationMinutes,
              fastingType,
              dbClient,
              ...(outcomeFields ? ([outcomeFields] as const) : [])
            )
          : outcomeFields
            ? await fastingRepository.createCompletedFast(
                userId,
                startUsed,
                end_time,
                targetEnd,
                durationMinutes,
                fastingType,
                undefined,
                outcomeFields
              )
            : await fastingRepository.createCompletedFast(
                userId,
                startUsed,
                end_time,
                targetEnd,
                durationMinutes,
                fastingType
              );
        // Nothing was inserted: re-read the fast that stood in the way so we
        // observe its current status (e.g. if auto-sync just completed it).
        const existing = completed
          ? null
          : await fastingRepository.findFastNearStartTime(
              userId,
              new Date(startUsed),
              60,
              ...(dbClient ? ([dbClient] as const) : [])
            );
        if (existing?.status === 'CANCELLED') {
          return {
            status: 409 as const,
            error: 'This fast was cancelled and cannot be ended.',
          };
        }
        // Answers belong to this fast only: another one that merely starts
        // nearby is not overwritten, and the person is told they were not
        // saved.
        const sameFast =
          existing !== null &&
          existing !== undefined &&
          Math.abs(new Date(existing.start_time).getTime() - startTimeMs) <=
            60_000;
        if (existing?.status === 'COMPLETED' && outcomeFields && !sameFast) {
          return {
            status: 409 as const,
            error:
              'Another fast already covers this time, so these answers were not saved.',
          };
        }

        let resultFast = completed;
        if (!resultFast && existing) {
          if (existing.status === 'ACTIVE') {
            resultFast = await fastingRepository.endFast(
              existing.id,
              userId,
              end_time,
              durationMinutes,
              undefined,
              dbClient,
              outcomeFields
            );
          }
          if (!resultFast) {
            // Already completed (auto-calculation may have ended it first):
            // keep its synced times, but do not lose the answers just given.
            if (outcomeFields) {
              await fastingRepository.updateFast(
                existing.id,
                userId,
                outcomeFields,
                ...(dbClient ? ([dbClient] as const) : [])
              );
            }
            resultFast = await fastingRepository.getFastingById(
              existing.id,
              userId,
              ...(dbClient ? ([dbClient] as const) : [])
            );
          }
        }
        return { status: 200 as const, resultFast };
      });

      if (outcomeResult.status !== 200) {
        return res
          .status(outcomeResult.status)
          .json({ error: outcomeResult.error });
      }
      // A retried end finds the fast already recorded; the mood write is keyed
      // on the end time, so it is still made once and only once.
      await saveFastingMoodCheckin(
        userId,
        storedMoodValue,
        mood?.notes,
        end_time
      );
      return res.json(outcomeResult.resultFast);
    }

    // Locked, so an edit made at the same time is not undone by the start read
    // here.
    const ended = await fastingRepository.withUserLock(
      userId,
      async (client) => {
        const fast = await fastingRepository.lockFast(id, userId, client);
        if (!fast) return { status: 404 as const, error: 'Fast not found' };
        const startUsed = start_time || fast.start_time;
        if (new Date(startUsed) > new Date(end_time)) {
          return {
            status: 400 as const,
            error: 'start_time must be before end_time',
          };
        }
        const durationMinutes = Math.max(
          0,
          Math.round(
            (new Date(end_time).getTime() - new Date(startUsed).getTime()) /
              60000
          )
        );
        return {
          status: 200 as const,
          fast: await fastingRepository.endFast(
            fast.id,
            userId,
            end_time,
            durationMinutes,
            startUsed,
            client,
            outcomeFields
          ),
        };
      }
    );
    if (ended.status !== 200) {
      return res.status(ended.status).json({ error: ended.error });
    }
    const updatedFast = ended.fast;
    // A retry of an already completed fast still reaches here; the mood write
    // is keyed on the end time, so it is made once and only once.
    if (updatedFast) {
      await saveFastingMoodCheckin(
        userId,
        storedMoodValue,
        mood?.notes,
        end_time
      );
    }
    res.json(updatedFast);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error ending fast: ${error.message}`);
    res.status(500).json({ error: 'Failed to end fast' });
  }
});

/**
 * @swagger
 * /fasting/manual:
 *   post:
 *     summary: Add a fast that already happened
 *     tags: [Wellness & Metrics]
 *     description: Creates a completed fasting log from a start and end time in the past. It behaves like a fast made with the timer, and may carry the optional outcome fields (outcome, end_reason, secondary_reasons, difficulty, notes).
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [start_time, end_time]
 *             properties:
 *               start_time:
 *                 type: string
 *                 format: date-time
 *               end_time:
 *                 type: string
 *                 format: date-time
 *               target_end_time:
 *                 type: string
 *                 format: date-time
 *                 nullable: true
 *               fasting_type:
 *                 type: string
 *               outcome:
 *                 type: string
 *                 nullable: true
 *               end_reason:
 *                 type: string
 *                 nullable: true
 *               secondary_reasons:
 *                 type: array
 *                 items:
 *                   type: string
 *               difficulty:
 *                 type: integer
 *                 minimum: 0
 *                 maximum: 10
 *               notes:
 *                 type: string
 *     responses:
 *       201:
 *         description: The new completed fast.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FastingLog'
 *       400:
 *         description: Validation error, or the fast ends more than five minutes in the future (a small allowance for a phone clock that runs ahead).
 *       409:
 *         description: The fast overlaps another fast.
 */
router.post('/manual', async (req, res) => {
  const userId = req.userId;
  const parsed = manualFastRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues });
  }
  const { start_time, end_time, target_end_time, fasting_type, ...rest } =
    parsed.data;
  // A few minutes of slack covers a phone clock that runs ahead of the server.
  if (new Date(end_time).getTime() > Date.now() + 5 * 60 * 1000) {
    return res.status(400).json({ error: 'end_time cannot be in the future' });
  }
  try {
    const durationMinutes = Math.max(
      0,
      Math.round(
        (new Date(end_time).getTime() - new Date(start_time).getTime()) / 60000
      )
    );
    const created = await fastingRepository.createManualFast(
      userId,
      {
        startTime: start_time,
        endTime: end_time,
        targetEndTime: target_end_time ?? null,
        durationMinutes,
        fastingType: fasting_type ?? 'Custom',
      },
      normalizeFastingOutcomeFields(rest)
    );
    if (!created) {
      return res
        .status(409)
        .json({ error: 'This fast overlaps another fast you already have.' });
    }
    res.status(201).json(created);
  } catch (error) {
    log('error', `Error adding manual fast: ${describeError(error)}`);
    res.status(500).json({ error: 'Failed to add fast' });
  }
});

// Fasting Preferences
router.get('/preferences', async (req, res) => {
  const userId = req.userId;
  try {
    const prefs =
      await fastingPreferencesRepository.getFastingPreferences(userId);
    res.json(prefs);
  } catch (error) {
    log(
      'error',
      `Error fetching fasting preferences: ${(error as Error).message}`,
      error
    );
    res.status(500).json({ error: 'Failed to fetch fasting preferences' });
  }
});

router.put('/preferences', async (req, res) => {
  const userId = req.userId;
  const parsed = userFastingPreferencesMutatorSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues });
  }

  try {
    const updated = await fastingPreferencesRepository.upsertFastingPreferences(
      userId,
      parsed.data
    );
    if (updated.auto_calculate) {
      const tz = await loadUserTimezone(userId);
      await fastingAutoCalculationService.syncCompletedAutoFasts(
        userId,
        tz,
        updated
      );
    }
    res.json(updated);
  } catch (error) {
    log(
      'error',
      `Error updating fasting preferences: ${(error as Error).message}`,
      error
    );
    res.status(500).json({ error: 'Failed to update fasting preferences' });
  }
});

// Auto-calculated Fasting History
router.get('/calculated', async (req, res) => {
  const userId = req.userId;
  const { startDate, endDate } = req.query;
  try {
    const tz = await loadUserTimezone(userId);
    const end = (endDate as string) || todayInZone(tz);
    const start = (startDate as string) || addDays(end, -30);
    const fasts =
      await fastingAutoCalculationService.getCalculatedFastingHistory(
        userId,
        start,
        end,
        tz
      );
    res.json(fasts);
  } catch (error) {
    log(
      'error',
      `Error calculating fasting history: ${(error as Error).message}`,
      error
    );
    res.status(500).json({ error: 'Failed to calculate fasting history' });
  }
});

// Update a fast (edit start/end times, etc)

/**
 * @swagger
 * /fasting/{id}:
 *   put:
 *     summary: Update an existing fast
 *     tags: [Wellness & Metrics]
 *     description: Updates the details of an existing fasting log.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the fast to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/FastingLog'
 *     responses:
 *       200:
 *         description: Success updating fast.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/FastingLog'
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: Fast not found.
 *       500:
 *         description: Internal server error.
 */
router.put('/:id', async (req, res) => {
  const userId = req.userId;
  const { id } = req.params;
  const updates = req.body;
  const outcomeParse = parseOutcomeFields(updates ?? {});
  if (!outcomeParse.ok) {
    return res.status(400).json({ error: 'Invalid fasting outcome fields' });
  }
  if (outcomeParse.fields) Object.assign(updates, outcomeParse.fields);
  try {
    // Locked, so an edit made over MCP at the same time cannot leave a duration
    // that differs from the saved times.
    const result = await fastingRepository.withUserLock(
      userId,
      async (client) => {
        const fast = await fastingRepository.lockFast(id, userId, client);
        if (!fast) return { status: 404, body: { error: 'Fast not found' } };

        const startUsed =
          updates.start_time !== undefined
            ? updates.start_time
            : fast.start_time;
        const endUsed =
          updates.end_time !== undefined ? updates.end_time : fast.end_time;

        if (startUsed && endUsed) {
          if (new Date(startUsed) > new Date(endUsed)) {
            return {
              status: 400,
              body: { error: 'start_time must be before end_time' },
            };
          }
          updates.duration_minutes = Math.round(
            (new Date(endUsed).getTime() - new Date(startUsed).getTime()) /
              60000
          );
        } else if (updates.end_time === null) {
          updates.duration_minutes = null;
        }

        return {
          status: 200,
          body: await fastingRepository.updateFast(id, userId, updates, client),
        };
      }
    );
    res.status(result.status).json(result.body);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error updating fast: ${error.message}`);
    res.status(500).json({ error: 'Failed to update fast' });
  }
});

// Delete a fast
/**
 * @swagger
 * /fasting/{id}:
 *   delete:
 *     summary: Delete a fasting log
 *     tags: [Wellness & Metrics]
 *     description: Deletes an existing fasting log.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the fast to delete.
 *     responses:
 *       200:
 *         description: Success deleting fast.
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: Fast not found.
 *       500:
 *         description: Internal server error.
 */
router.delete('/:id', async (req, res) => {
  const userId = req.userId;
  const { id } = req.params;
  try {
    const deletedFast = await fastingRepository.deleteFastingLog(id, userId);
    if (!deletedFast) {
      return res.status(404).json({ error: 'Fast not found' });
    }
    res.json({ message: 'Fast deleted successfully', deletedFast });
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error deleting fast: ${error.message}`);
    res.status(500).json({ error: 'Failed to delete fast' });
  }
});

// Get Fasting History
/**
 * @swagger
 * /fasting/history:
 *   get:
 *     summary: Get fasting history
 *     tags: [Wellness & Metrics]
 *     description: Retrieves a paginated history of fasting logs for the authenticated user.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 50
 *         description: Maximum number of records to return.
 *       - in: query
 *         name: offset
 *         schema:
 *           type: integer
 *           default: 0
 *         description: Number of records to skip.
 *     responses:
 *       200:
 *         description: A list of fasting logs.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/FastingLog'
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.get('/history', async (req, res) => {
  const userId = req.userId;
  log(
    'debug',
    `GET /history: Fetching history for userId: ${userId} with params:`,
    req.query
  );
  const { limit, offset } = req.query;
  try {
    const history = await fastingRepository.getFastingHistory(
      userId,
      // @ts-expect-error TS(2345): Argument of type 'string | ParsedQs | (string | Pa... Remove this comment to see the full error message
      limit,
      offset
    );
    res.json(history);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error fetching fasting history: ${error.message}`, error);
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});
// Get Stats
/**
 * @swagger
 * /fasting/stats:
 *   get:
 *     summary: Get fasting statistics
 *     tags: [Wellness & Metrics]
 *     description: Retrieves summary statistics for the user's fasting history.
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Fasting statistics.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 total_completed_fasts:
 *                   type: integer
 *                 total_minutes_fasted:
 *                   type: integer
 *                 average_duration_minutes:
 *                   type: number
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.get('/stats', async (req, res) => {
  const userId = req.userId;
  log('debug', `GET /stats: Fetching stats for userId: ${userId}`);
  try {
    const stats = await fastingRepository.getFastingStats(userId);
    res.json(stats);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error fetching fasting stats: ${error.message}`, error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});
// Get fasting logs within a date range
/**
 * @swagger
 * /fasting/history/range/{startDate}/{endDate}:
 *   get:
 *     summary: Get fasting logs by date range
 *     tags: [Wellness & Metrics]
 *     description: Retrieves completed fasting logs within a specified date range.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: startDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Start date (YYYY-MM-DD).
 *       - in: path
 *         name: endDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: End date (YYYY-MM-DD).
 *     responses:
 *       200:
 *         description: A list of fasting logs within the range.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/FastingLog'
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.get('/history/range/:startDate/:endDate', async (req, res) => {
  const { startDate, endDate } = req.params;

  const userId = req.userId;
  log(
    'debug',
    `GET /history/range: start=${startDate}, end=${endDate}, userId=${userId}`
  );
  try {
    const tz = await loadUserTimezone(userId);
    const logs = await fastingRepository.getFastingLogsByDateRange(
      userId,
      startDate,
      endDate,
      tz
    );
    res.json(logs);
  } catch (error) {
    log(
      'error',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Error fetching fasting logs by range: ${error.message}`,
      error
    );
    res.status(500).json({ error: 'Failed to fetch fasting logs by range' });
  }
});

router.post('/sync', async (req, res) => {
  const userId = req.userId;
  try {
    const tz = await loadUserTimezone(userId);
    const syncedCount =
      await fastingAutoCalculationService.syncCompletedAutoFasts(userId, tz);
    res.json({ success: true, syncedCount });
  } catch (error) {
    log('error', `Error syncing fasts: ${(error as Error).message}`, error);
    res.status(500).json({ error: 'Failed to sync fasting logs' });
  }
});

export default router;
