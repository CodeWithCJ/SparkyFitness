import {
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import { NavigationContext } from '@react-navigation/native';

import {
  checkOnDeviceLabelScanStatus,
  downloadOnDeviceLabelScanModel,
  getOnDeviceLabelScanSnapshot,
  subscribeOnDeviceLabelScanStatus,
} from '../services/onDeviceLabelScan';

/**
 * Reactive availability and model-download state for on-device label scanning.
 * Backed by `useSyncExternalStore` so React Compiler tracks updates cleanly,
 * and reads `NavigationContext` directly so isolated screen tests without a
 * navigator keep working.
 */
export function useOnDeviceLabelScanStatus(enabled = true) {
  const snapshot = useSyncExternalStore(
    subscribeOnDeviceLabelScanStatus,
    getOnDeviceLabelScanSnapshot
  );
  const navigation = useContext(NavigationContext);

  const refresh = useCallback(() => checkOnDeviceLabelScanStatus(), []);
  const downloadModel = useCallback(() => downloadOnDeviceLabelScanModel(), []);

  useEffect(() => {
    if (!enabled) return;
    void checkOnDeviceLabelScanStatus();
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !navigation) return;
    return navigation.addListener('focus', () => {
      void checkOnDeviceLabelScanStatus();
    });
  }, [enabled, navigation]);

  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void checkOnDeviceLabelScanStatus();
      }
    });
    return () => subscription.remove();
  }, [enabled]);

  return {
    status: snapshot.status,
    isAvailable: snapshot.isAvailable,
    isChecking: snapshot.isChecking,
    downloadProgress: snapshot.downloadProgress,
    downloadModel,
    refresh,
  };
}
