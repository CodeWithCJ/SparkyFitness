/** The person's answer to a dose that was also logged elsewhere (#4263). */
import { getOfflineDb } from './db';
import { notifyOutboxChanged } from './events';
import { deleteUnconfirmedRow, getOutboxRow, updateOutboxRow } from './outbox';
import type { DosePayload } from './wellnessQueue';

export async function resolveDoseConflict(
  rowId: string,
  keep: 'phone' | 'server'
): Promise<void> {
  const db = await getOfflineDb();
  const row = await getOutboxRow(db, rowId);
  if (row == null || row.status !== 'conflict') return;
  if (keep === 'server') {
    await deleteUnconfirmedRow(db, rowId);
  } else {
    await updateOutboxRow(db, rowId, {
      status: 'pending',
      attempts: 0,
      lastError: null,
      payload: { ...(row.payload as DosePayload), force: true },
    });
  }
  notifyOutboxChanged();
}

/** Throws away a health log the server refused. */
export async function discardRefusedLog(rowId: string): Promise<void> {
  await deleteUnconfirmedRow(await getOfflineDb(), rowId);
  notifyOutboxChanged();
}
