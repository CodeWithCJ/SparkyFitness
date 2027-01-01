import { isPersonJump, readBodyAnchor, type BodyAnchor } from '../framing.ts';
import { readJoint } from '../poseSignal.ts';
import {
  DEFAULT_ASPECT_RATIO,
  POSE_LANDMARK,
  hasPerson,
  type BodySide,
  type PoseFrame,
} from '../types.ts';
import type { FormView } from './types.ts';

export const MIN_FORM_VISIBILITY = 0.6;

const LANDMARK_LEFT_HEEL = 29;
const LANDMARK_RIGHT_HEEL = 30;
const LANDMARK_LEFT_FOOT_INDEX = 31;
const LANDMARK_RIGHT_FOOT_INDEX = 32;

export interface Point2D {
  x: number;
  y: number;
  visibility: number;
}

export function getPoint(
  frame: PoseFrame,
  id: number,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): Point2D | null {
  if (!hasPerson(frame)) return null;
  const lm = frame.landmarks[id];
  if (!lm) return null;
  return {
    x: lm.x * aspectRatio,
    y: lm.y,
    visibility: lm.visibility,
  };
}

export function isVisible(point: Point2D | null): point is Point2D {
  return point !== null && point.visibility >= MIN_FORM_VISIBILITY;
}

/**
 * Largest shoulder-to-ankle vertical span seen so far, used to normalize
 * picture distances without depending on camera distance.
 */
export function readShoulderAnkleHeight(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): number | null {
  const ls = getPoint(frame, POSE_LANDMARK.leftShoulder, aspectRatio);
  const rs = getPoint(frame, POSE_LANDMARK.rightShoulder, aspectRatio);
  const la = getPoint(frame, POSE_LANDMARK.leftAnkle, aspectRatio);
  const ra = getPoint(frame, POSE_LANDMARK.rightAnkle, aspectRatio);
  const pairs: [Point2D | null, Point2D | null][] = [
    [ls, la],
    [rs, ra],
  ];
  const spans: number[] = [];
  for (const [s, a] of pairs) {
    if (
      s &&
      a &&
      s.visibility >= MIN_FORM_VISIBILITY &&
      a.visibility >= MIN_FORM_VISIBILITY
    ) {
      const span = a.y - s.y;
      if (span > 0.05) spans.push(span);
    }
  }
  if (spans.length === 0) return null;
  return spans.reduce((sum, v) => sum + v, 0) / spans.length;
}

export function readAnkleMid(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): Point2D | null {
  const la = getPoint(frame, POSE_LANDMARK.leftAnkle, aspectRatio);
  const ra = getPoint(frame, POSE_LANDMARK.rightAnkle, aspectRatio);
  if (isVisible(la) && isVisible(ra)) {
    return {
      x: (la.x + ra.x) / 2,
      y: (la.y + ra.y) / 2,
      visibility: Math.min(la.visibility, ra.visibility),
    };
  }
  if (isVisible(la)) return la;
  if (isVisible(ra)) return ra;
  return null;
}

export function readHipMid(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): Point2D | null {
  const lh = getPoint(frame, POSE_LANDMARK.leftHip, aspectRatio);
  const rh = getPoint(frame, POSE_LANDMARK.rightHip, aspectRatio);
  if (isVisible(lh) && isVisible(rh)) {
    return {
      x: (lh.x + rh.x) / 2,
      y: (lh.y + rh.y) / 2,
      visibility: Math.min(lh.visibility, rh.visibility),
    };
  }
  if (isVisible(lh)) return lh;
  if (isVisible(rh)) return rh;
  return null;
}

export function readKneeMid(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): Point2D | null {
  const lk = getPoint(frame, POSE_LANDMARK.leftKnee, aspectRatio);
  const rk = getPoint(frame, POSE_LANDMARK.rightKnee, aspectRatio);
  if (isVisible(lk) && isVisible(rk)) {
    return {
      x: (lk.x + rk.x) / 2,
      y: (lk.y + rk.y) / 2,
      visibility: Math.min(lk.visibility, rk.visibility),
    };
  }
  if (isVisible(lk)) return lk;
  if (isVisible(rk)) return rk;
  return null;
}

