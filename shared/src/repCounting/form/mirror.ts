import type { PoseFrame, PoseLandmark } from '../types.ts';

/**
 * Left/right pairs in MediaPipe Pose's 33-landmark layout (eyes, ears, mouth,
 * shoulders through feet). Nose (0) has no pair.
 */
const MIRROR_PAIRS: readonly (readonly [number, number])[] = [
  [1, 4],
  [2, 5],
  [3, 6],
  [7, 8],
  [9, 10],
  [11, 12],
  [13, 14],
  [15, 16],
  [17, 18],
  [19, 20],
  [21, 22],
  [23, 24],
  [25, 26],
  [27, 28],
  [29, 30],
  [31, 32],
];

function swapLandmarks(points: readonly PoseLandmark[]): PoseLandmark[] {
  const next = points.slice();
  for (const [a, b] of MIRROR_PAIRS) {
    if (a < next.length && b < next.length) {
      const tmp = next[a];
      next[a] = next[b]!;
      next[b] = tmp!;
    }
  }
  return next;
}

/**
 * Swaps left and right landmarks for front-camera frames without altering `x`
 * coordinates so the mirrored preview aligns with anatomical left/right.
 */
export function mirrorFrontCameraPose(frame: PoseFrame): PoseFrame {
  return {
    ...frame,
    landmarks: swapLandmarks(frame.landmarks),
    ...(frame.worldLandmarks
      ? { worldLandmarks: swapLandmarks(frame.worldLandmarks) }
      : {}),
  };
}
