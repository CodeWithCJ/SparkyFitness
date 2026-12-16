import { useCallback } from 'react';
import { manualSyncTargets } from '@workspace/shared';
import { syncTypeOfKey, type AddMenuItemKey } from '../constants/addMenuItems';
import { useManualSyncStatusStore } from '../stores/manualSyncStatusStore';
import { manualSyncItemState } from '../utils/manualSyncState';
import { SYNC_ALL_KEY, useManualSync } from './useManualSync';
import { useManualSyncProviders } from './useManualSyncProviders';
import { useServerConfigs } from './useServerConfigs';

/**
 * The sync items of the + sheet: each item's state (running, last result, when
 * it last synced) and what a tap does. The time counts the phone's own syncs
 * and the server's `last_sync_at`, so a sync from the web or in the background
 * shows too.
 */
export function useManualSyncItems() {
  const { activeConfig } = useServerConfigs();
  const serverId = activeConfig?.id;
  const { rows, refetch } = useManualSyncProviders();
  const records = useManualSyncStatusStore((s) =>
    serverId ? s.byServer[serverId] : undefined
  );
  const { sync } = useManualSync();

  const stateOf = useCallback(
    (key: AddMenuItemKey) => {
      const type = syncTypeOfKey(key);
      const connected = manualSyncTargets(rows, type ?? undefined);
      return manualSyncItemState(
        records?.[type ?? SYNC_ALL_KEY],
        connected.map((row) => row.last_sync_at)
      );
    },
    [records, rows]
  );

  const syncItem = useCallback(
    (key: AddMenuItemKey) => {
      const type = syncTypeOfKey(key);
      void sync(type ?? SYNC_ALL_KEY);
    },
    [sync]
  );

  const refreshProviders = useCallback(() => {
    void refetch();
  }, [refetch]);

  return { stateOf, syncItem, refreshProviders };
}
