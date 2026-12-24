import { ExtensionStorage } from '@bacons/apple-targets';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import BackgroundWaterModule from '../../modules/background-water';
import { CalorieWidgetBridge } from './CalorieWidgetBridge';
import type { FastingWidgetSnapshot } from './fastingWidgetSnapshot';
import type { MedicationWidgetSnapshot } from './medicationWidgetSnapshot';

// Where the fasting and medication widgets' snapshots go: the app group on iOS
// (read with `defaults.string(forKey:)`, hence JSON text) and the widget module
// on Android. The keys match the Swift widgets.

const FASTING_KEY = 'fastingSnapshot';
const MEDICATION_KEY = 'medicationSnapshot';
const DOSE_RESULTS_KEY = 'widgetDoseResults';
// Only the app writes this one and only the widget writes the results, so
// neither can undo the other's write on iOS.
const DOSE_ACKS_KEY = 'widgetDoseAcks';
// The widget's last failure, until the doses are read again.
const MEDICATION_STATUS_KEY = 'medicationWidgetStatus';
const FASTING_WIDGET_KIND = 'fastingWidget';
const MEDICATION_WIDGET_KIND = 'medicationWidget';
const FASTING_CONTROL_KINDS = [
  'com.sparkyapps.sparkyfitness.control.startFast',
  'com.sparkyapps.sparkyfitness.control.endFast',
];

/** A dose the medication widget was asked to log while the app was away. */
export interface WidgetDoseResult {
  id: string;
  medicationId: string;
  scheduleId: string | null;
  entryDate: string;
  userId: string | null;
  serverId: string | null;
  takenAt: string;
  /** False when the widget could not write it and the app has to. */
  logged: boolean;
}

function iosStorage(): ExtensionStorage | null {
  const appGroup = (
    Constants.expoConfig?.extra as { iosAppGroup?: string } | undefined
  )?.iosAppGroup;
  return appGroup ? new ExtensionStorage(appGroup) : null;
}

export async function writeFastingWidgetSnapshot(
  snapshot: FastingWidgetSnapshot
): Promise<void> {
  const json = JSON.stringify(snapshot);
  if (Platform.OS === 'android') {
    await CalorieWidgetBridge.setFastingSnapshot(json);
    return;
  }
  if (Platform.OS !== 'ios') return;
  const storage = iosStorage();
  if (!storage) return;
  storage.set(FASTING_KEY, json);
  ExtensionStorage.reloadWidget(FASTING_WIDGET_KIND);
  BackgroundWaterModule?.reloadControls?.(FASTING_CONTROL_KINDS);
}

/**
 * Puts the live timer switch into what Android has stored, so its notification
 * follows even while the fast cannot be read. iOS ends and starts its Live
 * Activity from the app.
 */
export async function setStoredFastingLiveTimer(
  enabled: boolean
): Promise<void> {
  if (Platform.OS !== 'android') return;
  await CalorieWidgetBridge.setFastingLiveTimer(enabled);
}

export async function writeMedicationWidgetSnapshot(
  snapshot: MedicationWidgetSnapshot
): Promise<void> {
  const json = JSON.stringify(snapshot);
  if (Platform.OS === 'android') {
    await CalorieWidgetBridge.setMedicationSnapshot(json);
    return;
  }
  if (Platform.OS !== 'ios') return;
  const storage = iosStorage();
  if (!storage) return;
  storage.set(MEDICATION_KEY, json);
  storage.remove(MEDICATION_STATUS_KEY);
  ExtensionStorage.reloadWidget(MEDICATION_WIDGET_KIND);
}

/**
 * Erases both snapshots on iOS when the account changes: they carry medicine
 * names. Android's go with `clearAndroidWidgetSnapshots`.
 */
export function clearIosTrackerWidgetSnapshots(): void {
  if (Platform.OS !== 'ios') return;
  const storage = iosStorage();
  if (!storage) return;
  storage.remove(FASTING_KEY);
  storage.remove(MEDICATION_KEY);
  storage.remove(DOSE_RESULTS_KEY);
  storage.remove(DOSE_ACKS_KEY);
  storage.remove(MEDICATION_STATUS_KEY);
  ExtensionStorage.reloadWidget(FASTING_WIDGET_KIND);
  ExtensionStorage.reloadWidget(MEDICATION_WIDGET_KIND);
}

function parseDoseResults(json: string | null): WidgetDoseResult[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as WidgetDoseResult[]) : [];
  } catch {
    return [];
  }
}

function iosDoseAcks(storage: ExtensionStorage): Set<string> {
  try {
    const parsed: unknown = JSON.parse(storage.get(DOSE_ACKS_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? (parsed as string[]) : []);
  } catch {
    return new Set();
  }
}

export async function readWidgetDoseResults(): Promise<WidgetDoseResult[]> {
  if (Platform.OS === 'android') {
    return parseDoseResults(await CalorieWidgetBridge.readDoseResults());
  }
  if (Platform.OS !== 'ios') return [];
  const storage = iosStorage();
  if (!storage) return [];
  const done = iosDoseAcks(storage);
  return parseDoseResults(storage.get(DOSE_RESULTS_KEY)).filter(
    (result) => !done.has(result.id)
  );
}

export async function acknowledgeWidgetDoseResults(
  ids: string[]
): Promise<void> {
  if (ids.length === 0) return;
  if (Platform.OS === 'android') {
    await CalorieWidgetBridge.acknowledgeDoseResults(ids);
    return;
  }
  if (Platform.OS !== 'ios') return;
  const storage = iosStorage();
  if (!storage) return;
  // Acknowledged ids are kept while the widget still lists them; it drops
  // them the next time it adds a result.
  const done = new Set([...iosDoseAcks(storage), ...ids]);
  const listed = parseDoseResults(storage.get(DOSE_RESULTS_KEY))
    .map((result) => result.id)
    .filter((id) => done.has(id));
  storage.set(DOSE_ACKS_KEY, JSON.stringify(listed));
}
