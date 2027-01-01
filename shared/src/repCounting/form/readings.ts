import {
  DEFAULT_ASPECT_RATIO,
  POSE_LANDMARK,
  hasPerson,
  type PoseFrame,
  type PoseLandmark,
} from '../types.ts';
import { MIN_FORM_VISIBILITY } from './measures.ts';
import type {
  FormExercise,
  FormSnapshot,
  FormView,
  FormPhase,
} from './types.ts';

/**
 * Numbers shown beside the picture while a set is watched. Lengths come from
 * the model's estimate of the body in metres, so all of them are rough.
 */

export const FORM_READING_IDS = [
  'tilt',
  'hips',
  'shoulders',
  'knees',
  'lean',
  'reach',
] as const;
export type FormReadingId = (typeof FORM_READING_IDS)[number];

/** Which readings each camera angle can see; the order numbers the markers. */
export function readingIdsFor(view: FormView): readonly FormReadingId[] {
  if (view === 'side') return ['lean', 'reach'];
  if (view === 'diagonal') return ['tilt', 'shoulders'];
  return ['tilt', 'hips', 'shoulders', 'knees'];
}

export interface FormReading {
  id: FormReadingId;
  /** Centimetres, or degrees for `lean`. Null when the body part is hidden. */
  value: number | null;
  /** The side that is higher, or that the hips moved towards. */
  side: 'left' | 'right' | null;
}

export interface FormRepStats {
  /** Time spent at the bottom before lifting. */
  bottomMs: number;
  liftMs: number;
  lowerMs: number;
  /** Metres a second, upwards. */
  peakSpeed: number | null;
  averageSpeed: number | null;
}

export interface FormReadingsSnapshot {
  timeMs: number;
  /** Metres a second; positive is rising. */
  speed: number | null;
  /** Hands above the feet for a deadlift, hips above the feet for a squat. */
  heightCm: number | null;
  readings: FormReading[];
  current: FormRepStats;
  previous: FormRepStats | null;
}

export interface FormReadingsOptions {
  exercise: FormExercise;
  view: FormView;
  /** The person's height, to scale the model's estimate. */
  heightCm?: number | null;
}

const SPEED_WINDOW_MS = 250;
/** Nose to ankle, along the body, as a share of standing height. */
const NOSE_TO_ANKLE = 0.86;

const LEFT = [
  POSE_LANDMARK.leftAnkle,
  POSE_LANDMARK.leftKnee,
  POSE_LANDMARK.leftHip,
  POSE_LANDMARK.leftShoulder,
  0,
];
const RIGHT = [
  POSE_LANDMARK.rightAnkle,
  POSE_LANDMARK.rightKnee,
  POSE_LANDMARK.rightHip,
  POSE_LANDMARK.rightShoulder,
  0,
];

const seen = (point: PoseLandmark | undefined): point is PoseLandmark =>
  point !== undefined && point.visibility >= MIN_FORM_VISIBILITY;

/** The middle of a left and right point, or the one that shows. */
function middle(
  points: readonly PoseLandmark[],
  left: number,
  right: number
): PoseLandmark | null {
  const a = points[left];
  const b = points[right];
  if (seen(a) && seen(b)) {
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      z: (a.z + b.z) / 2,
      visibility: Math.min(a.visibility, b.visibility),
    };
  }
  return seen(a) ? a : seen(b) ? b : null;
}

function bodyLength(points: readonly PoseLandmark[]): number | null {
  for (const chain of [LEFT, RIGHT]) {
    const parts = chain.map((id) => points[id]);
    if (!parts.every(seen)) continue;
    let total = 0;
    for (let i = 1; i < parts.length; i += 1) {
      const a = parts[i - 1]!;
      const b = parts[i]!;
      total += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    }
    return total;
  }
  return null;
}

const emptyStats = (): FormRepStats => ({
  bottomMs: 0,
  liftMs: 0,
  lowerMs: 0,
  peakSpeed: null,
  averageSpeed: null,
});

