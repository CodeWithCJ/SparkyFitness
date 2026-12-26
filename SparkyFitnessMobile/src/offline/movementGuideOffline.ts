/**
 * Movement guides with no connection (#2758). A save replaces the guide for
 * that exercise, source and view, so sending it again is always safe.
 */
import {
  saveMovementGuideBodySchema,
  type MovementGuideListResponse,
  type MovementGuideResponse,
  type SaveMovementGuideBody,
} from '@workspace/shared';
import {
  deleteMovementGuide,
  fetchMovementGuides,
  saveMovementGuide,
} from '../services/api/movementGuidesApi';
import { getTodayDate } from '../utils/dateUtils';
import { getActiveServerConfigId } from '../services/storage';
import { getOfflineDb } from './db';
import { deleteUnconfirmedForEntity } from './outbox';
import { signedInUserId } from './syncEngine';
import { sendOrQueue, waitingRows } from './wellnessQueue';
import { notifyOutboxChanged } from './events';

export const MOVEMENT_GUIDE_SAVE = 'movement_guide.save';
const PENDING_PREFIX = 'pending:';

type GuideKey = Pick<SaveMovementGuideBody, 'exercise_id' | 'source' | 'view'>;

const entityOf = ({ exercise_id, source, view }: GuideKey) =>
  `${exercise_id}:${source}:${view}`;

/** The queued payload less the queue's own bookkeeping. */
export function queuedGuideBody(
  payload: unknown
): SaveMovementGuideBody | null {
  const { exercise_id, source, view, guide } = (payload ??
    {}) as Partial<SaveMovementGuideBody>;
  const parsed = saveMovementGuideBodySchema.safeParse({
    exercise_id,
    source,
    view,
    guide,
  });
  return parsed.success ? parsed.data : null;
}

/** 'kept' means it is on the phone and uploads later. */
export function saveGuideOrQueue(
  body: SaveMovementGuideBody
): Promise<'saved' | 'kept'> {
  return sendOrQueue<'saved' | 'kept'>({
    kind: MOVEMENT_GUIDE_SAVE,
    entityId: entityOf(body),
    entryDate: getTodayDate(),
    payload: body,
    send: async () => {
      await saveMovementGuide(body);
      return 'saved';
    },
    queued: () => 'kept',
  });
}

/** The server's list with the guides still waiting to upload applied. */
export async function withWaitingGuides(
  list: MovementGuideListResponse
): Promise<MovementGuideListResponse> {
  let guides = list.guides;
  for (const row of await waitingRows(MOVEMENT_GUIDE_SAVE)) {
    const body = queuedGuideBody(row.payload);
    if (!body) continue;
    const waiting: MovementGuideResponse = {
      ...body,
      id: `${PENDING_PREFIX}${row.entityId}`,
      reps_taught: body.guide.reps,
      updated_at: new Date(row.updatedAt).toISOString(),
    };
    guides = [
      ...guides.filter((guide) => entityOf(guide) !== row.entityId),
      waiting,
    ];
  }
  // Newest first, as the server sends them; screens take the first match.
  return {
    guides: [...guides].sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    ),
  };
}

/** Also drops a waiting save, so a removed guide cannot upload again. */
export async function removeGuide(guide: MovementGuideResponse): Promise<void> {
  const serverConfigId = await getActiveServerConfigId();
  if (serverConfigId) {
    const db = await getOfflineDb();
    await deleteUnconfirmedForEntity(
      db,
      serverConfigId,
      entityOf(guide),
      await signedInUserId(db, serverConfigId)
    );
    notifyOutboxChanged();
  }
  if (!guide.id.startsWith(PENDING_PREFIX)) {
    await deleteMovementGuide(guide.id);
    return;
  }
  // A waiting save may have been replacing a guide the server holds. With no
  // connection that one stays until the next removal.
  const server = await fetchMovementGuides().catch(() => null);
  for (const old of server?.guides ?? []) {
    if (entityOf(old) === entityOf(guide)) await deleteMovementGuide(old.id);
  }
}