export function readRawHeight(
  frame: PoseFrame,
  heightSource: 'hips' | 'wrists',
  bodyScale: number,
  aspectRatio: number = DEFAULT_ASPECT_RATIO,
  floorAnkleY?: number | null
): { height: number; hipHeight: number | null } | null {
  if (!(bodyScale > 0)) return null;
  let ankleY: number | null = floorAnkleY ?? null;
  if (ankleY === null) {
    const ankleMid = readAnkleMid(frame, aspectRatio);
    if (!ankleMid) return null;
    ankleY = ankleMid.y;
  }

  const hipMid = readHipMid(frame, aspectRatio);
  const hipHeight = hipMid ? (ankleY - hipMid.y) / bodyScale : null;

  if (heightSource === 'hips') {
    if (hipHeight === null) return null;
    return { height: hipHeight, hipHeight };
  }

  const lw = getPoint(frame, POSE_LANDMARK.leftWrist, aspectRatio);
  const rw = getPoint(frame, POSE_LANDMARK.rightWrist, aspectRatio);
  let wristY: number | null = null;
  if (isVisible(lw) && isVisible(rw)) wristY = (lw.y + rw.y) / 2;
  else if (isVisible(lw)) wristY = lw.y;
  else if (isVisible(rw)) wristY = rw.y;

  if (wristY === null) return null;
  return { height: (ankleY - wristY) / bodyScale, hipHeight };
}

/** Signed tilt of the wrist line in degrees (0 = horizontal). */
export function readWristTilt(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): { tiltDeg: number; gripWidth: number } | null {
  const lw = getPoint(frame, POSE_LANDMARK.leftWrist, aspectRatio);
  const rw = getPoint(frame, POSE_LANDMARK.rightWrist, aspectRatio);
  if (!isVisible(lw) || !isVisible(rw)) return null;
  const dx = lw.x - rw.x;
  const dy = lw.y - rw.y;
  const gripWidth = Math.hypot(dx, dy);
  if (!(gripWidth > 1e-4)) return null;
  const absDx = Math.abs(dx);
  // Keep sign consistent regardless of left/right x ordering.
  const signedDy = dx >= 0 ? dy : -dy;
  const tiltDeg = (Math.atan2(signedDy, Math.max(absDx, 1e-4)) * 180) / Math.PI;
  return { tiltDeg, gripWidth };
}

/** Signed tilt of the shoulder line in degrees (0 = horizontal). */
export function readShoulderTilt(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): number | null {
  const ls = getPoint(frame, POSE_LANDMARK.leftShoulder, aspectRatio);
  const rs = getPoint(frame, POSE_LANDMARK.rightShoulder, aspectRatio);
  if (!isVisible(ls) || !isVisible(rs)) return null;
  const dx = ls.x - rs.x;
  const dy = ls.y - rs.y;
  const span = Math.hypot(dx, dy);
  if (!(span > 1e-4)) return null;
  const signedDy = dx >= 0 ? dy : -dy;
  return (Math.atan2(signedDy, Math.max(Math.abs(dx), 1e-4)) * 180) / Math.PI;
}

/** Signed horizontal offset between hip middle and ankle middle, by bodyScale. */
export function readHipOffset(
  frame: PoseFrame,
  bodyScale: number,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): number | null {
  if (!(bodyScale > 0)) return null;
  const lh = getPoint(frame, POSE_LANDMARK.leftHip, aspectRatio);
  const rh = getPoint(frame, POSE_LANDMARK.rightHip, aspectRatio);
  const la = getPoint(frame, POSE_LANDMARK.leftAnkle, aspectRatio);
  const ra = getPoint(frame, POSE_LANDMARK.rightAnkle, aspectRatio);
  if (!isVisible(lh) || !isVisible(rh) || !isVisible(la) || !isVisible(ra)) {
    return null;
  }
  const hipMidX = (lh.x + rh.x) / 2;
  const ankleMidX = (la.x + ra.x) / 2;
  return (hipMidX - ankleMidX) / bodyScale;
}

