import { useEffect } from 'react';
import { AppState } from 'react-native';
import { registerAllOutboxHandlers } from '../offline/handlers';
import {
  loadOfflineImageIndex,
  refreshOfflineImages,
} from '../offline/offlineImages';
import { refreshOfflinePack } from '../offline/offlinePack';
import { getActiveServerConfigId } from '../services/storage';
import { drainOutbox } from '../offline/syncEngine';
import { remindAboutLongWaitingUploads } from '../offline/waitingReminder';
import { useServerConnection } from './useServerConnection';
import { watchWellnessUploads } from '../offline/wellnessRefresh';
import { queryClient } from './queryClient';

/**
 * Keeps the phone ready for offline use. Mounted once at the app root.
 *
 * Whenever the app opens or returns to the foreground it sends work logged
 * without a connection. While the server is reachable it also refreshes the
 * data a workout needs offline (at most every six hours). The other upload
 * triggers are the reconnect detection in `queryClient.ts`, the background
 * task and the Upload now button; a run in progress absorbs any of them.
 */
export function useOfflineUploads(): void {
  const { isConnected, status, refetch } = useServerConnection();

  // While the server cannot be reached nothing else re-checks the connection,
  // so a workout waiting to upload would sit until the app is reopened. A
  // light check every 30 seconds notices the way back; the reconnect handler
  // in queryClient.ts then starts the upload. Online it does nothing.
  useEffect(() => {
    if (status !== 'unreachable') return;
    const timer = setInterval(() => void refetch(), 30_000);
    return () => clearInterval(timer);
  }, [status, refetch]);

  useEffect(() => watchWellnessUploads(queryClient), []);

  useEffect(() => {
    registerAllOutboxHandlers();
    void remindAboutLongWaitingUploads().catch(() => undefined);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      void (async () => {
        // Re-check reachability before draining on resume so a reverse proxy
        // that started returning 404 while backgrounded cannot turn queued
        // items into failures or silently drop 404-tolerant deletes.
        const result = await refetch();
        if (result.data === true) {
          await refreshOfflinePack();
          await drainOutbox('foreground');
          await refreshOfflineImages();
        }
        await remindAboutLongWaitingUploads().catch(() => undefined);
      })();
    });
    return () => subscription.remove();
  }, [refetch]);

  useEffect(() => {
    // The saved pictures of the active server, so images show offline.
    void getActiveServerConfigId()
      .then((id) => (id ? loadOfflineImageIndex(id) : undefined))
      .catch(() => undefined);
  }, [isConnected]);

  useEffect(() => {
    if (!isConnected) return;
    const refresh = async () => {
      await refreshOfflinePack();
      // Draining once connected avoids racing cold-start uploads ahead of the
      // initial connection check, and lets rows held for an unknown identity go
      // out right after the offline pack records who is signed in.
      await drainOutbox('foreground');
      // Pictures follow the data they belong to (Wi-Fi only by default).
      await refreshOfflineImages();
    };
    void refresh();
  }, [isConnected]);
}
