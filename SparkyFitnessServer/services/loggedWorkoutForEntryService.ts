import type { z } from 'zod';
import type {
  PresetSessionResponse,
  presetSessionExerciseRequestSchema,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  CalorieLinkError,
  getUnlinkedSyncedWorkout,
  isSyncedEntryLinkedTo,
  setCalorieLinkWithClient,
} from './exerciseCalorieLinkService.js';
import {
  createGroupedWorkoutSession,
  getGroupedWorkoutSessionById,
} from './exerciseService.js';

/** A logged workout to create; omitted values are derived on insert. */
export interface LoggedWorkoutInput {
  id?: string;
  name?: string | null;
  notes?: string | null;
  location?: string | null;
  workout_preset_id?: number | null;
  exercises: (z.input<typeof presetSessionExerciseRequestSchema> & {
    distance?: number;
    avg_heart_rate?: number;
  })[];
}

/**
 * The session a repeated request already made. A session under this id that is
 * not linked to the synced workout is some other workout, not a replay.
 */
async function findReplay(
  userId: string,
  actingUserId: string,
  syncedEntryId: string,
  sessionId: string
): Promise<PresetSessionResponse | null> {
  const existing: PresetSessionResponse | null =
    await getGroupedWorkoutSessionById(userId, sessionId);
  if (!existing) return null;
  const linked = await isSyncedEntryLinkedTo(
    userId,
    actingUserId,
    syncedEntryId,
    existing.exercises.map((exercise) => exercise.id)
  );
  if (!linked) {
    throw new CalorieLinkError(
      'A workout session with this id cannot be created.',
      409
    );
  }
  return existing;
}

/**
 * Exercises added to a workout a watch or app synced (#3262). They are stored
 * as a workout logged here and linked to the synced one, never written onto it,
 * so the next sync cannot overwrite them. The new link counts the synced
 * calories.
 */
export async function createLoggedWorkoutForEntry(
  userId: string,
  actingUserId: string,
  syncedEntryId: string,
  body: LoggedWorkoutInput
): Promise<{ session: PresetSessionResponse; replayed: boolean }> {
  const replay = () =>
    body.id
      ? findReplay(userId, actingUserId, syncedEntryId, body.id)
      : Promise.resolve(null);
  const existing = await replay();
  if (existing) return { session: existing, replayed: true };
  let session: PresetSessionResponse | null;
  try {
    session = await create(userId, actingUserId, syncedEntryId, body);
  } catch (error) {
    // Two copies of one request racing: the other one may have just saved it.
    const saved = await replay().catch(() => null);
    if (saved) return { session: saved, replayed: true };
    throw error;
  }
  if (!session) {
    throw new Error('Created workout session was not found.');
  }
  // Read again: the link was written after the session was. The workout is
  // saved by now, so a failed read must not report a failed create.
  const linked: PresetSessionResponse | null =
    await getGroupedWorkoutSessionById(userId, session.id).catch(
      (error: unknown) => {
        log('warn', '[CALORIE LINK] Could not read back a workout:', error);
        return null;
      }
    );
  return { session: linked ?? session, replayed: false };
}

async function create(
  userId: string,
  actingUserId: string,
  syncedEntryId: string,
  body: LoggedWorkoutInput
): Promise<PresetSessionResponse | null> {
  const synced = await getUnlinkedSyncedWorkout(
    userId,
    actingUserId,
    syncedEntryId
  );
  const tz = await loadUserTimezone(userId);
  return createGroupedWorkoutSession(
    userId,
    actingUserId,
    {
      id: body.id,
      workout_preset_id: body.workout_preset_id ?? null,
      entry_date: synced.entry_date,
      name: body.name || synced.name || 'Workout',
      notes: body.notes ?? null,
      location: body.location ?? null,
      source: 'manual',
      exercises: body.exercises.map((exercise) => ({
        ...exercise,
        entry_time: exercise.entry_time ?? synced.entry_time,
      })),
    },
    async (client, created) => {
      const anchor = created.exercises[0];
      if (!anchor) return;
      await setCalorieLinkWithClient(client, userId, tz, anchor.id, {
        synced_entry_id: syncedEntryId,
        // A copy with no calories must not turn the workout's into 0.
        resolution: synced.calories_burned > 0 ? 'synced' : 'sparkyfitness',
      });
    }
  );
}
