import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { matchQuery } from '@tanstack/react-query';

import {
  useCurrentFast,
  useFastingGoalReconciler,
  useFastingPreferences,
} from '../hooks/useFasting';
import { useFeatureOnState } from '../hooks/useFeatureOnState';
import { queryClient } from '../hooks/queryClient';
import { fastingCurrentQueryKey } from '../hooks/queryKeys';
import { useServerConnection } from '../hooks/useServerConnection';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';
import type { FeatureOnState } from '../utils/featureOnState';

const currentFastFilters = { queryKey: fastingCurrentQueryKey };

/**
 * True from when fasting is turned off until a read of the active fast that
 * started after it came back on (or became not known) has answered.
 *
 * When it comes back, a read still on its way is dropped, so its answer never
 * reaches the cache: it may have started before fasting was off. The fast is
 * then marked for a new read, made now or as soon as the fast can be read
 * (the connection comes back). Only a read that answers after that counts;
 * when it answered is not compared with any clock.
 */
function useAwaitingFastRead(featureState: FeatureOnState): boolean {
  const [awaiting, setAwaiting] = useState(false);
  // Set while rendering, so the render that sees fasting off already waits.
  if (featureState === 'off' && !awaiting) setAwaiting(true);
  const backFromOff = awaiting && featureState !== 'off';

  useEffect(() => {
    if (!backFromOff) return;
    // Drops the reads on their way (and puts back what the cache held when
    // they started); every read that answers from here on started after now.
    void queryClient.cancelQueries(currentFastFilters);
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === 'updated' &&
        event.action.type === 'success' &&
        !event.action.manual &&
        matchQuery(currentFastFilters, event.query)
      ) {
        setAwaiting(false);
      }
    });
    // Reads it now if it can be read, or marks it for a read once it can.
    void queryClient.invalidateQueries(currentFastFilters);
    return unsubscribe;
  }, [backFromOff]);

  return awaiting;
}

/**
 * Headless owner of fasting goal-notification reconciliation — renders nothing.
 *
 * Mounted once in `App.tsx`, whichever screen is showing, so reconciliation
 * and the app-resume refetch keep running when the visual `FastingCard` is
 * hidden and the alerts stop as soon as fasting is turned off in Settings →
 * Features (#3487). This must live in exactly ONE always-mounted place; every
 * other `useCurrentFast` consumer (the card, the detail screen) is read-only.
 */
const FastingGoalReconciler: React.FC = () => {
  const {
    state: featureState,
    readAt: choicesReadAt,
    refetch: refetchFeatureState,
  } = useFeatureOnState('fasting');
  const { isConnected } = useServerConnection();
  // While fasting is not known to be off the fast is read, so an alert kept
  // while the switch is unknown still follows it (cancelled when the fast
  // ends, moved when its goal changes).
  const queriesEnabled = isConnected && featureState !== 'off';
  // An account change clears the query cache, which does not tell the
  // queries here; the account-changed event renders this again, so they
  // read the new account's fast and switch.
  useSyncExternalStore(subscribeAccountChanged, accountGeneration);

  const { data: currentFast, refetch: refetchCurrentFast } = useCurrentFast({
    enabled: queriesEnabled,
  });
  const { data: preferences } = useFastingPreferences({
    enabled: queriesEnabled,
  });
  const awaitingRead = useAwaitingFastRead(featureState);
  // `refetch` reads even when a query is disabled, so it is skipped here.
  const refetch = useCallback(() => {
    if (!queriesEnabled) return;
    void refetchCurrentFast();
  }, [queriesEnabled, refetchCurrentFast]);

  useFastingGoalReconciler({
    currentFast,
    awaitingRead,
    preEndMinutes: preferences?.pre_end_alert_minutes,
    featureState,
    choicesReadAt,
    refetch,
  });

  // A switch made on another phone applies when the app comes back, whether
  // fasting was on, off or not known yet.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetchFeatureState();
    });
    return () => subscription.remove();
  }, [refetchFeatureState]);

  return null;
};

export default FastingGoalReconciler;
