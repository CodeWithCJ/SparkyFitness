import {
  ACTIVITY_MAP_PAGE_SIZE,
  activityMapLines,
  activitySportLabel,
  classifyActivitySport,
  encodeMapLine,
  routeDistanceMeters,
  type ActivityMapQuery,
  type ActivityMapResponse,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { withClient } from '../db/clientScope.js';
import { getSystemClient } from '../db/poolManager.js';
import {
  countStaleTracks,
  getMapLinesPage,
  getStaleTracks,
  saveMapLines,
  type ActivityMapDb,
  type StaleTrack,
} from '../models/activityMapRepository.js';

/** Full tracks held in memory at once. */
const FILL_BATCH_SIZE = 25;
/** Batches worked out while someone waits for their map. */
const FILL_BATCHES_ON_READ = 4;

/** How long a track that could not be worked out is left alone. */
const RETRY_AFTER_MS = 10 * 60 * 1000;
/**
 * Tracks that could not be worked out, and when, so one bad track cannot hold
 * up the rest. They are tried again after a pause.
 */
const failedAt = new Map<string, number>();

function recentlyFailedIds(): string[] {
  const now = Date.now();
  const ids: string[] = [];
  for (const [id, at] of failedAt) {
    if (now - at >= RETRY_AFTER_MS) failedAt.delete(id);
    else ids.push(id);
  }
  return ids;
}

async function saveLineOf(db: ActivityMapDb, track: StaleTrack) {
  const lines = activityMapLines(track.points);
  await saveMapLines(db, {
    exercise_entry_id: track.id,
    user_id: track.userId,
    sport: classifyActivitySport(track).sport,
    lines: lines.map(encodeMapLine),
    distance_meters: lines.reduce(
      (sum, line) => sum + routeDistanceMeters(line),
      0
    ),
    track_revision: track.trackRevision,
  });
}

/**
 * Works out one batch of missing or outdated lines, newest first, for one
 * person or for everyone. Returns how many tracks it looked at; 0 means done.
 */
async function fillBatch(
  db: ActivityMapDb,
  userId: string | null
): Promise<number> {
  const tracks = await getStaleTracks(
    db,
    userId,
    recentlyFailedIds(),
    FILL_BATCH_SIZE
  );
  for (const track of tracks) {
    try {
      await saveLineOf(db, track);
    } catch (error) {
      failedAt.set(track.id, Date.now());
      log('error', `Activity map line failed for entry ${track.id}:`, error);
    }
  }
  return tracks.length;
}

/** One background batch over everyone's tracks. Returns 0 when all are done. */
export async function backfillActivityMapLines(): Promise<number> {
  const client = await getSystemClient();
  try {
    return await fillBatch(client, null);
  } finally {
    client.release();
  }
}

/**
 * One page of the person's activity map. The first page first catches up on
 * their newest tracks, so a run is on the map as soon as it is saved without
 * the save itself doing (or failing on) any of this work.
 */
export async function getActivityMap(
  userId: string,
  query: ActivityMapQuery
): Promise<ActivityMapResponse> {
  return withClient(
    { targetUserId: userId, actorUserId: userId },
    async (db) => {
      let pending = 0;
      if (!query.cursor) {
        for (let i = 0; i < FILL_BATCHES_ON_READ; i++) {
          if ((await fillBatch(db, userId)) < FILL_BATCH_SIZE) break;
        }
        pending = await countStaleTracks(db, userId, recentlyFailedIds());
      }
      const rows = await getMapLinesPage(db, userId, query);
      const page = rows.slice(0, ACTIVITY_MAP_PAGE_SIZE);
      const last = page.at(-1);
      return {
        activities: page.map((row) => ({
          exercise_entry_id: row.id,
          entry_date: row.entryDate,
          name: row.name || activitySportLabel(row.sport),
          sport: row.sport,
          source: row.source,
          distance_km: row.distanceKm,
          lines: row.lines,
        })),
        next_cursor:
          last && rows.length > page.length
            ? `${last.entryDate}_${last.id}`
            : null,
        pending_count: pending,
      };
    }
  );
}
