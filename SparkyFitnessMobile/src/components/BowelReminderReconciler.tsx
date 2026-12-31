import { useEffect, useSyncExternalStore } from 'react';

import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useFeatureOnState } from '../hooks/useFeatureOnState';
import { useServerConfigs } from '../hooks/useServerConfigs';
import { useBowelDay } from '../hooks/useBowelTracking';
import { useToday } from '../hooks/useDeviceClock';
import {
  bowelReminderDate,
  scheduleBowelReminder,
} from '../services/bowelReminderService';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';

/**
 * Keeps the one check-in reminder (#4798) a set number of days after the last
 * logged day. A movement or a "no movement" mark pushes it back. It stops
 * while bowel tracking is off in Settings → Features; while that or the day
 * cannot be read, what is scheduled stays.
 */
const BowelReminderReconciler: React.FC = () => {
  const enabled = useAppPreferencesStore((s) => s.bowelReminderEnabled);
  const days = useAppPreferencesStore((s) => s.bowelReminderDays);
  const notificationsEnabled = useAppPreferencesStore(
    (s) => s.notificationsEnabled
  );
  const { state: featureState } = useFeatureOnState('bowelTracking');
  const { activeConfigId, isLoading: isLoadingServer } = useServerConfigs();
  const noActiveServer = !isLoadingServer && activeConfigId === null;
  const wanted = enabled && notificationsEnabled && !noActiveServer;
  // Renders again on an account change, so the new account's switch and day
  // are read.
  useSyncExternalStore(subscribeAccountChanged, accountGeneration);
  // The last account's reminder goes at once, even if the new one cannot be read.
  useEffect(
    () => subscribeAccountChanged(() => void scheduleBowelReminder(null)),
    []
  );
  const today = useToday();
  const { data: day } = useBowelDay(today, wanted && featureState === 'on');

  const off = !wanted || featureState === 'off';
  const known = day !== undefined;
  const lastMovement = day?.last?.entry_date ?? '';
  const lastMarked = day?.week.filter((d) => d.no_movement).pop()?.date ?? '';
  const lastLogged =
    lastMovement > lastMarked ? lastMovement : lastMarked || null;

  useEffect(() => {
    if (off) {
      void scheduleBowelReminder(null);
      return;
    }
    if (featureState !== 'on' || !known) return;
    void scheduleBowelReminder(bowelReminderDate(lastLogged, days));
  }, [off, featureState, known, lastLogged, days]);

  return null;
};

export default BowelReminderReconciler;
