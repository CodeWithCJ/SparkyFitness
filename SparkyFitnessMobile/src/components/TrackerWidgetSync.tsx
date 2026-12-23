import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { useDeviceTimezone, useToday } from '../hooks/useDeviceClock';
import { useCurrentFast, useFastingPreferences } from '../hooks/useFasting';
import { useFeatureOnState } from '../hooks/useFeatureOnState';
import { useMedicationEntries, useMedications } from '../hooks/useMedications';
import { useServerConfigs } from '../hooks/useServerConfigs';
import { useServerConnection } from '../hooks/useServerConnection';
import { useAppLocale } from '../localization';
import { accountGeneration } from '../offline/accountGeneration';
import { subscribeAccountChanged } from '../offline/events';
import { addLog } from '../services/LogService';
import {
  endFastingActivity,
  showFastingActivity,
} from '../services/fastingLiveActivity';
import { buildFastingWidgetSnapshot } from '../services/fastingWidgetSnapshot';
import {
  buildMedicationWidgetSnapshot,
  medicationWidgetDates,
} from '../services/medicationWidgetSnapshot';
import {
  writeFastingWidgetSnapshot,
  writeMedicationWidgetSnapshot,
} from '../services/trackerWidgetStorage';
import { applyWidgetDoseResults } from '../services/widgetDoseResults';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';

const logFailure = (widget: string) => (error: unknown) => {
  addLog(`[TrackerWidgets] ${widget} update failed: ${String(error)}`, 'ERROR');
};

/**
 * Keeps the fasting and medication widgets in step with what the app has read,
 * whichever screen is showing (#2192). Renders nothing; mounted once in
 * `App.tsx`.
 */
const TrackerWidgetSync: React.FC = () => {
  const { state: fastingState } = useFeatureOnState('fasting');
  const { state: medicationState } = useFeatureOnState('medications');
  const { isConnected } = useServerConnection();
  const { activeConfigId } = useServerConfigs();
  const hideNames = useAppPreferencesStore(
    (s) => s.medicationReminderHideNames
  );
  const liveTimer = useAppPreferencesStore(
    (s) => s.notificationsEnabled && s.fastingLiveTimerEnabled
  );
  const { t } = useTranslation();
  // Renders again when the account changes, which clears the query cache.
  const readUnderAccount = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );
  const timezone = useDeviceTimezone();
  const today = useToday();
  // Dose details are translated here, so a new language writes them again.
  const locale = useAppLocale();
  const [resumed, setResumed] = useState(0);

  const fastingEnabled = isConnected && fastingState === 'on';
  const medicationEnabled = isConnected && medicationState === 'on';
  const dates = medicationWidgetDates(today);

  const { data: currentFast, refetch: refetchFast } = useCurrentFast({
    enabled: fastingEnabled,
  });
  const { data: fastingPreferences } = useFastingPreferences({
    enabled: fastingEnabled,
  });
  const { data: medications, refetch: refetchMedications } = useMedications({
    activeOnly: true,
    enabled: medicationEnabled,
  });
  const { data: entries, refetch: refetchEntries } = useMedicationEntries({
    fromDate: dates[0],
    toDate: dates[dates.length - 1],
    enabled: medicationEnabled,
  });

  useEffect(() => {
    if (readUnderAccount !== accountGeneration()) return;
    const snapshot = buildFastingWidgetSnapshot({
      featureState: fastingState,
      currentFast,
      targetFastingHours: fastingPreferences?.target_fasting_hours,
      liveTimer,
    });
    if (!snapshot) return;
    void writeFastingWidgetSnapshot(snapshot).catch(logFailure('Fasting'));
    if (liveTimer && snapshot.state === 'fasting') {
      showFastingActivity({
        startMs: snapshot.startMs,
        title: t('fastingLiveTimer.title', { defaultValue: 'Fasting' }),
        goalLabel: snapshot.targetMs
          ? t('fastingLiveTimer.goalAt', {
              defaultValue: 'Goal at {{time}}',
              time: new Date(snapshot.targetMs).toLocaleTimeString(locale, {
                weekday: 'short',
                hour: 'numeric',
                minute: '2-digit',
              }),
            })
          : '',
      });
    } else {
      endFastingActivity();
    }
  }, [
    fastingState,
    currentFast,
    fastingPreferences,
    liveTimer,
    activeConfigId,
    readUnderAccount,
    locale,
    // The app coming back starts a timer iOS has ended.
    resumed,
    t,
  ]);

  useEffect(() => {
    if (readUnderAccount !== accountGeneration()) return;
    const snapshot = buildMedicationWidgetSnapshot({
      featureState: medicationState,
      medications,
      entries,
      today,
      timezone,
      hideNames,
      serverId: activeConfigId,
    });
    if (snapshot) {
      void writeMedicationWidgetSnapshot(snapshot).catch(
        logFailure('Medication')
      );
    }
  }, [
    medicationState,
    medications,
    entries,
    today,
    timezone,
    hideNames,
    activeConfigId,
    locale,
    readUnderAccount,
  ]);

  // A widget may have logged or ended something while the app was away.
  const refresh = useCallback(() => {
    void applyWidgetDoseResults();
    // `refetch` reads even when a query is disabled, so each is guarded.
    if (fastingEnabled) void refetchFast();
    if (medicationEnabled) {
      void refetchMedications();
      void refetchEntries();
    }
  }, [
    fastingEnabled,
    medicationEnabled,
    refetchFast,
    refetchMedications,
    refetchEntries,
  ]);

  useEffect(() => {
    void applyWidgetDoseResults();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      setResumed((count) => count + 1);
      refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  return null;
};

export default TrackerWidgetSync;