export function createReadingsTracker(options: FormReadingsOptions) {
  const ids = readingIdsFor(options.view);
  let history: { timeMs: number; height: number }[] = [];
  let scale = 1;
  let lastTimeMs: number | null = null;
  let repCount = 0;
  let current = emptyStats();
  let previous: FormRepStats | null = null;
  let speedSum = 0;
  let speedCount = 0;

  const read = (
    id: FormReadingId,
    world: readonly PoseLandmark[]
  ): FormReading => {
    const none: FormReading = { id, value: null, side: null };
    const pair = (left: number, right: number) => {
      const a = world[left];
      const b = world[right];
      return seen(a) && seen(b) ? ([a, b] as const) : null;
    };
    const cm = (metres: number) => Math.round(metres * scale * 1000) / 10;
    // World `y` grows downwards, so the smaller one is higher.
    const level = (left: number, right: number): FormReading => {
      const both = pair(left, right);
      if (!both) return none;
      const drop = both[0].y - both[1].y;
      return {
        id,
        value: Math.abs(cm(drop)),
        side: drop < 0 ? 'left' : drop > 0 ? 'right' : null,
      };
    };

    if (id === 'tilt') {
      return level(POSE_LANDMARK.leftWrist, POSE_LANDMARK.rightWrist);
    }
    if (id === 'shoulders') {
      return level(POSE_LANDMARK.leftShoulder, POSE_LANDMARK.rightShoulder);
    }
    if (id === 'hips') {
      const hips = pair(POSE_LANDMARK.leftHip, POSE_LANDMARK.rightHip);
      const ankles = pair(POSE_LANDMARK.leftAnkle, POSE_LANDMARK.rightAnkle);
      if (!hips || !ankles) return none;
      const off = (hips[0].x + hips[1].x - ankles[0].x - ankles[1].x) / 2;
      const leftward = Math.sign(ankles[0].x - ankles[1].x);
      return {
        id,
        value: Math.abs(cm(off)),
        side: off === 0 ? null : Math.sign(off) === leftward ? 'left' : 'right',
      };
    }
    if (id === 'knees') {
      const knees = pair(POSE_LANDMARK.leftKnee, POSE_LANDMARK.rightKnee);
      const ankles = pair(POSE_LANDMARK.leftAnkle, POSE_LANDMARK.rightAnkle);
      if (!knees || !ankles) return none;
      // Positive when the knees are wider apart than the feet.
      return {
        id,
        value: cm(
          Math.abs(knees[0].x - knees[1].x) -
            Math.abs(ankles[0].x - ankles[1].x)
        ),
        side: null,
      };
    }
    const shoulder = middle(
      world,
      POSE_LANDMARK.leftShoulder,
      POSE_LANDMARK.rightShoulder
    );
    if (id === 'lean') {
      const hip = middle(world, POSE_LANDMARK.leftHip, POSE_LANDMARK.rightHip);
      if (!shoulder || !hip) return none;
      const angle = Math.atan2(
        Math.hypot(shoulder.x - hip.x, shoulder.z - hip.z),
        hip.y - shoulder.y
      );
      return { id, value: Math.round((angle * 180) / Math.PI), side: null };
    }
    const wrist = middle(
      world,
      POSE_LANDMARK.leftWrist,
      POSE_LANDMARK.rightWrist
    );
    const ankle = middle(
      world,
      POSE_LANDMARK.leftAnkle,
      POSE_LANDMARK.rightAnkle
    );
    if (!wrist || !ankle) return none;
    return { id, value: Math.abs(cm(wrist.x - ankle.x)), side: null };
  };

  const update = (
    frame: PoseFrame,
    form: Pick<FormSnapshot, 'phase' | 'finishedReps'>
  ): FormReadingsSnapshot => {
    const world = hasPerson(frame) ? (frame.worldLandmarks ?? []) : [];
    const length = bodyLength(world);
    if (options.heightCm && length) {
      const wanted = ((options.heightCm / 100) * NOSE_TO_ANKLE) / length;
      // Moves slowly, so one bad picture cannot rescale the numbers.
      scale += (Math.min(1.25, Math.max(0.8, wanted)) - scale) * 0.1;
    }

    const moving =
      options.exercise === 'deadlift'
        ? middle(world, POSE_LANDMARK.leftWrist, POSE_LANDMARK.rightWrist)
        : middle(world, POSE_LANDMARK.leftHip, POSE_LANDMARK.rightHip);
    const ankle = middle(
      world,
      POSE_LANDMARK.leftAnkle,
      POSE_LANDMARK.rightAnkle
    );
    const height = moving && ankle ? (ankle.y - moving.y) * scale : null;

    let speed: number | null = null;
    if (height === null) {
      history = [];
    } else {
      history.push({ timeMs: frame.timeMs, height });
      while (
        history.length > 2 &&
        frame.timeMs - history[1]!.timeMs >= SPEED_WINDOW_MS
      ) {
        history.shift();
      }
      const from = history[0]!;
      const span = frame.timeMs - from.timeMs;
      if (span >= SPEED_WINDOW_MS / 2) {
        speed = ((height - from.height) * 1000) / span;
      }
    }

    // A finished rep moves its numbers aside and starts the next.
    if (form.finishedReps.length > repCount) {
      repCount = form.finishedReps.length;
      previous = current;
      current = emptyStats();
      speedSum = 0;
      speedCount = 0;
    }
    const elapsed =
      lastTimeMs === null
        ? 0
        : Math.min(500, Math.max(0, frame.timeMs - lastTimeMs));
    lastTimeMs = frame.timeMs;
    const phase: FormPhase = form.phase;
    if (phase === 'bottom') current.bottomMs += elapsed;
    if (phase === 'lower') current.lowerMs += elapsed;
    if (phase === 'lift') {
      current.liftMs += elapsed;
      if (speed !== null && speed > 0) {
        speedSum += speed;
        speedCount += 1;
        current.peakSpeed = Math.max(current.peakSpeed ?? 0, speed);
        current.averageSpeed = speedSum / speedCount;
      }
    }

    return {
      timeMs: frame.timeMs,
      speed,
      heightCm: height === null ? null : Math.round(height * 100),
      readings: ids.map((id) => read(id, world)),
      current: { ...current },
      previous: previous && { ...previous },
    };
  };

  return { update };
}

