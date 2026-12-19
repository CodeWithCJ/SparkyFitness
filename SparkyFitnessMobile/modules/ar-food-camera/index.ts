import React from 'react';
import {
  NativeModule,
  requireNativeView,
  requireOptionalNativeModule,
} from 'expo';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Local Swift ARKit module (#3131). Measures the real-world size of the camera
 * frame at a detected horizontal table plane so the food-photo estimate can
 * calibrate plate size and portion weights.
 *
 * ARKit needs a physical iPhone; on Android, in the simulator and in builds
 * made before this module existed the helpers report unsupported and the app
 * keeps using the standard camera.
 */

export interface ArScaleMetadata {
  planeDetected: boolean;
  cameraDistanceCm: number | null;
  frameWidthCm: number | null;
  frameHeightCm: number | null;
  tiltDegrees: number | null;
}

export interface ArScaleStatus extends ArScaleMetadata {
  available: boolean;
}

export interface ArScaleContext {
  frameWidthCm: number;
  frameHeightCm: number;
  cameraDistanceCm?: number;
}

export interface ArFoodPhotoCapture {
  imageUri: string;
  scaleMetadata: ArScaleMetadata;
}

type ArFoodCameraEvents = {
  onScaleStatus: (event: ArScaleStatus) => void;
};

declare class ArFoodCameraModuleType extends NativeModule<ArFoodCameraEvents> {
  isSupported(): boolean;
  capture(): Promise<ArFoodPhotoCapture | null>;
}

function loadArFoodCameraModule(): ArFoodCameraModuleType | null {
  if (Platform.OS !== 'ios') return null;
  try {
    return requireOptionalNativeModule<ArFoodCameraModuleType>('ArFoodCamera');
  } catch {
    return null;
  }
}

const ArFoodCameraNative = loadArFoodCameraModule();

/** True only on a physical iPhone with ARKit world tracking available. */
export function isArScaleSupported(): boolean {
  if (Platform.OS !== 'ios' || !ArFoodCameraNative) return false;
  try {
    return ArFoodCameraNative.isSupported();
  } catch {
    return false;
  }
}

/**
 * Captures the current AR camera frame as a JPEG in the cache directory and
 * returns it with the latest table measurements. Null when unsupported, not
 * running or capture fails.
 */
export async function captureArFoodPhoto(): Promise<ArFoodPhotoCapture | null> {
  if (!isArScaleSupported() || !ArFoodCameraNative) return null;
  try {
    const capture = await ArFoodCameraNative.capture();
    if (
      !capture ||
      typeof capture.imageUri !== 'string' ||
      capture.imageUri.length === 0
    ) {
      return null;
    }
    return capture;
  } catch {
    return null;
  }
}

/**
 * Turns a live measurement into the estimate request's scale context. Missing
 * or non-positive dimensions (no plane yet) yield null so the request is sent
 * without a scale hint instead of with invented numbers.
 */
export function scaleMetadataToContext(
  metadata: ArScaleMetadata | null | undefined
): ArScaleContext | null {
  if (!metadata || !metadata.planeDetected) return null;
  const { frameWidthCm, frameHeightCm, cameraDistanceCm } = metadata;
  if (
    typeof frameWidthCm !== 'number' ||
    !Number.isFinite(frameWidthCm) ||
    frameWidthCm <= 0
  ) {
    return null;
  }
  if (
    typeof frameHeightCm !== 'number' ||
    !Number.isFinite(frameHeightCm) ||
    frameHeightCm <= 0
  ) {
    return null;
  }
  const context: ArScaleContext = { frameWidthCm, frameHeightCm };
  if (
    typeof cameraDistanceCm === 'number' &&
    Number.isFinite(cameraDistanceCm) &&
    cameraDistanceCm > 0
  ) {
    context.cameraDistanceCm = cameraDistanceCm;
  }
  return context;
}

type NativeScaleStatusEvent = { nativeEvent: ArScaleStatus };

interface NativeArFoodCameraViewProps {
  style?: StyleProp<ViewStyle>;
  onScaleStatus?: (event: NativeScaleStatusEvent) => void;
}

export interface ArFoodCameraViewProps {
  style?: StyleProp<ViewStyle>;
  onScaleStatus?: (status: ArScaleStatus) => void;
}

let nativeView:
  React.ComponentType<NativeArFoodCameraViewProps> | null | undefined;

function getNativeView(): React.ComponentType<NativeArFoodCameraViewProps> | null {
  if (nativeView !== undefined) return nativeView;
  if (!isArScaleSupported()) {
    nativeView = null;
    return null;
  }
  try {
    nativeView = requireNativeView<NativeArFoodCameraViewProps>('ArFoodCamera');
  } catch {
    nativeView = null;
  }
  return nativeView;
}

export function ArFoodCameraView({
  style,
  onScaleStatus,
}: ArFoodCameraViewProps) {
  const NativeView = getNativeView();
  if (!NativeView) {
    return React.createElement(View, { style, pointerEvents: 'none' });
  }
  return React.createElement(NativeView, {
    style,
    onScaleStatus: (event: NativeScaleStatusEvent) =>
      onScaleStatus?.(event.nativeEvent),
  });
}

export default ArFoodCameraNative;
