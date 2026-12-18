import { Dimensions, Platform } from 'react-native';
import { useState, useEffect } from 'react';

export type ScreenOrientationPreference = 'auto' | 'portrait' | 'landscape';

/** Smallest window side, in dp, from which Android 16 ignores a lock. */
const ANDROID_LARGE_SCREEN_DP = 600;
const ANDROID_IGNORES_LOCK_API = 36;

/**
 * Whether the device honours an orientation lock. iPads that allow
 * multitasking, and large screens on Android 16 and later, ignore it, so the
 * setting is not offered there.
 */
export function canLockScreenOrientation(): boolean {
  if (Platform.OS === 'ios') return !Platform.isPad;
  const { width, height } = Dimensions.get('screen');
  return !(
    Number(Platform.Version) >= ANDROID_IGNORES_LOCK_API &&
    Math.min(width, height) >= ANDROID_LARGE_SCREEN_DP
  );
}

/** Reactive version of {@link canLockScreenOrientation} — re-evaluates when screen dimensions change (foldables, iPads). */
export function useCanLockScreenOrientation(): boolean {
  const [canLock, setCanLock] = useState(() => canLockScreenOrientation());

  useEffect(() => {
    const subscription = Dimensions.addEventListener('change', () => {
      setCanLock(canLockScreenOrientation());
    });
    return () => subscription.remove();
  }, []);

  return canLock;
}
