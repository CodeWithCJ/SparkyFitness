import type { PoolClient } from 'pg';
import {
  MIN_TRIMMED_SECONDS,
  suggestTrimEnd,
  trackTotals,
  trimTrack,
  type ActivityTrimState,
  type TrimActivityRequest,
  type TrimWindow,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import * as edits from '../models/exerciseEntryEditRepository.js';
import { reapplyCalorieLinkWithClient } from './exerciseCalorieLinkService.js';
import {
  trimActivity,
  TRIMMED_ENTRY_COLUMNS,
  type ActivityParts,
} from './activityTrimCompute.js';

const ON_FOOT = /run|jog|walk|hik|treadmill/i;

export class ActivityEditError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404
  ) {
    super(message);
    this.name = 'ActivityEditError';
  }
}

const notFound = () => new ActivityEditError('Exercise entry not found.', 404);

async function inTransaction<T>(
  userId: string,
  actingUserId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    try {
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    client.release();
  }
}

const hasRoute = (parts: ActivityParts) =>
  parts.points.some((p) => p.lat !== undefined && p.lon !== undefined);

const trackSignature = (parts: ActivityParts) =>
  `${parts.points.length}|${parts.points[0]?.t ?? ''}|${parts.points[parts.points.length - 1]?.t ?? ''}`;

const appliedState = (parts: ActivityParts): edits.AppliedState => ({
  entry: parts.entry,
  track: trackSignature(parts),
  laps: parts.laps,
  zones: parts.zones,
  sets: parts.sets,
});

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a === 'number' || typeof b === 'number') {
    return a !== null && b !== null && Math.abs(Number(a) - Number(b)) < 0.01;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    // Sets get new ids when a sync adds the entry again.
    keys.delete('id');
    return [...keys].every((key) => same(left[key], right[key]));
  }
  return false;
};

/**
 * Brings the recorded values up to date with whatever a sync wrote over the
 * trimmed ones: a changed part is the new recording, the rest is as kept.
 */
function refreshedOriginal(
  edit: edits.ActivityEditRow,
  current: ActivityParts,
  manualFields: readonly string[]
): { original: ActivityParts; manual: Partial<ActivityParts['entry']> } {
  const original: ActivityParts = {
    ...edit.original,
    entry: { ...edit.original.entry },
  };
  const manual: Partial<ActivityParts['entry']> = {};
  for (const column of TRIMMED_ENTRY_COLUMNS) {
    if (same(current.entry[column], edit.applied.entry[column])) continue;
    // A value the person typed after trimming stays as they typed it.
    if (manualFields.includes(column)) manual[column] = current.entry[column];
    else original.entry[column] = current.entry[column];
  }
  if (
    current.points.length > 0 &&
    trackSignature(current) !== edit.applied.track
  ) {
    original.points = current.points;
  }
  for (const part of ['laps', 'zones', 'sets'] as const) {
    if (current[part].length > 0 && !same(current[part], edit.applied[part])) {
      original[part] = current[part] as never;
    }
  }
  return { original, manual };
}

async function applyWithClient(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  entry: edits.LockedEntry,
  existing: edits.ActivityEditRow | null,
  window: TrimWindow,
  original: ActivityParts,
  manual: Partial<ActivityParts['entry']> = {}
): Promise<void> {
  const trimmed = trimActivity(original, window);
  Object.assign(trimmed.entry, manual);
  await edits.writeParts(client, userId, entry, trimmed);
  await edits.saveEdit(
    client,
    userId,
    actingUserId,
    entry,
    existing,
    window,
    original,
    // Read back, so what is compared later is what the database kept.
    appliedState(await edits.readParts(client, entry.id))
  );
  if (entry.calorie_link_id) {
    await reapplyCalorieLinkWithClient(client, userId, entry.calorie_link_id);
  }
}

export async function getTrimState(
  userId: string,
  actingUserId: string,
  entryId: string
): Promise<ActivityTrimState> {
  return inTransaction(userId, actingUserId, async (client) => {
    const entry = await edits.lockEntry(client, userId, entryId);
    if (!entry) throw notFound();
    const edit = await edits.getEditByEntry(client, entryId);
    const parts = edit ? edit.original : await edits.readParts(client, entryId);
    const canTrim = hasRoute(parts) && parts.points.length > 2;
    const distance = parts.entry.distance;
    const duration = parts.entry.duration_minutes;
    return {
      can_trim: canTrim,
      trimmed: edit !== null,
      keep_from: edit?.keep_from.toISOString() ?? null,
      keep_to: edit?.keep_to.toISOString() ?? null,
      points: canTrim
        ? parts.points.map(({ t, lat, lon, dist, speed }) => ({
            t,
            lat,
            lon,
            dist,
            speed,
          }))
        : [],
      distance_km: distance === null ? null : Number(distance),
      duration_minutes: duration === null ? null : Number(duration),
      suggestion:
        canTrim && !edit
          ? suggestTrimEnd(
              parts.points,
              ON_FOOT.test(entry.exercise_name ?? '')
            )
          : null,
    };
  });
}

