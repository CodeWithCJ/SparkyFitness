// Camera helpers for the web/PWA barcode scanner.

export type CameraFacing = 'front' | 'back';

type CameraLike = Pick<MediaDeviceInfo, 'deviceId' | 'label'>;

// Stops every track of a stream so the camera is released.
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

const FRONT_LABEL = /\b(front|user|facetime)\b/i;
const BACK_LABEL = /\b(back|rear|environment)\b/i;
// Secondary lenses and virtual multi-lens devices, which are poor defaults
// for close-up barcode scanning (fixed focus / minimum focus distance).
const SECONDARY_LENS =
  /ultra[\s-]?wide|telephoto|macro|depth|dual|triple|lidar|desk view|continuity/i;

function scoreCamera(label: string, facing: CameraFacing): number {
  let score = 0;
  const isFront = FRONT_LABEL.test(label);
  const isBack = BACK_LABEL.test(label);
  if (facing === 'back') {
    if (isBack) score += 4;
    if (isFront) score -= 4;
  } else {
    if (isFront) score += 4;
    if (isBack) score -= 4;
  }
  if (SECONDARY_LENS.test(label)) score -= 2;
  return score;
}

// Picks the default camera for the requested facing, preferring the main
// (wide) lens over ultra-wide, telephoto, macro or virtual cameras. Keeps
// enumeration order on ties. Returns '' when there are no devices.
export function pickDefaultCameraId(
  devices: CameraLike[],
  facing: CameraFacing
): string {
  let best: CameraLike | undefined;
  let bestScore = -Infinity;
  for (const device of devices) {
    const score = scoreCamera(device.label, facing);
    if (score > bestScore) {
      best = device;
      bestScore = score;
    }
  }
  return best?.deviceId ?? '';
}

// Returns the saved camera if it is still present, otherwise the best default.
export function resolveCameraId(
  devices: CameraLike[],
  facing: CameraFacing,
  savedId: string
): string {
  if (savedId && devices.some((device) => device.deviceId === savedId)) {
    return savedId;
  }
  return pickDefaultCameraId(devices, facing);
}

interface FocusCapabilities {
  focusMode?: string[];
}

// Best-effort: turns on continuous autofocus when the track reports support.
// Never throws; unsupported browsers simply keep their default.
export async function enableContinuousFocus(
  track: MediaStreamTrack
): Promise<boolean> {
  try {
    if (typeof track.getCapabilities !== 'function') return false;
    const caps = track.getCapabilities() as MediaTrackCapabilities &
      FocusCapabilities;
    if (!caps.focusMode?.includes('continuous')) return false;
    await track.applyConstraints({
      advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}
