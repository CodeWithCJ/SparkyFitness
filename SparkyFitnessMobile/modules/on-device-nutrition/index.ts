import { NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

/** Raw extraction returned by the native on-device module; every value is as printed. */
export interface OnDeviceLabelExtraction {
  name: string;
  brand: string;
  serving_size: number | null;
  serving_unit: string | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber: number | null;
  saturated_fat: number | null;
  trans_fat: number | null;
  sodium: number | null;
  sugars: number | null;
  cholesterol: number | null;
  potassium: number | null;
  calcium: number | null;
  iron: number | null;
  values_are_per_100: boolean;
  /** Text recognised on the label, to check the extraction against. */
  ocr_text?: string;
}

/** Raw Supplement Facts reading returned by the native on-device module. */
export interface OnDeviceSupplementExtraction {
  name: string;
  brand: string;
  form: string | null;
  serving: string | null;
  ingredients: {
    name: string;
    amount: number | null;
    unit: string | null;
  }[];
  /** Text recognised on the label, to check the extraction against. */
  ocr_text?: string;
}

export type OnDeviceAvailabilityStatus =
  'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface OnDeviceDownloadProgressEvent {
  status: 'started' | 'progress' | 'completed' | 'failed';
  bytesDownloaded?: number;
  totalBytesToDownload?: number;
}

type OnDeviceNutritionModuleEvents = {
  onDownloadProgress(event: OnDeviceDownloadProgressEvent): void;
};

declare class OnDeviceNutritionModuleType extends NativeModule<OnDeviceNutritionModuleEvents> {
  /** True when the on-device model is ready (synchronous on iOS; cached on Android). */
  isAvailable(): boolean;
  /** Asynchronous status check implemented on Android (AICore / Gemini Nano). */
  getAvailabilityStatus?: () => Promise<OnDeviceAvailabilityStatus>;
  /** Triggers on-device model download on Android and resolves to the final status. */
  downloadModel?: () => Promise<'available' | 'unavailable'>;
  scanLabel(base64Image: string): Promise<OnDeviceLabelExtraction>;
  scanSupplementLabel(
    base64Image: string
  ): Promise<OnDeviceSupplementExtraction>;
}

// Resolves to null on unsupported platforms and in builds made before the
// native module existed, so callers must tolerate null.
const OnDeviceNutritionModule: OnDeviceNutritionModuleType | null =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<OnDeviceNutritionModuleType>(
        'OnDeviceNutrition'
      )
    : null;

export default OnDeviceNutritionModule;