export async function trimEntry(
  userId: string,
  actingUserId: string,
  entryId: string,
  body: TrimActivityRequest
): Promise<void> {
  await inTransaction(userId, actingUserId, async (client) => {
    const entry = await edits.lockEntry(client, userId, entryId);
    if (!entry) throw notFound();
    const existing = await edits.getEditByEntry(client, entryId);
    const current = await edits.readParts(client, entryId);
    const { original, manual } = existing
      ? refreshedOriginal(existing, current, entry.manual_fields)
      : { original: current, manual: {} };
    if (!hasRoute(original)) {
      throw new ActivityEditError('This activity has no route to trim.', 400);
    }
    const kept = trimTrack(original.points, body);
    if (
      kept.length < 2 ||
      trackTotals(kept).elapsedSeconds < MIN_TRIMMED_SECONDS
    ) {
      throw new ActivityEditError(
        'At least a minute of the activity has to be kept.',
        400
      );
    }
    await applyWithClient(
      client,
      userId,
      actingUserId,
      entry,
      existing,
      body,
      original,
      manual
    );
  });
}

export async function undoTrim(
  userId: string,
  actingUserId: string,
  entryId: string
): Promise<void> {
  await inTransaction(userId, actingUserId, async (client) => {
    const entry = await edits.lockEntry(client, userId, entryId);
    if (!entry) throw notFound();
    const edit = await edits.getEditByEntry(client, entryId);
    if (!edit) return;
    const current = await edits.readParts(client, entryId);
    const { original, manual } = refreshedOriginal(
      edit,
      current,
      entry.manual_fields
    );
    Object.assign(original.entry, manual);
    await edits.writeParts(client, userId, entry, original);
    await edits.deleteEdit(client, edit.id);
    if (entry.calorie_link_id) {
      await reapplyCalorieLinkWithClient(client, userId, entry.calorie_link_id);
    }
  });
}

/**
 * Trims again whatever a sync or upload has just written back. Call it after
 * anything that stores tracks. Never throws: the sync it follows has already
 * been saved.
 */
export async function reapplyActivityEdits(userId: string): Promise<void> {
  try {
    const client = await getClient(userId);
    let rules: edits.ActivityEditRow[];
    try {
      rules = await edits.getEditsForUser(client, userId);
    } finally {
      client.release();
    }
    for (const rule of rules) {
      try {
        await reapplyOne(userId, rule);
      } catch (error) {
        log('error', `[activityEdit] Could not re-apply ${rule.id}:`, error);
      }
    }
  } catch (error) {
    log('error', '[activityEdit] Could not read activity edits:', error);
  }
}

async function reapplyOne(
  userId: string,
  rule: edits.ActivityEditRow
): Promise<void> {
  await inTransaction(userId, userId, async (client) => {
    let entryId = rule.exercise_entry_id;
    // A sync deleted the entry and added it again. Entries made by hand share
    // their exercise's source_id, so only a sync's id names one activity.
    if (!entryId && rule.source && rule.source_id && rule.source !== 'Manual') {
      entryId = await edits.findReplacementEntryId(
        client,
        userId,
        rule.source,
        rule.source_id
      );
    }
    if (!entryId) return;
    const entry = await edits.lockEntry(client, userId, entryId);
    if (!entry) return;
    const current = await edits.readParts(client, entryId);
    const unchanged =
      rule.exercise_entry_id === entryId &&
      same(current.entry, rule.applied.entry) &&
      trackSignature(current) === rule.applied.track &&
      same(current.laps, rule.applied.laps) &&
      same(current.zones, rule.applied.zones) &&
      same(current.sets, rule.applied.sets);
    if (unchanged) return;
    const { original, manual } = refreshedOriginal(
      rule,
      current,
      entry.manual_fields
    );
    await applyWithClient(
      client,
      userId,
      userId,
      entry,
      rule,
      {
        keep_from: rule.keep_from.toISOString(),
        keep_to: rule.keep_to.toISOString(),
      },
      original,
      manual
    );
  });
}
