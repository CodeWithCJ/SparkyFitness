import { useEffect, useRef } from 'react';
import * as ScreenOrientation from 'expo-screen-orientation';

import { addLog } from '../services/LogService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useCanLockScreenOrientation } from '../utils/screenOrientation';

/** Applies the saved screen orientation, at launch and whenever it changes. */
export function useScreenOrientationPreference(): void {
  const preference = useAppPreferencesStore((s) => s.screenOrientation);
  const canLock = useCanLockScreenOrientation();
  const locked = useRef(false);

  useEffect(() => {
    // Auto leaves the app's own orientations alone: unlocking is only needed
    // after a lock, and would otherwise drop upside down where it is allowed.
    if (preference === 'auto' && !locked.current) return;
    if (preference !== 'auto' && !canLock) return;

    locked.current = preference !== 'auto';
    const change =
      preference === 'auto'
        ? ScreenOrientation.unlockAsync()
        : ScreenOrientation.lockAsync(
            preference === 'portrait'
              ? ScreenOrientation.OrientationLock.PORTRAIT_UP
              : ScreenOrientation.OrientationLock.LANDSCAPE
          );
    change.catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      void addLog(
        `[ScreenOrientation] Could not apply "${preference}": ${message}`,
        'WARNING'
      );
    });
  }, [preference, canLock]);
}
