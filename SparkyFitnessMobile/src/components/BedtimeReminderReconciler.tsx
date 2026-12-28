import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useServerConfigs } from '../hooks/useServerConfigs';
import { syncBedtimeReminders } from '../services/bedtimeReminderService';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';
import i18n from '../localization/i18n';

/**
 * Keeps the scheduled bedtime reminders current: after a settings, language,
 * account or server change, and each time the app comes back (new sleep data,
 * or a new time zone).
 */
const BedtimeReminderReconciler: React.FC = () => {
  const enabled = useAppPreferencesStore((s) => s.bedtimeReminderEnabled);
  const lead = useAppPreferencesStore((s) => s.bedtimeReminderLeadMinutes);
  const source = useAppPreferencesStore((s) => s.bedtimeReminderSource);
  const notificationsEnabled = useAppPreferencesStore(
    (s) => s.notificationsEnabled
  );
  const { activeConfigId } = useServerConfigs();
  const generation = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    void syncBedtimeReminders();
  }, [
    enabled,
    lead,
    source,
    notificationsEnabled,
    activeConfigId,
    generation,
    revision,
  ]);

  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    i18n.on('languageChanged', refresh);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      i18n.off('languageChanged', refresh);
      subscription.remove();
    };
  }, []);

  return null;
};

export default BedtimeReminderReconciler;
