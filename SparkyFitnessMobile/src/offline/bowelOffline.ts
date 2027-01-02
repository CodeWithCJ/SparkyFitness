/**
 * Bowel movements with or without a connection (#4798). The day is read from
 * the server or the phone's copy, with the logs still waiting to upload laid
 * over it. The "no movement" mark needs a connection.
 */
import {
  addDays,
  bowelDays,
  daysSinceLastMovement,
  type BowelDaySummaryResponse,
  type BowelMovementResponse,
  type CreateBowelMovementBody,
  type UpdateBowelMovementBody,
} from '@workspace/shared';
import {
  createBowelMovement,
  deleteBowelMovement,
  fetchBowelDaySummary,
  updateBowelMovement,
} from '../services/api/bowelTrackingApi';
import { getCacheRow, putCacheRows } from './cacheStore';
import { CACHE_COLLECTIONS } from './collections';
import {
  changeOrQueue,
  createOrQueue,
  overlayEntries,
  removeOrQueue,
} from './wellnessEntries';
import type { OutboxRow } from './types';
import { BOWEL_LOG, waitingRows, type BowelPayload } from './wellnessQueue';
import { withOfflineFallback } from './withOfflineFallback';

const WEEK_DAYS = 7;

/** A movement as it will look once uploaded. */
export function localBowelMovement(
  body: CreateBowelMovementBody,
  id: string,
  loggedAt: number = Date.now()
): BowelMovementResponse {
  const now = new Date(loggedAt).toISOString();
  return {
    id,
    user_id: '',
    entry_date: body.entry_date,
    occurred_at: body.occurred_at ?? now,
    bristol_type: body.bristol_type ?? null,
    amount: body.amount ?? null,
    colour: body.colour ?? null,
    urgency: body.urgency ?? null,
    pain: body.pain ?? null,
    straining: body.straining ?? 0,
    incomplete: body.incomplete ?? false,
    blood: body.blood ?? false,
    mucus: body.mucus ?? false,
    duration_seconds: body.duration_seconds ?? null,
    notes: body.notes ?? null,
    created_at: now,
    updated_at: now,
  };
}

function emptyDay(date: string): BowelDaySummaryResponse {
  return {
    entry_date: date,
    count: 0,
    no_movement: false,
    last: null,
    days_since_last: null,
    last_7_days_count: 0,
    week: bowelDays([], [], addDays(date, 1 - WEEK_DAYS), date),
    entries: [],
  };
}

const newestFirst = (a: BowelMovementResponse, b: BowelMovementResponse) =>
  b.occurred_at.localeCompare(a.occurred_at);

/** The saved day with the waiting adds, changes and removals applied. */
export function overlayBowelDay(
  saved: BowelDaySummaryResponse,
  rows: readonly OutboxRow[]
): BowelDaySummaryResponse {
  if (rows.length === 0) return saved;
  const date = saved.entry_date;
  const entries = overlayEntries<
    BowelMovementResponse,
    CreateBowelMovementBody,
    UpdateBowelMovementBody
  >(
    saved.entries,
    rows.filter((row) => row.entryDate === date),
    (create, id, _display, row) => localBowelMovement(create, id, row.createdAt)
  ).sort(newestFirst);

  // Movements logged on the phone for the other days of the week.
  const added: BowelMovementResponse[] = [];
  const removed = new Set<string>();
  for (const row of rows) {
    const payload = row.payload as BowelPayload;
    if (payload.deleted) removed.add(row.entityId);
    else if (payload.create && payload.create.entry_date <= date) {
      // A waiting log can carry a later edit of itself.
      added.push({
        ...localBowelMovement(payload.create, row.entityId, row.createdAt),
        ...payload.patch,
      } as BowelMovementResponse);
    }
  }
  const week = saved.week.map((day) => {
    const count =
      day.date === date
        ? entries.length
        : day.count + added.filter((m) => m.entry_date === day.date).length;
    return { ...day, count, no_movement: count === 0 && day.no_movement };
  });
  const candidates = [
    // An edited movement is taken from the list, not as it was saved.
    ...(saved.last &&
    !removed.has(saved.last.id) &&
    !entries.some((m) => m.id === saved.last?.id)
      ? [saved.last]
      : []),
    // The list already holds this day's waiting logs.
    ...added.filter((m) => m.entry_date !== date),
    ...entries,
  ].sort(newestFirst);
  const last = candidates[0] ?? null;
  const today = week[week.length - 1];
  return {
    ...saved,
    entries,
    week,
    count: entries.length,
    no_movement: today?.no_movement ?? false,
    last,
    days_since_last: daysSinceLastMovement(last?.entry_date ?? null, date),
    last_7_days_count: week.reduce((sum, day) => sum + day.count, 0),
  };
}

export async function readBowelDay(
  date: string
): Promise<BowelDaySummaryResponse> {
  const saved = await withOfflineFallback<BowelDaySummaryResponse>({
    fetch: () => fetchBowelDaySummary(date),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.bowelDay, [
        { key: date, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.bowelDay,
        date
      );
      if (row) return row.payload as BowelDaySummaryResponse;
      // A day never loaded is unknown, unless something waits to be shown.
      return (await waitingRows(BOWEL_LOG)).length > 0 ? emptyDay(date) : null;
    },
  });
  return overlayBowelDay(saved, await waitingRows(BOWEL_LOG));
}

export function logBowelMovement(
  body: CreateBowelMovementBody,
  replayKey?: string
): Promise<BowelMovementResponse> {
  // The time is fixed now, so a log sent later keeps when it happened.
  const occurredAt = body.occurred_at ?? new Date().toISOString();
  const create = { ...body, occurred_at: occurredAt };
  return createOrQueue<BowelMovementResponse>({
    kind: BOWEL_LOG,
    clientId: replayKey,
    entryDate: create.entry_date,
    body: create,
    send: (clientId) => createBowelMovement({ ...create, client_id: clientId }),
    queued: (pendingId) => localBowelMovement(create, pendingId),
  });
}

export function changeBowelMovement(
  entry: BowelMovementResponse,
  patch: UpdateBowelMovementBody
): Promise<BowelMovementResponse> {
  return changeOrQueue<BowelMovementResponse>({
    kind: BOWEL_LOG,
    id: entry.id,
    entryDate: patch.entry_date ?? entry.entry_date,
    change: { patch },
    send: () => updateBowelMovement(entry.id, patch),
    queued: () => ({ ...entry, ...patch }) as BowelMovementResponse,
  });
}

export function removeBowelMovement(
  entry: Pick<BowelMovementResponse, 'id' | 'entry_date'>
): Promise<void> {
  return removeOrQueue({
    kind: BOWEL_LOG,
    id: entry.id,
    entryDate: entry.entry_date,
    send: () => deleteBowelMovement(entry.id),
  });
}
