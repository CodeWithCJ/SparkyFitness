import type {
  ManualSyncItemRecord,
  ManualSyncStatus,
} from '../stores/manualSyncStatusStore';

/** What a sync item looks like in the + sheet. */
export interface ManualSyncItemState {
  status: 'idle' | 'running' | ManualSyncStatus;
  /** When it last synced (the phone's run or the server's own), or null. */
  syncedAt: number | null;
}

/**
 * One item's state from the phone's own record and the server's `last_sync_at`
 * of its rows. The time covers syncs from the web and in the background too;
 * the badge shows only while the phone's own run is the latest thing that
 * happened, so a newer sync elsewhere leaves a plain "Synced ..." line.
 */
export function manualSyncItemState(
  record: ManualSyncItemRecord | undefined,
  serverLastSyncAt: readonly (string | null | undefined)[]
): ManualSyncItemState {
  const serverAt = serverLastSyncAt.reduce<number | null>((latest, value) => {
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) && (latest == null || time > latest)
      ? time
      : latest;
  }, null);
  const phoneSuccessAt = record?.lastSuccessAt ?? null;
  const syncedAt =
    phoneSuccessAt == null
      ? serverAt
      : serverAt == null
        ? phoneSuccessAt
        : Math.max(phoneSuccessAt, serverAt);
  if (record?.running) return { status: 'running', syncedAt };
  if (
    record?.lastStatus != null &&
    record.lastAt != null &&
    (serverAt == null || record.lastAt >= serverAt)
  ) {
    return { status: record.lastStatus, syncedAt };
  }
  return { status: 'idle', syncedAt };
}