export type ReadingsTracker = ReturnType<typeof createReadingsTracker>;

export interface FormMarker {
  /** Matches the row of the same number beside the picture. */
  number: number;
  id: FormReadingId;
  /** Shares of the picture's width and height. */
  x: number;
  y: number;
}

export interface FormGuideLine {
  key: 'centre' | 'hands' | 'hips';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const MARKER_POINTS: Record<FormReadingId, number> = {
  tilt: POSE_LANDMARK.rightWrist,
  hips: POSE_LANDMARK.rightHip,
  shoulders: POSE_LANDMARK.leftShoulder,
  knees: POSE_LANDMARK.leftKnee,
  lean: POSE_LANDMARK.leftShoulder,
  reach: POSE_LANDMARK.leftWrist,
};

/** Numbered dots and straight lines to draw over the picture. */
export function formOverlay(
  landmarks: readonly PoseLandmark[],
  view: FormView,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): { markers: FormMarker[]; lines: FormGuideLine[] } {
  const markers: FormMarker[] = [];
  readingIdsFor(view).forEach((id, index) => {
    let point = landmarks[MARKER_POINTS[id]];
    // From the side, use whichever side of the body the camera sees.
    if (view === 'side' && !seen(point)) {
      point = landmarks[MARKER_POINTS[id] + 1];
    }
    if (seen(point)) {
      markers.push({ number: index + 1, id, x: point.x, y: point.y });
    }
  });

  const lines: FormGuideLine[] = [];
  const ankle = middle(
    landmarks,
    POSE_LANDMARK.leftAnkle,
    POSE_LANDMARK.rightAnkle
  );
  if (ankle) {
    lines.push({
      key: 'centre',
      x1: ankle.x,
      y1: 0.05,
      x2: ankle.x,
      y2: ankle.y,
    });
  }
  const reach = 0.3 / Math.max(0.5, aspectRatio);
  for (const [key, left, right] of [
    ['hands', POSE_LANDMARK.leftWrist, POSE_LANDMARK.rightWrist],
    ['hips', POSE_LANDMARK.leftHip, POSE_LANDMARK.rightHip],
  ] as const) {
    const point = middle(landmarks, left, right);
    if (!point) continue;
    lines.push({
      key,
      x1: Math.max(0, point.x - reach),
      y1: point.y,
      x2: Math.min(1, point.x + reach),
      y2: point.y,
    });
  }
  return { markers, lines };
}
