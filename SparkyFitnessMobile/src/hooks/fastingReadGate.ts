import { matchQuery, type QueryCacheNotifyEvent } from '@tanstack/react-query';
import type { FeatureChoicesResponse } from '@workspace/shared';

import { featureOnState } from '../utils/featureOnState';
import { queryClient } from './queryClient';
import { fastingCurrentQueryKey, featureChoicesQueryKey } from './queryKeys';

/**
 * Once fasting has been seen off (#3487), no fasting goal alert is scheduled
 * until the current fast has been read again by a read that started after
 * fasting was seen on again: a fast cached, or read by a read started before,
 * may have ended meanwhile (on the web or another phone).
 *
 * - `forOn`: fasting was seen off, in an answer of the feature choices query
 *   (from any read, or a switch saved in the app), or by the background task,
 *   which reads the choices itself and stops the alerts. Only a later answer
 *   of the choices query that says it is on moves on; one that cannot tell
 *   (the choices not known) does not.
 * - `forFastRead`: that answer has come. The reads of the current fast still
 *   on their way are dropped, so their answers never reach the cache, and the
 *   fast is marked for a new read, made at once where it is read, or as soon
 *   as it can be (the connection back). The next read of it that answers ends
 *   the wait.
 *
 * No times are compared. The wait lives here, not in the reconciler, so a new
 * mount of it (Android recreating the activity while the JS runtime lives)
 * does not forget it; a new JS runtime starts with an empty cache, which
 * holds no fast read before.
 */
type FastReadWait = 'none' | 'forOn' | 'forFastRead';

const choicesFilters = { queryKey: featureChoicesQueryKey, exact: true };
const currentFastFilters = { queryKey: fastingCurrentQueryKey, exact: true };

let wait: FastReadWait = 'none';
const listeners = new Set<() => void>();
let stopWatchingCache: (() => void) | null = null;

function setWait(next: FastReadWait): void {
  if (wait === next) return;
  wait = next;
  listeners.forEach((listener) => listener());
}

function waitForFastRead(): void {
  // Drops the reads on their way (and puts back what the cache held when they
  // started); every read that answers from here on started after now.
  void queryClient.cancelQueries(currentFastFilters);
  setWait('forFastRead');
  void queryClient.invalidateQueries(currentFastFilters);
}

function onCacheEvent(event: QueryCacheNotifyEvent): void {
  if (event.type !== 'updated' || event.action.type !== 'success') return;
  if (matchQuery(choicesFilters, event.query)) {
    const state = featureOnState(
      'fasting',
      event.action.data as FeatureChoicesResponse | null | undefined
    );
    if (state === 'off') setWait('forOn');
    else if (state === 'on' && wait === 'forOn') waitForFastRead();
    return;
  }
  if (
    wait === 'forFastRead' &&
    !event.action.manual &&
    matchQuery(currentFastFilters, event.query)
  ) {
    setWait('none');
  }
}

function watchCache(): void {
  if (stopWatchingCache) return;
  stopWatchingCache = queryClient.getQueryCache().subscribe(onCacheEvent);
  // Choices that said fasting is off before this started watching.
  const cached = queryClient.getQueryData<FeatureChoicesResponse | null>(
    featureChoicesQueryKey
  );
  if (featureOnState('fasting', cached) === 'off') setWait('forOn');
}

/** Whether no fasting goal alert may be scheduled yet: fasting has been seen
 * off and the fast has not been read since it was seen on again. */
export function isAwaitingFastRead(): boolean {
  return wait !== 'none';
}

/** For `useSyncExternalStore`; starts watching the query cache. */
export function subscribeFastingReadGate(listener: () => void): () => void {
  watchCache();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The background task read the choices as fasting off and stops the alerts.
 * The app's cache may still say on, so a read of the choices still on its way
 * is dropped (it may have started before fasting was turned off) and they are
 * read again where they are shown.
 */
export function noteFastingSeenOffInBackground(): void {
  watchCache();
  void queryClient.cancelQueries(choicesFilters);
  setWait('forOn');
  void queryClient.invalidateQueries(choicesFilters);
}

/** Test-only helper — no wait, and the cache no longer watched. */
export function __resetFastingReadGateForTests(): void {
  stopWatchingCache?.();
  stopWatchingCache = null;
  wait = 'none';
  listeners.clear();
}
