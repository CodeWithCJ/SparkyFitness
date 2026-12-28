/**
 * The measured photo frame as the person reads it, e.g. "13 × 24 cm", in
 * their length unit. The estimate request itself is always in centimetres.
 */
export function formatArLength(
  centimetres: number,
  unit: 'cm' | 'inches'
): string {
  const value = unit === 'inches' ? centimetres / 2.54 : centimetres;
  return String(Math.round(value * 10) / 10);
}

export type ArScaleHint = 'findTable' | 'tiltDown' | 'moveHigher';

/** Closer than this, food standing above the table looks much larger. */
const MIN_DISTANCE_CM = 20;
/** Past this there is no scale: `maxTiltDegrees` in ArFoodCameraView.swift. */
const MAX_TILT_DEGREES = 30;

/** What the person should do to get a better measurement, if anything. */
export function arScaleHint(
  status: {
    planeDetected: boolean;
    tiltDegrees: number | null;
    cameraDistanceCm: number | null;
  } | null
): ArScaleHint | null {
  if (!status?.planeDetected) {
    return (status?.tiltDegrees ?? 0) > MAX_TILT_DEGREES
      ? 'tiltDown'
      : 'findTable';
  }
  const distance = status.cameraDistanceCm;
  return distance != null && distance < MIN_DISTANCE_CM ? 'moveHigher' : null;
}
