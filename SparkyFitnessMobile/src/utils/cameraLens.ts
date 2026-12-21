import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LensInfo } from 'expo-camera';
import { addLog } from '../services/LogService';

const CAMERA_LENS_KEY = '@FoodScan:cameraLens';

const LENS_LABELS: Record<string, string> = {
  AVCaptureDeviceTypeBuiltInWideAngleCamera: 'Wide',
  AVCaptureDeviceTypeBuiltInUltraWideCamera: 'Ultra Wide',
  AVCaptureDeviceTypeBuiltInTelephotoCamera: 'Telephoto',
  AVCaptureDeviceTypeBuiltInDualCamera: 'Dual',
  AVCaptureDeviceTypeBuiltInDualWideCamera: 'Dual Wide',
  AVCaptureDeviceTypeBuiltInTripleCamera: 'Triple',
  AVCaptureDeviceTypeBuiltInTrueDepthCamera: 'TrueDepth',
  AVCaptureDeviceTypeBuiltInLiDARDepthCamera: 'LiDAR',
};

// Wide first, then the other single lenses, then the virtual multi-lens cameras.
const LENS_ORDER = [
  'AVCaptureDeviceTypeBuiltInWideAngleCamera',
  'AVCaptureDeviceTypeBuiltInUltraWideCamera',
  'AVCaptureDeviceTypeBuiltInTelephotoCamera',
  'AVCaptureDeviceTypeBuiltInDualWideCamera',
  'AVCaptureDeviceTypeBuiltInDualCamera',
  'AVCaptureDeviceTypeBuiltInTripleCamera',
];

/**
 * Short, readable name for an iOS `AVCaptureDeviceType*` lens identifier.
 * Unknown identifiers fall back to the localized name from expo-camera, or
 * to the identifier with its `AVCaptureDeviceTypeBuiltIn` prefix and
 * `Camera` suffix removed and split into words.
 */
export function formatLensLabel(
  deviceType: string,
  localizedName?: string
): string {
  const known = LENS_LABELS[deviceType];
  if (known) return known;
  const fallback = localizedName?.trim();
  if (fallback) return fallback;
  const words = deviceType
    .replace(/^AVCaptureDeviceTypeBuiltIn/, '')
    .replace(/Camera$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  return words || deviceType;
}

/** Keeps well-formed lenses once each, in a stable, user-friendly order. */
export function normalizeLenses(
  lenses: readonly LensInfo[] | null | undefined
): LensInfo[] {
  const seen = new Set<string>();
  const result: LensInfo[] = [];
  for (const lens of lenses ?? []) {
    if (!lens || typeof lens.deviceType !== 'string' || !lens.deviceType) {
      continue;
    }
    if (seen.has(lens.deviceType)) continue;
    seen.add(lens.deviceType);
    result.push(lens);
  }
  const rank = (deviceType: string) => {
    const index = LENS_ORDER.indexOf(deviceType);
    return index === -1 ? LENS_ORDER.length : index;
  };
  return result.sort(
    (a, b) =>
      rank(a.deviceType) - rank(b.deviceType) ||
      a.deviceType.localeCompare(b.deviceType)
  );
}

/**
 * The saved lens to apply, or undefined (Auto) when nothing is saved or the
 * saved lens is not among the lenses this device reports.
 */
export function resolveSavedLens(
  saved: string | null | undefined,
  lenses: readonly LensInfo[]
): string | undefined {
  if (!saved) return undefined;
  return lenses.some((lens) => lens.deviceType === saved) ? saved : undefined;
}

/**
 * Next choice when the picker is tapped: Auto, then each lens in order,
 * then back to Auto (undefined).
 */
export function nextLens(
  current: string | undefined,
  lenses: readonly LensInfo[]
): string | undefined {
  if (lenses.length === 0) return undefined;
  if (!current) return lenses[0].deviceType;
  const index = lenses.findIndex((lens) => lens.deviceType === current);
  if (index === -1 || index === lenses.length - 1) return undefined;
  return lenses[index + 1].deviceType;
}

export async function loadSavedCameraLens(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(CAMERA_LENS_KEY);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[Food Scan] Failed to read saved camera lens: ${message}`,
      'WARNING'
    );
    return null;
  }
}

/** Saves the chosen lens, or clears it for Auto. */
export async function saveCameraLens(lens: string | undefined): Promise<void> {
  try {
    if (lens) {
      await AsyncStorage.setItem(CAMERA_LENS_KEY, lens);
    } else {
      await AsyncStorage.removeItem(CAMERA_LENS_KEY);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(`[Food Scan] Failed to save camera lens: ${message}`, 'WARNING');
  }
}