/** Ratio of knee gap to ankle gap (front view). */
export function readKneeRatio(
  frame: PoseFrame,
  bodyScale: number,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): number | null {
  if (!(bodyScale > 0)) return null;
  const lk = getPoint(frame, POSE_LANDMARK.leftKnee, aspectRatio);
  const rk = getPoint(frame, POSE_LANDMARK.rightKnee, aspectRatio);
  const la = getPoint(frame, POSE_LANDMARK.leftAnkle, aspectRatio);
  const ra = getPoint(frame, POSE_LANDMARK.rightAnkle, aspectRatio);
  if (!isVisible(lk) || !isVisible(rk) || !isVisible(la) || !isVisible(ra)) {
    return null;
  }
  const ankleGap = Math.abs(la.x - ra.x);
  if (ankleGap < 0.02 * bodyScale) return null;
  const kneeGap = Math.abs(lk.x - rk.x);
  return kneeGap / ankleGap;
}

/** Trunk angle from vertical in degrees (0 = upright, 90 = horizontal). */
export function readTrunkLean(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): number | null {
  const ls = getPoint(frame, POSE_LANDMARK.leftShoulder, aspectRatio);
  const rs = getPoint(frame, POSE_LANDMARK.rightShoulder, aspectRatio);
  const lh = getPoint(frame, POSE_LANDMARK.leftHip, aspectRatio);
  const rh = getPoint(frame, POSE_LANDMARK.rightHip, aspectRatio);

  const sides: [Point2D | null, Point2D | null][] = [
    [ls, lh],
    [rs, rh],
  ];
  let best: { s: Point2D; h: Point2D; vis: number } | null = null;
  for (const [s, h] of sides) {
    if (isVisible(s) && isVisible(h)) {
      const vis = Math.min(s.visibility, h.visibility);
      if (!best || vis > best.vis) best = { s, h, vis };
    }
  }
  if (!best) return null;
  const dx = Math.abs(best.s.x - best.h.x);
  const dy = best.h.y - best.s.y;
  return (Math.atan2(dx, Math.max(dy, 1e-4)) * 180) / Math.PI;
}

function isAnkleNearFloor(
  frame: PoseFrame,
  side: BodySide,
  aspectRatio: number,
  floorAnkleY?: number | null,
  bodyScale?: number
): boolean {
  if (floorAnkleY == null) return true;
  const ankle = getPoint(
    frame,
    side === 'left' ? POSE_LANDMARK.leftAnkle : POSE_LANDMARK.rightAnkle,
    aspectRatio
  );
  if (!isVisible(ankle)) return false;
  const tol =
    bodyScale && bodyScale > 0 ? Math.max(0.03, 0.06 * bodyScale) : 0.04;
  return Math.abs(ankle.y - floorAnkleY) <= tol;
}

/** Foot angle (heel to toe) in degrees for the clearer visible side. */
export function readFootAngle(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO,
  floorAnkleY?: number | null,
  bodyScale?: number
): number | null {
  const candidates: readonly {
    side: BodySide;
    heel: Point2D | null;
    toe: Point2D | null;
  }[] = [
    {
      side: 'left',
      heel: getPoint(frame, LANDMARK_LEFT_HEEL, aspectRatio),
      toe: getPoint(frame, LANDMARK_LEFT_FOOT_INDEX, aspectRatio),
    },
    {
      side: 'right',
      heel: getPoint(frame, LANDMARK_RIGHT_HEEL, aspectRatio),
      toe: getPoint(frame, LANDMARK_RIGHT_FOOT_INDEX, aspectRatio),
    },
  ];

  let best: { heel: Point2D; toe: Point2D; vis: number } | null = null;
  for (const { side, heel, toe } of candidates) {
    if (!isAnkleNearFloor(frame, side, aspectRatio, floorAnkleY, bodyScale)) {
      continue;
    }
    if (isVisible(heel) && isVisible(toe)) {
      const vis = Math.min(heel.visibility, toe.visibility);
      if (!best || vis > best.vis) best = { heel, toe, vis };
    }
  }
  if (!best) return null;
  const dx = Math.abs(best.toe.x - best.heel.x);
  const dy = best.heel.y - best.toe.y;
  return (Math.atan2(dy, Math.max(dx, 1e-4)) * 180) / Math.PI;
}

