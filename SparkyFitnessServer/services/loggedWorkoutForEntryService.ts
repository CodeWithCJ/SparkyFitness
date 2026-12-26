import type {
  CreateLoggedWorkoutRequest,
  PresetSessionResponse,
} from '@workspace/shared';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  getUnlinkedSyncedWorkout,
  setCalorieLinkWithClient,
} from './exerciseCalorieLinkService.js';
import {
  createGroupedWorkoutSession,
  getGroupedWorkoutSessionById,
} from './exerciseService.js';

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
  body: CreateLoggedWorkoutRequest
): Promise<{ session: PresetSessionResponse; replayed: boolean }> {
  if (body.id) {
    const existing: PresetSessionResponse | null =
      await getGroupedWorkoutSessionById(userId, body.id);
    // A session is only ever committed together with its link.
    if (existing) return { session: existing, replayed: true };
  }
  const synced = await getUnlinkedSyncedWorkout(
    userId,
    actingUserId,
    syncedEntryId
  );
  const tz = await loadUserTimezone(userId);
  const session: PresetSessionResponse | null =
    await createGroupedWorkoutSession(
      userId,
      actingUserId,
      {
        id: body.id,
        workout_preset_id: body.workout_preset_id ?? null,
        entry_date: synced.entry_date,
        name: body.name || synced.name || 'Workout',
        notes: body.notes ?? null,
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
          resolution: 'synced',
        });
      }
    );
  if (!session) {
    throw new Error('Created workout session was not found.');
  }
  // Read again: the link was written after the session was.
  const linked: PresetSessionResponse | null =
    await getGroupedWorkoutSessionById(userId, session.id);
  return { session: linked ?? session, replayed: false };
}
