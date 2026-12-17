import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import WatchConnectivity from '../../modules/watch-connectivity';

export interface WatchLinkStatus {
  /** iOS with the native module present. */
  isSupported: boolean;
  /** A Watch is paired to this iPhone. */
  isPaired: boolean;
  /** The watch app is in the foreground and can be messaged right now. Check-ins
   *  do NOT require this — they are queued and delivered later. */
  isReachable: boolean;
}

const platformHasWatchSupport =
  (Platform.OS === 'ios' || Platform.OS === 'android') &&
  WatchConnectivity != null;

/**
 * Subscribes to the one native event that can change either flag.
 *
 * Module-scope rather than a hook body so its identity is stable — a new
 * function every render would make `useSyncExternalStore` tear the
 * subscription down and set it up again on each pass.
 */
function subscribe(onStoreChange: () => void): () => void {
  if (
    !WatchConnectivity ||
    typeof WatchConnectivity.addListener !== 'function'
  ) {
    return () => {};
  }
  const subscription = WatchConnectivity.addListener(
    'onReachabilityChange',
    onStoreChange
  );
  return () => subscription.remove();
}

// Both getters return a primitive, which is what makes them safe as snapshots:
// `useSyncExternalStore` compares by identity and would loop forever on a
// freshly-allocated object.
const getIsReachable = () =>
  typeof WatchConnectivity?.isReachable === 'function'
    ? WatchConnectivity.isReachable() === true
    : false;
const getIsPaired = () =>
  typeof WatchConnectivity?.isPaired === 'function'
    ? WatchConnectivity.isPaired() === true
    : false;
const getFalse = () => false;
const subscribeNoop = () => () => {};

/**
 * Read-only view of the Apple Watch link, for diagnostics and status UI.
 *
 * Writing check-ins is handled by `useWatchCheckInBridge`; this hook only
 * reports whether a watch is paired and currently reachable.
 *
 * Uses `useSyncExternalStore` rather than the obvious effect-plus-setState:
 * WCSession is exactly the "external system" that hook exists for, and reading
 * the initial value in an effect body meant a render with a wrong `false`
 * followed by an immediate second render — the cascade `react-hooks/
 * set-state-in-effect` warns about.
 */
export function useWatchConnectivity(enabled: boolean = true): WatchLinkStatus {
  const isReachable = useSyncExternalStore(
    enabled ? subscribe : subscribeNoop,
    enabled ? getIsReachable : getFalse,
    getFalse
  );
  const isPaired = useSyncExternalStore(
    enabled ? subscribe : subscribeNoop,
    enabled ? getIsPaired : getFalse,
    getFalse
  );
  // Ask the native module too: on Android it is false without Google Play
  // services even though the module loads and can restore a cached pairing.
  const isSupported =
    enabled &&
    platformHasWatchSupport &&
    WatchConnectivity?.isSupported?.() === true;

  return { isSupported, isPaired, isReachable };
}
