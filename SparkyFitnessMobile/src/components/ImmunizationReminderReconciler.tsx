import { useCalendars } from 'expo-localization';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useImmunizations } from '../hooks/useImmunizations';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useServerConfigs } from '../hooks/useServerConfigs';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import {
  cancelImmunizationReminders,
  enqueueImmunizationReminderWork as enqueue,
  scheduleImmunizationReminders,
} from '../services/immunizationReminderService';
import { hasNotificationPermission } from '../services/notifications';
import {
  nextCancelRetryDelay,
  planImmunizationReminders,
} from '../utils/immunizationReminders';
import { useDeviceTimezone, useToday } from '../hooks/useDeviceClock';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';
import i18n from '../localization/i18n';

/**
 * Keeps the scheduled vaccine reminders matching the person's records
 * (#2765): one a week before each next-due date and one on the day.
 *
 * They stop while Immunizations is turned off on purpose in Settings →
 * Features, the reminder switch is off, notifications are off, or there is no
 * server; they are left exactly as they are while the records are not known
 * (loading, offline), so nothing that was set disappears on a bad connection.
 */
const ImmunizationReminderReconciler: React.FC = () => {
  const remindersEnabled = useAppPreferencesStore(
    (s) => s.immunizationRemindersEnabled
  );
  const notificationsEnabled = useAppPreferencesStore(
    (s) => s.notificationsEnabled
  );
  const { isExplicitlyOff } = useMobileFeatures();
  const featureOff = isExplicitlyOff('immunizations');
  const { activeConfigId, isLoading: isLoadingServer } = useServerConfigs();
  const noActiveServer = !isLoadingServer && activeConfigId === null;
  const active = !featureOff && remindersEnabled && notificationsEnabled;

  const [languageRevision, setLanguageRevision] = useState(0);
  // Read through a hook, never by calling accountGeneration() in the body:
  // React Compiler memoizes such a call once per mounted component.
  const readUnderAccount = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );

  // Moves on at midnight and on a time zone change, also after a resume.
  // `useCalendars()` re-renders on iOS time changes; the poll behind
  // `useDeviceTimezone` covers Android. A zone change that keeps the day must
  // still reschedule: the 09:00 local instant moves with the zone.
  useCalendars();
  const timezone = useDeviceTimezone();
  const today = useToday();

  // Bumped by a timer when a cancel did not finish, to try again.
  const [retryRevision, setRetryRevision] = useState(0);
  const retryAttempt = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data: records } = useImmunizations({
    enabled: active && !noActiveServer,
  });

  // Real inputs changed: a pending retry is stale and the count starts over.
  useEffect(() => {
    retryAttempt.current = 0;
  }, [
    active,
    noActiveServer,
    records,
    today,
    timezone,
    languageRevision,
    readUnderAccount,
  ]);

  useEffect(() => {
    // Cancels the immunization reminders; when some stay, plans a bounded retry.
    const cancelAll = async (): Promise<boolean> => {
      if (await cancelImmunizationReminders()) {
        retryAttempt.current = 0;
        return true;
      }
      const delay = nextCancelRetryDelay(retryAttempt.current);
      if (delay !== null) {
        retryAttempt.current += 1;
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(
          () => setRetryRevision((revision) => revision + 1),
          delay
        );
      }
      return false;
    };
    void enqueue(async () => {
      if (!active || noActiveServer) {
        await cancelAll();
        return;
      }
      // Records not known yet: keep what is scheduled.
      if (!records) return;
      // Scheduling over reminders that could not be cancelled would
      // duplicate them; the retry runs the whole reconcile again.
      if (!(await cancelAll())) return;
      if (await hasNotificationPermission()) {
        await scheduleImmunizationReminders(
          planImmunizationReminders(records, today)
        );
      }
    });
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [
    active,
    noActiveServer,
    records,
    today,
    timezone,
    languageRevision,
    readUnderAccount,
    retryRevision,
  ]);

  useEffect(() => {
    const onLanguageChanged = () =>
      setLanguageRevision((revision) => revision + 1);
    i18n.on('languageChanged', onLanguageChanged);
    return () => i18n.off('languageChanged', onLanguageChanged);
  }, []);

  return null;
};

export default ImmunizationReminderReconciler;
