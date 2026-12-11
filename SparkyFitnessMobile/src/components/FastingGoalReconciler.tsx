import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import {
  isAwaitingFastRead,
  subscribeFastingReadGate,
} from '../hooks/fastingReadGate';
import {
  useCurrentFast,
  useFastingGoalReconciler,
  useFastingPreferences,
} from '../hooks/useFasting';
import { useFeatureOnState } from '../hooks/useFeatureOnState';
import { useServerConnection } from '../hooks/useServerConnection';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';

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
  // Once fasting has been seen off, nothing is scheduled until the fast has
  // been read again after it was seen on (see `fastingReadGate`).
  const awaitingRead = useSyncExternalStore(
    subscribeFastingReadGate,
    isAwaitingFastRead
  );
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
