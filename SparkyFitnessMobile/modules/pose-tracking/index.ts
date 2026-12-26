import {
  NativeModule,
  requireNativeView,
  requireOptionalNativeModule,
} from 'expo';
import type { ComponentType } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { PoseFrame, PoseLandmark } from '@workspace/shared';

/**
 * Finds body points with MediaPipe, on the phone. Nothing is recorded or sent
 * anywhere; only the points reach JavaScript, where `@workspace/shared` counts.
 */

/** One frame as the native side sends it: x, y, z, visibility for 33 points. */
export interface RawPoseFrame {
  timeMs: number;
  points: number[];
  worldPoints: number[];
  /** Picture width over height, upright. */
  aspectRatio: number;
  /** Mean brightness, 0 to 255. */
  brightness: number;
}

export interface PoseCameraViewProps {
  style?: StyleProp<ViewStyle>;
  active: boolean;
  facing: 'front' | 'back';
  onPose: (event: { nativeEvent: RawPoseFrame }) => void;
  onCameraError: (event: { nativeEvent: { message: string } }) => void;
}

export interface AnalyzedVideo {
  frames: RawPoseFrame[];
  durationMs: number;
}

declare class PoseTrackingNativeModule extends NativeModule<{
  onProgress: (event: { done: number; total: number }) => void;
}> {
  analyzeVideo(uri: string, framesPerSecond: number): Promise<AnalyzedVideo>;
  cancelAnalysis(): void;
}

export const poseTracking =
  requireOptionalNativeModule<PoseTrackingNativeModule>('PoseTracking');

/** False on a build made before the module existed. */
export const isPoseTrackingAvailable = poseTracking !== null;

export const PoseCameraView: ComponentType<PoseCameraViewProps> | null =
  poseTracking !== null
    ? requireNativeView<PoseCameraViewProps>('PoseTracking')
    : null;

function toPoints(values: number[]): PoseLandmark[] {
  const points: PoseLandmark[] = [];
  for (let i = 0; i + 3 < values.length; i += 4) {
    points.push({
      x: values[i],
      y: values[i + 1],
      z: values[i + 2],
      visibility: values[i + 3],
    });
  }
  return points;
}

export function toPoseFrame(raw: RawPoseFrame): PoseFrame {
  return {
    timeMs: raw.timeMs,
    landmarks: toPoints(raw.points),
    worldLandmarks: toPoints(raw.worldPoints),
  };
}
