/**
 * Logs that are added, changed and removed one by one (mood check-ins,
 * as-needed doses, injections, symptoms), with or without a connection.
 */
import { newUuid } from '../utils/ids';
import { accountGeneration } from './accountGeneration';
import {
  isPendingEntryId,
  pendingEntryClientId,
  pendingEntryId,
} from './foodEntryHandOver';
import type { OutboxRow } from './types';
import {
  dropUnsent,
  queueWellness,
  sendOrQueue,
  waitingRow,
  type EntryPayload,
} from './wellnessQueue';

/**
 * The list with the waiting adds, changes and removals applied. `build` makes
 * the row to show for something only the phone has.
 */
export function overlayEntries<T extends { id: string }, C, P>(
  entries: readonly T[],
  rows: readonly OutboxRow[],
  build: (
    create: C,
    pendingId: string,
    display: Record<string, unknown> | undefined,
    row: OutboxRow
  ) => T | null
): T[] {
  let list = [...entries];
  for (const row of rows) {
    const payload = row.payload as EntryPayload<C, P>;
    // A create whose reply was lost can already be in the server's list.
    const stored = list.find(
      (entry) =>
        (entry as T & { client_id?: string | null }).client_id === row.entityId
    );
    const id =
      stored?.id ??
      (payload.create ? pendingEntryId(row.entityId) : row.entityId);
    if (payload.deleted) {
      list = list.filter((entry) => entry.id !== id);
      continue;
    }
    const changes = {
      ...(payload.patch as object | undefined),
      ...(payload.end as object | undefined),
      waiting_upload: true,
    };
    const current = list.find((entry) => entry.id === id);
    if (current) {
      list = list.map((entry) =>
        entry.id === id ? { ...entry, ...changes } : entry
      );
    } else if (payload.create) {
      const built = build(payload.create, id, payload.display, row);
      if (built) list.push({ ...built, ...changes });
    }
  }
  return list;
}

export async function createOrQueue<T>(options: {
  kind: string;
  entryDate: string;
  body: object;
  display?: Record<string, unknown>;
  /** Sends the create under this replay key. */
  send: (clientId: string) => Promise<T>;
  /** What the caller gets for a log kept on the phone. */
  queued: (pendingId: string) => T;
  /** The server was just found unreachable: keep it without trying again. */
  queueOnly?: boolean;
  /** `accountGeneration()` from before the save's first request. */
  startedUnder?: number;
}): Promise<T> {
  const { startedUnder } = options;
  const accountChanged = () =>
    startedUnder !== undefined && accountGeneration() !== startedUnder;
  const clientId = newUuid();
  const payload = { create: options.body, display: options.display };
  if (
    options.queueOnly &&
    (await queueWellness(
      options.kind,
      clientId,
      options.entryDate,
      payload,
      startedUnder
    ))
  ) {
    return options.queued(pendingEntryId(clientId));
  }
  // Neither kept nor sent for whoever signed in meanwhile.
  if (accountChanged()) {
    throw new Error('The account changed. Nothing was saved.');
  }
  return sendOrQueue({
    kind: options.kind,
    entityId: clientId,
    entryDate: options.entryDate,
    payload,
    send: () => options.send(clientId),
    queued: () => options.queued(pendingEntryId(clientId)),
  });
}

async function queueForPending(
  kind: string,
  id: string,
  entryDate: string,
  payload: object
): Promise<void> {
  const entityId = pendingEntryClientId(id);
  // With nothing waiting it has uploaded, and this id is no longer its name.
  // Checked inside the write, so an upload finishing now cannot slip between.
  if (
    !(await queueWellness(kind, entityId, entryDate, payload, undefined, true))
  ) {
    throw new Error('This log has changed. Open it again and retry.');
  }
}

export async function changeOrQueue<T>(options: {
  kind: string;
  id: string;
  entryDate: string;
  /** `{ patch }` or `{ end }`. */
  change: object;
  send: () => Promise<T>;
  queued: () => T;
}): Promise<T> {
  const { kind, id, entryDate, change, send, queued } = options;
  if (isPendingEntryId(id)) {
    await queueForPending(kind, id, entryDate, change);
    return queued();
  }
  return sendOrQueue({
    kind,
    entityId: id,
    entryDate,
    payload: change,
    send,
    queued,
  });
}

export async function removeOrQueue(options: {
  kind: string;
  id: string;
  entryDate: string;
  send: () => Promise<unknown>;
}): Promise<void> {
  const { kind, id, entryDate, send } = options;
  if (isPendingEntryId(id)) {
    const row = await waitingRow(kind, pendingEntryClientId(id));
    if (row && (await dropUnsent(row))) return;
    // With no row it has uploaded: this throws, so the list is read again.
    await queueForPending(kind, id, entryDate, { deleted: true });
    return;
  }
  await sendOrQueue<unknown>({
    kind,
    entityId: id,
    entryDate,
    payload: { deleted: true },
    send,
    queued: () => undefined,
  });
}