/**
 * Minimum of knee and hip angle on the clearer side whose ankle is near the
 * floor level; falls back to hip angle alone if neither leg qualifies.
 */
export function readLockoutAngle(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO,
  floorAnkleY?: number | null,
  bodyScale?: number
): number | null {
  let bestLeg: { angle: number; vis: number } | null = null;
  let bestHip: { angle: number; vis: number } | null = null;
  for (const side of ['left', 'right'] as const satisfies readonly BodySide[]) {
    const hip = readJoint(frame, 'hip', side, aspectRatio);
    if (hip !== null && hip.visibility >= MIN_FORM_VISIBILITY) {
      if (!bestHip || hip.visibility > bestHip.vis) {
        bestHip = { angle: hip.angle, vis: hip.visibility };
      }
    }
    if (!isAnkleNearFloor(frame, side, aspectRatio, floorAnkleY, bodyScale)) {
      continue;
    }
    const knee = readJoint(frame, 'knee', side, aspectRatio);
    if (
      knee !== null &&
      hip !== null &&
      knee.visibility >= MIN_FORM_VISIBILITY &&
      hip.visibility >= MIN_FORM_VISIBILITY
    ) {
      const vis = Math.min(knee.visibility, hip.visibility);
      const angle = Math.min(knee.angle, hip.angle);
      if (!bestLeg || vis > bestLeg.vis) bestLeg = { angle, vis };
    }
  }
  if (bestLeg) return bestLeg.angle;
  return bestHip ? bestHip.angle : null;
}

export interface VideoViewPart {
  startMs: number;
  endMs: number;
  startIndex: number;
  endIndex: number;
  suggestedView: FormView;
}

export function readShoulderTrunkRatio(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): number | null {
  const ls = getPoint(frame, POSE_LANDMARK.leftShoulder, aspectRatio);
  const rs = getPoint(frame, POSE_LANDMARK.rightShoulder, aspectRatio);
  const lh = getPoint(frame, POSE_LANDMARK.leftHip, aspectRatio);
  const rh = getPoint(frame, POSE_LANDMARK.rightHip, aspectRatio);
  if (!isVisible(ls) || !isVisible(rs) || !isVisible(lh) || !isVisible(rh)) {
    return null;
  }
  const shoulderWidth = Math.hypot(ls.x - rs.x, ls.y - rs.y);
  const midSx = (ls.x + rs.x) / 2;
  const midSy = (ls.y + rs.y) / 2;
  const midHx = (lh.x + rh.x) / 2;
  const midHy = (lh.y + rh.y) / 2;
  const trunkLength = Math.hypot(midSx - midHx, midSy - midHy);
  if (!(trunkLength > 0.03)) return null;
  return shoulderWidth / trunkLength;
}

