import type { FoodPhotoEstimateResponse } from '@workspace/shared';
import type {
  ArScaleMetadata,
  ArScaleStatus,
} from '../../modules/ar-food-camera';
import { addLog } from './LogService';

/**
 * Log lines for the AR table scale (#3131), so a poor estimate can be traced to
 * the measurement or to the AI from the app's Log screen. English, like the
 * rest of the log, and without food names: people share their logs.
 */

/** One line on how a scale was read, or why there is none. */
export function describeArScale(scale: ArScaleMetadata): string {
  const info = scale.diagnostics;
  const cm = (value: number | null | undefined) =>
    value == null ? '?' : `${value} cm`;
  return [
    info?.state ?? (scale.planeDetected ? 'ready' : 'no scale'),
    `tilt ${scale.tiltDegrees ?? '?'}°`,
    scale.planeDetected
      ? `photo ${cm(scale.frameWidthCm)} x ${cm(scale.frameHeightCm)}, ${cm(scale.cameraDistanceCm)} away`
      : null,
    info
      ? `from ${info.source ?? 'nothing'} (${info.planesInView} planes, ${info.trackedPoints} points)`
      : null,
    info
      ? `table ${cm(info.tableBelowCm)} below, ${info.readings} readings within ${info.spreadMm ?? '?'} mm, moved ${cm(info.travelCm)}`
      : null,
    info?.photo ? `${info.photo} ${info.photoPixels ?? ''}`.trim() : null,
    info?.error ? `error: ${info.error}` : null,
  ]
    .filter(Boolean)
    .join(' | ');
}

export function logArCapture(scale: ArScaleMetadata): void {
  addLog(
    `[AR Scale] Photo: ${describeArScale(scale)}`,
    scale.planeDetected ? 'INFO' : 'WARNING'
  );
}

export function logArCaptureError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  addLog(`[AR Scale] Photo failed: ${message}`, 'ERROR');
}

export function logArUnavailable(status: ArScaleStatus): void {
  addLog(
    `[AR Scale] Camera stopped: ${status.diagnostics?.error ?? 'AR is not available'}`,
    'WARNING'
  );
}

/**
 * That an estimate came back for a photo with a scale. Only a count: the sizes
 * and weights come from meals, and the shared diagnostic report says it holds
 * no food data.
 */
export function logArEstimate(estimate: FoodPhotoEstimateResponse): void {
  addLog(`[AR Scale] AI result: ${estimate.items.length} items`, 'INFO');
}
