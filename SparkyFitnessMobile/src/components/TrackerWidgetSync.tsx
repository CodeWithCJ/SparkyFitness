import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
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
  emptyMedicationWidgetSnapshot,
  medicationWidgetDates,
} from '../services/medicationWidgetSnapshot';
import {
  setStoredFastingLiveTimer,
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
  // When the app last came back; what was read before may be out of date.
  const [resumedAt, setResumedAt] = useState(0);

  const fastingEnabled = isConnected && fastingState === 'on';
  // Medications are read from the phone too, so a dose logged with no
  // connection reaches the widget.
  const medicationEnabled = !!activeConfigId && medicationState === 'on';
  const dates = medicationWidgetDates(today);

  const {
    data: currentFast,
    dataUpdatedAt: fastReadAt,
    refetch: refetchFast,
  } = useCurrentFast({ enabled: fastingEnabled });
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

  // The switch applies to the fast already stored, before any new read.
  useEffect(() => {
    void setStoredFastingLiveTimer(liveTimer).catch(logFailure('Fasting'));
  }, [liveTimer]);

  useEffect(() => {
    // Switching the timer off ends it even before the fast has been read.
    if (!liveTimer) endFastingActivity();
    if (readUnderAccount !== accountGeneration()) return;
    // A fast a widget ended while the app was away is still in the cache.
    if (fastingState === 'on' && fastReadAt < resumedAt) return;
    const snapshot = buildFastingWidgetSnapshot({
      featureState: fastingState,
      currentFast,
      targetFastingHours: fastingPreferences?.target_fasting_hours,
      liveTimer,
    });
    if (!snapshot) return;
    void writeFastingWidgetSnapshot(snapshot).catch(logFailure('Fasting'));
    // A fast worked out from meals was never started, so it gets no timer.
    if (liveTimer && snapshot.state === 'fasting' && snapshot.canEnd) {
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
    // A read after the app comes back starts a timer iOS has ended.
    fastReadAt,
    resumedAt,
    t,
  ]);

  // Hiding names must not wait for a read that may fail: the stored doses are
  // dropped until one succeeds.
  const namesWereHidden = useRef(hideNames);
  useEffect(() => {
    const turnedOn = hideNames && !namesWereHidden.current;
    namesWereHidden.current = hideNames;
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
    const next =
      snapshot ??
      (turnedOn ? emptyMedicationWidgetSnapshot(activeConfigId) : null);
    if (next) {
      void writeMedicationWidgetSnapshot(next).catch(logFailure('Medication'));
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
      setResumedAt(Date.now());
      refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  return null;
};

export default TrackerWidgetSync;
