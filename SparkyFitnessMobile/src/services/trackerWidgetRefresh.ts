import { todayInZone } from '@workspace/shared';
import { accountGeneration } from '../offline/accountGeneration';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { featureOnState } from '../utils/featureOnState';
import { fetchFastingPreferences, fetchCurrentFast } from './api/fastingApi';
import { fetchFeatureChoices } from './api/featureChoicesApi';
import { listEntries, listMedications } from './api/medicationsApi';
import { ensureTimezoneBootstrapped } from './api/preferencesApi';
import { buildFastingWidgetSnapshot } from './fastingWidgetSnapshot';
import {
  buildMedicationWidgetSnapshot,
  medicationWidgetDates,
} from './medicationWidgetSnapshot';
import { getActiveServerConfigId } from './storage';
import {
  writeFastingWidgetSnapshot,
  writeMedicationWidgetSnapshot,
} from './trackerWidgetStorage';
import { applyWidgetDoseResults } from './widgetDoseResults';

/** The Fasting Timer switch, under the app's Notifications switch. */
export function isFastingLiveTimerOn(): boolean {
  const state = useAppPreferencesStore.getState();
  return state.notificationsEnabled && state.fastingLiveTimerEnabled;
}

/**
 * Reads the fast and the doses again for their widgets while the app is closed
 * (the background sync). A part that cannot be read leaves its widget as it was,
 * and nothing is written once the account has changed.
 */
export async function refreshTrackerWidgetsFromServer(): Promise<void> {
  const generation = accountGeneration();
  await applyWidgetDoseResults();
  const choices = await fetchFeatureChoices();
  const serverId = await getActiveServerConfigId();

  const fasting = async (): Promise<void> => {
    const featureState = featureOnState('fasting', choices);
    const [currentFast, preferences] =
      featureState === 'on'
        ? await Promise.all([fetchCurrentFast(), fetchFastingPreferences()])
        : [undefined, undefined];
    const snapshot = buildFastingWidgetSnapshot({
      featureState,
      currentFast,
      targetFastingHours: preferences?.target_fasting_hours,
      liveTimer: isFastingLiveTimerOn(),
    });
    if (snapshot && generation === accountGeneration()) {
      await writeFastingWidgetSnapshot(snapshot);
    }
  };

  const medication = async (): Promise<void> => {
    const featureState = featureOnState('medications', choices);
    const timezone = await ensureTimezoneBootstrapped({ throwOnFailure: true });
    if (!timezone) return;
    const today = todayInZone(timezone);
    const dates = medicationWidgetDates(today);
    const [medications, entries] =
      featureState === 'on'
        ? await Promise.all([
            listMedications({ activeOnly: true }),
            listEntries({
              fromDate: dates[0],
              toDate: dates[dates.length - 1],
            }),
          ])
        : [undefined, undefined];
    const snapshot = buildMedicationWidgetSnapshot({
      featureState,
      medications,
      entries,
      today,
      timezone,
      hideNames: useAppPreferencesStore.getState().medicationReminderHideNames,
      serverId,
    });
    if (snapshot && generation === accountGeneration()) {
      await writeMedicationWidgetSnapshot(snapshot);
    }
  };

  const failed = (await Promise.allSettled([fasting(), medication()])).find(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );
  if (failed) throw failed.reason;
}
