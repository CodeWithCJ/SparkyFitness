import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LensInfo } from 'expo-camera';
import {
  formatLensLabel,
  loadSavedCameraLens,
  nextLens,
  normalizeLenses,
  resolveSavedLens,
  saveCameraLens,
} from '../../src/utils/cameraLens';

const lens = (deviceType: string, localizedName = ''): LensInfo => ({
  deviceType,
  localizedName,
});

const WIDE = 'AVCaptureDeviceTypeBuiltInWideAngleCamera';
const ULTRA_WIDE = 'AVCaptureDeviceTypeBuiltInUltraWideCamera';
const TELEPHOTO = 'AVCaptureDeviceTypeBuiltInTelephotoCamera';
const TRIPLE = 'AVCaptureDeviceTypeBuiltInTripleCamera';

// expo-camera reports lenses sorted by deviceType.
const triplePhone = [
  lens(TELEPHOTO, 'Back Telephoto Camera'),
  lens(TRIPLE, 'Back Triple Camera'),
  lens(ULTRA_WIDE, 'Back Ultra Wide Camera'),
  lens(WIDE, 'Back Camera'),
];

describe('formatLensLabel', () => {
  it.each([
    [WIDE, 'Wide'],
    [ULTRA_WIDE, 'Ultra Wide'],
    [TELEPHOTO, 'Telephoto'],
    ['AVCaptureDeviceTypeBuiltInDualCamera', 'Dual'],
    ['AVCaptureDeviceTypeBuiltInDualWideCamera', 'Dual Wide'],
    [TRIPLE, 'Triple'],
    ['AVCaptureDeviceTypeBuiltInLiDARDepthCamera', 'LiDAR'],
  ])('maps %s to %s', (deviceType, label) => {
    expect(formatLensLabel(deviceType)).toBe(label);
  });

  it('uses the localized name for an unknown lens', () => {
    expect(
      formatLensLabel(
        'AVCaptureDeviceTypeBuiltInFutureCamera',
        'Back Future Camera'
      )
    ).toBe('Back Future Camera');
  });

  it('formats an unknown identifier when there is no localized name', () => {
    expect(formatLensLabel('AVCaptureDeviceTypeBuiltInFutureDepthCamera')).toBe(
      'Future Depth'
    );
    expect(formatLensLabel('SomethingElse')).toBe('Something Else');
  });
});

describe('normalizeLenses', () => {
  it('orders lenses wide first and drops duplicates and malformed entries', () => {
    const lenses = normalizeLenses([
      ...triplePhone,
      lens(WIDE),
      { deviceType: '', localizedName: 'Empty' },
      null as unknown as LensInfo,
    ]);
    expect(lenses.map((l) => l.deviceType)).toEqual([
      WIDE,
      ULTRA_WIDE,
      TELEPHOTO,
      TRIPLE,
    ]);
  });

  it('returns an empty list when nothing is reported', () => {
    expect(normalizeLenses(undefined)).toEqual([]);
    expect(normalizeLenses([])).toEqual([]);
  });
});

describe('resolveSavedLens', () => {
  const lenses = normalizeLenses(triplePhone);

  it('applies a saved lens that the device reports', () => {
    expect(resolveSavedLens(ULTRA_WIDE, lenses)).toBe(ULTRA_WIDE);
  });

  it('ignores a saved lens that is no longer available', () => {
    expect(resolveSavedLens(TELEPHOTO, [lens(WIDE)])).toBeUndefined();
  });

  it('uses Auto when nothing is saved', () => {
    expect(resolveSavedLens(null, lenses)).toBeUndefined();
    expect(resolveSavedLens(undefined, lenses)).toBeUndefined();
  });
});

describe('nextLens', () => {
  const lenses = normalizeLenses(triplePhone);

  it('cycles from Auto through each lens and back to Auto', () => {
    const seen: (string | undefined)[] = [];
    let current: string | undefined;
    for (let i = 0; i < lenses.length + 1; i++) {
      current = nextLens(current, lenses);
      seen.push(current);
    }
    expect(seen).toEqual([WIDE, ULTRA_WIDE, TELEPHOTO, TRIPLE, undefined]);
  });

  it('returns to Auto when the current lens is not in the list', () => {
    expect(nextLens('AVCaptureDeviceTypeUnknown', lenses)).toBeUndefined();
  });

  it('stays on Auto when no lenses are reported', () => {
    expect(nextLens(undefined, [])).toBeUndefined();
  });
});

describe('camera lens storage', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('saves, loads and clears the chosen lens', async () => {
    expect(await loadSavedCameraLens()).toBeNull();
    await saveCameraLens(ULTRA_WIDE);
    expect(await loadSavedCameraLens()).toBe(ULTRA_WIDE);
    await saveCameraLens(undefined);
    expect(await loadSavedCameraLens()).toBeNull();
  });
});
