import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useFeatureOnState } from '../hooks/useFeatureOnState';
import { routinesQueryKey } from '../hooks/queryKeys';
import { fetchRoutinesForDay } from '../services/api/routinesApi';
import { useServerConfigs } from '../hooks/useServerConfigs';
import { useToday } from '../hooks/useDeviceClock';
import { reconcileRoutineReminders } from '../services/routineReminderService';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';

/**
 * Keeps scheduled routine reminders matching the person's routines and
 * Settings → Features. Off cancels and clears them; unknown leaves them as
 * they are. Ticking a routine cancels today's remaining reminders for it.
 */
const RoutineReminderReconciler: React.FC = () => {
  const remindersEnabled = useAppPreferencesStore(
    (s) => s.routineRemindersEnabled
  );
  const notificationsEnabled = useAppPreferencesStore(
    (s) => s.notificationsEnabled
  );
  const { state: featureState, refetch: refetchFeatureState } =
    useFeatureOnState('routines');
  const { activeConfigId, isLoading: isLoadingServer } = useServerConfigs();
  const noActiveServer = !isLoadingServer && activeConfigId === null;
  useSyncExternalStore(subscribeAccountChanged, accountGeneration);
  const today = useToday();
  const [revision, setRevision] = useState(0);

  const wanted = remindersEnabled && notificationsEnabled && !noActiveServer;
  const routinesEnabled =
    wanted && (featureState === 'on' || featureState === 'unknown');
  // Shares the day query with the card and Diary; no focus hook here, since
  // this mounts at the app root and not on a screen.
  const { data: routines, refetch: refetchRoutines } = useQuery({
    queryKey: routinesQueryKey(today),
    queryFn: () => fetchRoutinesForDay(today),
    enabled: routinesEnabled,
  });

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refetchFeatureState();
        // Ticks made elsewhere (web, another phone) while the app was away;
        // the query never goes stale on its own.
        if (routinesEnabled) void refetchRoutines();
        setRevision((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, [refetchFeatureState, refetchRoutines, routinesEnabled]);

  useEffect(() => {
    if (!wanted) {
      void reconcileRoutineReminders({ mode: 'off' });
      return;
    }
    if (featureState === 'off') {
      void reconcileRoutineReminders({ mode: 'off', dismissDelivered: true });
      return;
    }
    // Unknown (loading, offline): leave what is scheduled as it is.
    if (featureState !== 'on') return;
    if (!routines) return;
    void reconcileRoutineReminders({
      mode: 'on',
      routines: routines.routines,
      today,
    });
  }, [
    wanted,
    featureState,
    routines,
    today,
    revision,
    notificationsEnabled,
    remindersEnabled,
    noActiveServer,
  ]);

  return null;
};

export default RoutineReminderReconciler;
