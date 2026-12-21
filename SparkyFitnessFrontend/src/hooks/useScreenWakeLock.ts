import { useEffect } from 'react';

/**
 * Keeps the screen on while `active`, where the browser offers the Screen
 * Wake Lock API, and takes the lock again when the tab comes back into view
 * (browsers release it when a tab is hidden). Does nothing elsewhere.
 */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined') return;
    if (!('wakeLock' in navigator)) return;
    const wakeLock = navigator.wakeLock;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;
    const take = () => {
      wakeLock
        .request('screen')
        .then((lock) => {
          if (cancelled) {
            void lock.release();
            return;
          }
          // A second request can finish after the first: keep only one.
          void sentinel?.release();
          sentinel = lock;
        })
        .catch(() => {
          // Refused (battery saver, permissions policy): the screen may dim.
        });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') take();
    };
    take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release();
    };
  }, [active]);
}