function classifyViewFromRatio(ratio: number): FormView {
  if (ratio < 0.35) return 'side';
  if (ratio < 0.65) return 'diagonal';
  return 'front';
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const MIN_PART_MS = 800;
const RATIO_CHANGE_THRESHOLD = 0.25;
const SUSTAINED_CHANGE_FRAMES = 6;
const NO_PERSON_GAP_MS = 200;
const GAP_JUMP_RATIO = 0.6;

/**
 * Splits a recorded video into parts when the camera angle changes (by body
 * jump or sustained change in shoulder-width-to-trunk ratio). Recorded video
 * only, never live.
 */
export function splitByView(
  frames: readonly PoseFrame[],
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): VideoViewPart[] {
  if (frames.length === 0) return [];

  const ratios = frames.map((f) => readShoulderTrunkRatio(f, aspectRatio));
  const anchors = frames.map((f) => readBodyAnchor(f, aspectRatio));

  const cutIndices: number[] = [0];
  let partAnchor: BodyAnchor | null = null;
  let lastAnchorMs: number | null = null;
  const partRatios: number[] = [];
  let changedRunStart: number | null = null;
  let changedRunCount = 0;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!;
    const anchor = anchors[i] ?? null;
    const ratio = ratios[i] ?? null;
    const currentStartIdx = cutIndices.at(-1)!;
    const sincePartStartMs = f.timeMs - frames[currentStartIdx]!.timeMs;

    const gapJump =
      anchor !== null &&
      partAnchor !== null &&
      lastAnchorMs !== null &&
      f.timeMs - lastAnchorMs >= NO_PERSON_GAP_MS &&
      Math.hypot(anchor.x - partAnchor.x, anchor.y - partAnchor.y) /
        Math.max(anchor.size, partAnchor.size) >
        GAP_JUMP_RATIO;

    const jumped =
      anchor !== null &&
      partAnchor !== null &&
      sincePartStartMs >= MIN_PART_MS &&
      (isPersonJump(partAnchor, anchor) || gapJump);

    if (jumped) {
      cutIndices.push(i);
      partAnchor = anchor;
      lastAnchorMs = f.timeMs;
      partRatios.length = 0;
      if (ratio !== null) partRatios.push(ratio);
      changedRunStart = null;
      changedRunCount = 0;
      continue;
    }

    if (anchor !== null) {
      partAnchor = anchor;
      lastAnchorMs = f.timeMs;
    }

    if (ratio !== null) {
      if (partRatios.length < 5) {
        partRatios.push(ratio);
      } else {
        const baseline = medianOf(partRatios);
        const currentView = classifyViewFromRatio(baseline);
        const nextView = classifyViewFromRatio(ratio);
        const shifted =
          Math.abs(ratio - baseline) >= RATIO_CHANGE_THRESHOLD &&
          currentView !== nextView;
        if (shifted && sincePartStartMs >= MIN_PART_MS) {
          changedRunStart ??= i;
          changedRunCount += 1;
          if (changedRunCount >= SUSTAINED_CHANGE_FRAMES) {
            cutIndices.push(changedRunStart);
            partRatios.length = 0;
            for (let k = changedRunStart; k <= i; k++) {
              const r = ratios[k];
              if (r !== null && r !== undefined) partRatios.push(r);
            }
            changedRunStart = null;
            changedRunCount = 0;
          }
        } else {
          changedRunStart = null;
          changedRunCount = 0;
          partRatios.push(ratio);
          if (partRatios.length > 20) partRatios.shift();
        }
      }
    }
  }

  const parts: VideoViewPart[] = [];
  for (let p = 0; p < cutIndices.length; p++) {
    const startIndex = cutIndices[p]!;
    const endIndex =
      p + 1 < cutIndices.length ? cutIndices[p + 1]! - 1 : frames.length - 1;
    if (endIndex < startIndex) continue;
    const partRatioValues = ratios
      .slice(startIndex, endIndex + 1)
      .filter((r): r is number => r !== null);
    const suggestedView =
      partRatioValues.length > 0
        ? classifyViewFromRatio(medianOf(partRatioValues))
        : 'diagonal';
    parts.push({
      startMs: frames[startIndex]!.timeMs,
      endMs: frames[endIndex]!.timeMs,
      startIndex,
      endIndex,
      suggestedView,
    });
  }
  return parts;
}
