import WatchConnectivity from '../../modules/watch-connectivity';

/** Returns `value` when it is a finite number, otherwise `null`. */
export function finiteNumberOrNull(
  value: number | null | undefined
): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Returns `value` when it is a finite number, otherwise `undefined`. */
export function finiteNumberOrUndefined(
  value: number | null | undefined
): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

/** Returns `value` when it is a finite number, otherwise `fallback`. */
export function finiteNumberOr(
  value: number | null | undefined,
  fallback: number
): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * True when watch connectivity is supported and a companion watch (Apple Watch
 * or Wear OS) is paired. Used to skip building and sending outbound watch
 * payloads when no watch is paired, while inbound listeners stay attached on
 * `isSupported()` so a newly paired watch's first message is never dropped.
 */
export function isWatchPairedForSend(): boolean {
  return (
    WatchConnectivity?.isSupported?.() === true &&
    WatchConnectivity.isPaired?.() === true
  );
}
