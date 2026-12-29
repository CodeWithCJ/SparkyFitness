import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { PairedScale } from '../services/scale/ScaleDriver';

export const SCALE_STORE_KEY = '@SparkyFitness/kitchen-scale';
const STORE_VERSION = 1;
const MAX_SYNCED_OFFLINE_KEYS = 500;

interface ScaleState {
  paired: PairedScale | null;
  /** Lets someone pause the feature without forgetting the scale. */
  enabled: boolean;
  /** Deduplication keys (`timestamp:recordId`) for imported or skipped offline weighings. */
  syncedOfflineKeys: string[];
  lastOfflineSyncEpoch: number;
  setPaired: (scale: PairedScale) => void;
  forget: () => void;
  setEnabled: (enabled: boolean) => void;
  markOfflineRecordsSynced: (
    keys: readonly string[],
    latestEpoch?: number
  ) => void;
  clearOfflineSyncHistory: () => void;
}

/** Device-local: the pairing is never synced to the server. */
export const useScaleStore = create<ScaleState>()(
  persist(
    (set) => ({
      paired: null,
      enabled: true,
      syncedOfflineKeys: [],
      lastOfflineSyncEpoch: 0,
      setPaired: (paired) => set({ paired, enabled: true }),
      forget: () => set({ paired: null }),
      setEnabled: (enabled) => set({ enabled }),
      markOfflineRecordsSynced: (keys, latestEpoch) =>
        set((state) => {
          const merged = [...state.syncedOfflineKeys];
          const seen = new Set(merged);
          for (const key of keys) {
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(key);
            }
          }
          const trimmed =
            merged.length > MAX_SYNCED_OFFLINE_KEYS
              ? merged.slice(merged.length - MAX_SYNCED_OFFLINE_KEYS)
              : merged;
          const nextEpoch =
            latestEpoch !== undefined &&
            latestEpoch > state.lastOfflineSyncEpoch
              ? latestEpoch
              : state.lastOfflineSyncEpoch;
          return {
            syncedOfflineKeys: trimmed,
            lastOfflineSyncEpoch: nextEpoch,
          };
        }),
      clearOfflineSyncHistory: () =>
        set({ syncedOfflineKeys: [], lastOfflineSyncEpoch: 0 }),
    }),
    {
      name: SCALE_STORE_KEY,
      version: STORE_VERSION,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        paired: state.paired,
        enabled: state.enabled,
        syncedOfflineKeys: state.syncedOfflineKeys,
        lastOfflineSyncEpoch: state.lastOfflineSyncEpoch,
      }),
    }
  )
);

export function __resetScaleStoreForTests(): void {
  useScaleStore.setState({
    paired: null,
    enabled: true,
    syncedOfflineKeys: [],
    lastOfflineSyncEpoch: 0,
  });
}
