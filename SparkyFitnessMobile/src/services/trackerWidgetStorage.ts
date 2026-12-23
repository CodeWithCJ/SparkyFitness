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

export async function readWidgetDoseResults(): Promise<WidgetDoseResult[]> {
  if (Platform.OS === 'android') {
    return parseDoseResults(await CalorieWidgetBridge.readDoseResults());
  }
  if (Platform.OS !== 'ios') return [];
  return parseDoseResults(iosStorage()?.get(DOSE_RESULTS_KEY) ?? null);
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
  const done = new Set(ids);
  const rest = parseDoseResults(storage.get(DOSE_RESULTS_KEY)).filter(
    (result) => !done.has(result.id)
  );
  if (rest.length === 0) storage.remove(DOSE_RESULTS_KEY);
  else storage.set(DOSE_RESULTS_KEY, JSON.stringify(rest));
}
