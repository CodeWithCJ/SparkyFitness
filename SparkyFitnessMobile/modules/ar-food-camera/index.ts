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

/** How the scale was read, for the log. Absent in builds made before it. */
export interface ArScaleDiagnostics {
  /** `ready`, or the first thing that stops the scale. */
  state: string;
  source: 'plane' | 'points' | null;
  planesInView: number;
  trackedPoints: number;
  readings: number;
  spreadMm: number | null;
  travelCm: number | null;
  tableBelowCm: number | null;
  /** Set on a photo. */
  photo: 'still' | 'video' | null;
  photoPixels: string | null;
  error: string | null;
}

export interface ArScaleMetadata {
  planeDetected: boolean;
  cameraDistanceCm: number | null;
  frameWidthCm: number | null;
  frameHeightCm: number | null;
  tiltDegrees: number | null;
  diagnostics?: ArScaleDiagnostics;
}

export interface ArScaleStatus extends ArScaleMetadata {
  available: boolean;
}

export interface ArScaleContext {
  frameWidthCm: number;
  frameHeightCm: number;
  cameraDistanceCm?: number;
  tiltDegrees?: number;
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
 * Takes a photo with the AR camera, saved as a JPEG in the cache directory, and
 * returns it with its table measurements. Null when unsupported, not
 * running or capture fails.
 */
export async function captureArFoodPhoto(
  onError?: (error: unknown) => void
): Promise<ArFoodPhotoCapture | null> {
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
  } catch (error) {
    onError?.(error);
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
  const { frameWidthCm, frameHeightCm, cameraDistanceCm, tiltDegrees } =
    metadata;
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
  if (typeof tiltDegrees === 'number' && Number.isFinite(tiltDegrees)) {
    context.tiltDegrees = tiltDegrees;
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
