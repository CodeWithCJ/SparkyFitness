import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** What the last sync the phone ran of one item came to. */
export type ManualSyncStatus = 'ok' | 'partial' | 'failed';

export interface ManualSyncItemRecord {
  /** Not persisted: a sync cannot outlive the app that was running it. */
  running?: boolean;
  /** Identifies the in-flight run owning `running` so stale completions never clear a newer run. */
  runningRunId?: string;
  /** When the phone last finished a sync of this item, whatever the result. */
  lastAt?: number;
  lastStatus?: ManualSyncStatus;
  /** When the phone last finished one that did not fail. */
  lastSuccessAt?: number;
}

/** Item key (`syncAll` or a provider type) to its record. */
type ServerRecords = Record<string, ManualSyncItemRecord>;

interface ManualSyncStatusState {
  /** Keyed by server config id: another server's records are never shown. */
  byServer: Record<string, ServerRecords>;
  /** Incremented on global identity changes to fence in-flight runs. */
  epoch: number;
  /** Incremented per server config when that config is deleted. */
  serverEpoch: Record<string, number>;
  begin: (
    serverConfigId: string,
    itemKeys: readonly string[],
    runId?: string
  ) => void;
  /** Ends a run. A null status (the sync was busy) records nothing new. */
  finish: (
    serverConfigId: string,
    itemKey: string,
    status: ManualSyncStatus | null,
    at: number,
    runId?: string
  ) => void;
  clearServer: (serverConfigId: string) => void;
  clearAll: () => void;
}

const STORE_KEY = '@SparkyFitness/manual-sync-status';

export const useManualSyncStatusStore = create<ManualSyncStatusState>()(
  persist(
    (set) => ({
      byServer: {},
      epoch: 0,
      serverEpoch: {},
      begin: (serverConfigId, itemKeys, runId) =>
        set((state) => {
          const records = { ...(state.byServer[serverConfigId] ?? {}) };
          for (const key of itemKeys) {
            records[key] = {
              ...records[key],
              running: true,
              ...(runId !== undefined ? { runningRunId: runId } : {}),
            };
          }
          return { byServer: { ...state.byServer, [serverConfigId]: records } };
        }),
      finish: (serverConfigId, itemKey, status, at, runId) =>
        set((state) => {
          const records = { ...(state.byServer[serverConfigId] ?? {}) };
          const current = records[itemKey];
          if (
            runId !== undefined &&
            current?.running &&
            current.runningRunId !== undefined &&
            current.runningRunId !== runId
          ) {
            return state;
          }
          const {
            running: _running,
            runningRunId: _runningRunId,
            ...rest
          } = current ?? {};
          records[itemKey] =
            status == null
              ? rest
              : {
                  ...rest,
                  lastAt: at,
                  lastStatus: status,
                  ...(status === 'failed' ? {} : { lastSuccessAt: at }),
                };
          return { byServer: { ...state.byServer, [serverConfigId]: records } };
        }),
      clearServer: (serverConfigId) =>
        set((state) => {
          const { [serverConfigId]: _removed, ...rest } = state.byServer;
          return {
            byServer: rest,
            serverEpoch: {
              ...state.serverEpoch,
              [serverConfigId]: (state.serverEpoch[serverConfigId] ?? 0) + 1,
            },
          };
        }),
      clearAll: () =>
        set((state) => ({ byServer: {}, epoch: state.epoch + 1 })),
    }),
    {
      name: STORE_KEY,
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      // `running` is a memory of this run only.
      partialize: (state) => ({
        byServer: Object.fromEntries(
          Object.entries(state.byServer).map(([serverId, records]) => [
            serverId,
            Object.fromEntries(
              Object.entries(records).map(([key, record]) => {
                const {
                  running: _running,
                  runningRunId: _runningRunId,
                  ...saved
                } = record;
                return [key, saved];
              })
            ),
          ])
        ),
      }),
    }
  )
);

export function __resetManualSyncStatusStoreForTests(): void {
  useManualSyncStatusStore.setState({
    byServer: {},
    epoch: 0,
    serverEpoch: {},
  });
}
