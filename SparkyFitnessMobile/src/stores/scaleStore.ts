import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { PairedScale } from '../services/scale/ScaleDriver';
import { newUuid } from '../utils/ids';

export const SCALE_STORE_KEY = '@SparkyFitness/kitchen-scale';
const STORE_VERSION = 2;
const MAX_SYNCED_OFFLINE_KEYS = 500;

export interface DeviceOfflineHistory {
  /** Deduplication keys (`timestamp:recordId`) for imported or skipped offline weighings. */
  syncedKeys: string[];
  lastSyncEpoch: number;
  /** Persisted replay `client_id` per record key so retries deduplicate server-side. */
  clientIds: Record<string, string>;
}

const EMPTY_DEVICE_HISTORY: DeviceOfflineHistory = {
  syncedKeys: [],
  lastSyncEpoch: 0,
  clientIds: {},
};

function trimClientIds(
  clientIds: Record<string, string>
): Record<string, string> {
  const entries = Object.entries(clientIds);
  if (entries.length <= MAX_SYNCED_OFFLINE_KEYS) return clientIds;
  return Object.fromEntries(
    entries.slice(entries.length - MAX_SYNCED_OFFLINE_KEYS)
  );
}

interface ScaleState {
  paired: PairedScale | null;
  /** Lets someone pause the feature without forgetting the scale. */
  enabled: boolean;
  /** Offline weighing sync state scoped per scale deviceId. */
  offlineHistoryByDevice: Record<string, DeviceOfflineHistory>;
  setPaired: (scale: PairedScale) => void;
  forget: () => void;
  setEnabled: (enabled: boolean) => void;
  markOfflineRecordsSynced: (
    deviceId: string,
    keys: readonly string[],
    latestEpoch?: number
  ) => void;
  clearOfflineSyncHistory: (deviceId: string) => void;
  getOrCreateOfflineClientId: (deviceId: string, recordKey: string) => string;
}

/** Device-local: the pairing is never synced to the server. */
export const useScaleStore = create<ScaleState>()(
  persist(
    (set, get) => ({
      paired: null,
      enabled: true,
      offlineHistoryByDevice: {},
      setPaired: (paired) => set({ paired, enabled: true }),
      forget: () => set({ paired: null }),
      setEnabled: (enabled) => set({ enabled }),
      markOfflineRecordsSynced: (deviceId, keys, latestEpoch) =>
        set((state) => {
          if (!deviceId) return state;
          const current =
            state.offlineHistoryByDevice[deviceId] ?? EMPTY_DEVICE_HISTORY;
          const merged = [...current.syncedKeys];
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
            latestEpoch !== undefined && latestEpoch > current.lastSyncEpoch
              ? latestEpoch
              : current.lastSyncEpoch;
          return {
            offlineHistoryByDevice: {
              ...state.offlineHistoryByDevice,
              [deviceId]: {
                syncedKeys: trimmed,
                lastSyncEpoch: nextEpoch,
                clientIds: current.clientIds,
              },
            },
          };
        }),
      clearOfflineSyncHistory: (deviceId) =>
        set((state) => {
          if (!deviceId) return state;
          const next = { ...state.offlineHistoryByDevice };
          delete next[deviceId];
          return { offlineHistoryByDevice: next };
        }),
      getOrCreateOfflineClientId: (deviceId, recordKey) => {
        const current =
          get().offlineHistoryByDevice[deviceId] ?? EMPTY_DEVICE_HISTORY;
        const existing = current.clientIds[recordKey];
        if (existing) return existing;
        const id = newUuid();
        set((state) => {
          const latest =
            state.offlineHistoryByDevice[deviceId] ?? EMPTY_DEVICE_HISTORY;
          if (latest.clientIds[recordKey]) return state;
          return {
            offlineHistoryByDevice: {
              ...state.offlineHistoryByDevice,
              [deviceId]: {
                ...latest,
                clientIds: trimClientIds({
                  ...latest.clientIds,
                  [recordKey]: id,
                }),
              },
            },
          };
        });
        return (
          get().offlineHistoryByDevice[deviceId]?.clientIds[recordKey] ?? id
        );
      },
    }),
    {
      name: SCALE_STORE_KEY,
      version: STORE_VERSION,
      storage: createJSONStorage(() => AsyncStorage),
      migrate: (persistedState, version) => {
        if (!persistedState || typeof persistedState !== 'object') {
          return persistedState as ScaleState;
        }
        const raw = persistedState as Partial<ScaleState> & {
          syncedOfflineKeys?: string[];
          lastOfflineSyncEpoch?: number;
        };
        if (version < 2) {
          const history: Record<string, DeviceOfflineHistory> = {
            ...(raw.offlineHistoryByDevice ?? {}),
          };
          if (
            raw.paired?.deviceId &&
            Array.isArray(raw.syncedOfflineKeys) &&
            raw.syncedOfflineKeys.length > 0
          ) {
            history[raw.paired.deviceId] = {
              syncedKeys: raw.syncedOfflineKeys.slice(-MAX_SYNCED_OFFLINE_KEYS),
              lastSyncEpoch: raw.lastOfflineSyncEpoch ?? 0,
              clientIds: {},
            };
          }
          return {
            paired: raw.paired ?? null,
            enabled: raw.enabled ?? true,
            offlineHistoryByDevice: history,
          } as ScaleState;
        }
        return raw as ScaleState;
      },
      partialize: (state) => ({
        paired: state.paired,
        enabled: state.enabled,
        offlineHistoryByDevice: state.offlineHistoryByDevice,
      }),
    }
  )
);

export function __resetScaleStoreForTests(): void {
  useScaleStore.setState({
    paired: null,
    enabled: true,
    offlineHistoryByDevice: {},
  });
}
