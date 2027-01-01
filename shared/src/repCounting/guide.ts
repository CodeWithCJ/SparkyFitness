import { median } from '../utils/baselineBand.ts';
import { readJoint } from './poseSignal.ts';
import { createRepCounter } from './repCounter.ts';
import type { MovementRange } from './repTracker.ts';
import type { RepExerciseDefaults, CameraView } from './exerciseDefaults.ts';
import { createFormEngine } from './form/formEngine.ts';
import type { FormReference } from './form/reference.ts';
import {
  FORM_CHECK_IDS,
  type FormCheckId,
  type FormExercise,
} from './form/types.ts';
import {
  MIN_LANDMARK_VISIBILITY,
  type BodySide,
  type PoseFrame,
  type RepJoint,
  type SideRule,
} from './types.ts';

/** Fewer clear reps than this and a video teaches nothing. */
export const MIN_GUIDE_REPS = 3;

export interface CameraGuide {
  kind: 'camera';
  version: 1;
  joint: RepJoint;
  sideRule: SideRule;
  startsAt: RepExerciseDefaults['startsAt'];
  minSwing: number;
  view: CameraView;
  /** The person's own usual bend, in degrees. */
  range: MovementRange;
  /** Usual time for one rep. */
  repMs: number;
  reps: number;
  /** Optional form check reference learned from the same video. */
  form?: FormReference;
}

export interface WatchGuide {
  kind: 'watch';
  version: 1;
  /** Usual time for one rep. */
  periodMs: number;
  reps: number;
}

export type MovementGuide = CameraGuide | WatchGuide;

export interface BuildGuideOptions {
  joint: RepJoint;
  sideRule: SideRule;
  startsAt: RepExerciseDefaults['startsAt'];
  startsBent?: true;
  minSwing: number;
  view: CameraView;
  aspectRatio?: number;
  /** The side picked on the review screen. */
  side?: BodySide | 'clearer';
  /** Set when the exercise supports form checks. */
  formExercise?: FormExercise | null;
  wideStance?: boolean;
  /** Recorded in slow motion: timing is omitted from `form`. */
  slowMotion?: boolean;
}

/** The bend over time for one side, or the clearer one. Hidden frames are left out. */
export function jointSeries(
  frames: readonly PoseFrame[],
  joint: RepJoint,
  side: BodySide | 'clearer',
  aspectRatio?: number
): { timeMs: number; angle: number }[] {
  const series: { timeMs: number; angle: number }[] = [];
  for (const frame of frames) {
    const sides: BodySide[] = side === 'clearer' ? ['left', 'right'] : [side];
    const readings = sides
      .map((s) => readJoint(frame, joint, s, aspectRatio))
      .filter(
        (r): r is NonNullable<typeof r> =>
          r !== null && r.visibility >= MIN_LANDMARK_VISIBILITY
      )
      .sort((a, b) => b.visibility - a.visibility);
    if (readings[0]) {
      series.push({ timeMs: frame.timeMs, angle: readings[0].angle });
    }
  }
  return series;
}

export type GuideProblem = 'too_few_reps' | 'movement_too_small';

export type BuildGuideResult =
  { ok: true; guide: CameraGuide } | { ok: false; problem: GuideProblem };

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function clampInt(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(n)));
}

function buildFormReferenceFromFrames(
  frames: readonly PoseFrame[],
  options: BuildGuideOptions,
  formExercise: FormExercise
): FormReference | undefined {
  const counter = createRepCounter({
    joint: options.joint,
    sideRule: options.sideRule,
    startsAt: options.startsAt,
    startsBent: options.startsBent,
    minSwing: options.minSwing,
    aspectRatio: options.aspectRatio,
    autoStart: true,
    acceptJumps: true,
  });
  const engine = createFormEngine({
    exercise: formExercise,
    view: options.view,
    aspectRatio: options.aspectRatio,
    wideStance: options.wideStance,
  });
  for (const frame of frames) {
    engine.update(frame, counter.update(frame));
  }
  const result = engine.finish();
  if (result.reps.length < MIN_GUIDE_REPS) return undefined;

  const checks: FormReference['checks'] = {};
  for (const id of FORM_CHECK_IDS) {
    if (id === 'slowing') continue;
    const values = result.reps
      .map((r) => (id === 'depth' ? r.depth : r.checks[id]))
      .filter((v): v is number => v !== undefined && v !== null);
    if (values.length > 0) {
      const usual = median(values);
      const spread =
        values.length >= 2 ? median(values.map((v) => Math.abs(v - usual))) : 0;
      checks[id] = { usual: round4(usual), spread: round4(spread) };
    }
  }

  let timing: FormReference['timing'] = null;
  if (!options.slowMotion) {
    const lowers = result.reps
      .map((r) => r.lowerMs)
      .filter((ms): ms is number => ms !== null && ms >= 50);
    const lifts = result.reps
      .map((r) => r.liftMs)
      .filter((ms): ms is number => ms !== null && ms >= 50);
    if (lowers.length > 0 && lifts.length > 0) {
      timing = {
        lowerMs: clampInt(median(lowers), 50, 60_000),
        liftMs: clampInt(median(lifts), 50, 60_000),
      };
    }
  }

  return {
    version: 1,
    reps: Math.min(1000, result.reps.length),
    timing,
    checks,
  };
}

/**
 * Learns a person's own range and speed from the reps they marked. `marksMs`
 * is one time inside each rep, as corrected on the review screen.
 */
export function buildCameraGuide(
  frames: readonly PoseFrame[],
  marksMs: readonly number[],
  options: BuildGuideOptions
): BuildGuideResult {
  const marks = [...marksMs].sort((a, b) => a - b);
  if (marks.length < MIN_GUIDE_REPS) {
    return { ok: false, problem: 'too_few_reps' };
  }
  const series = jointSeries(
    frames,
    options.joint,
    options.side ?? 'clearer',
    options.aspectRatio
  );
  const gaps = marks.slice(1).map((mark, i) => mark - marks[i]!);
  const usualGap = median(gaps);
  const lows: number[] = [];
  const highs: number[] = [];
  marks.forEach((mark, i) => {
    const from = i === 0 ? mark - usualGap / 2 : (marks[i - 1]! + mark) / 2;
    const to =
      i === marks.length - 1 ? mark + usualGap / 2 : (mark + marks[i + 1]!) / 2;
    const angles = series
      .filter((p) => p.timeMs >= from && p.timeMs <= to)
      .map((p) => p.angle);
    if (angles.length < 3) return;
    lows.push(Math.min(...angles));
    highs.push(Math.max(...angles));
  });
  if (lows.length < MIN_GUIDE_REPS) {
    return { ok: false, problem: 'too_few_reps' };
  }
  const range = { low: median(lows), high: median(highs) };
  if (range.high - range.low < options.minSwing) {
    return { ok: false, problem: 'movement_too_small' };
  }

  const form = options.formExercise
    ? buildFormReferenceFromFrames(frames, options, options.formExercise)
    : undefined;

  return {
    ok: true,
    guide: {
      kind: 'camera',
      version: 1,
      joint: options.joint,
      sideRule: options.sideRule,
      startsAt: options.startsAt,
      minSwing: options.minSwing,
      view: options.view,
      range: {
        low: Math.round(range.low),
        high: Math.round(range.high),
      },
      repMs: Math.round(usualGap),
      reps: marks.length,
      ...(form ? { form } : {}),
    },
  };
}

/**
 * Combines two camera guides of the same view ("Add reps"), weighting
 * averages by rep count and widening spread by the difference between them.
 */
export function mergeCameraGuides(
  existing: CameraGuide,
  incoming: CameraGuide
): { guide: CameraGuide; depthDiffers: boolean } {
  const r1 = existing.reps;
  const r2 = incoming.reps;
  const totalReps = Math.min(1000, r1 + r2);
  const weight = (a: number, b: number) => (a * r1 + b * r2) / (r1 + r2);

  let form: FormReference | undefined;
  let depthDiffers = false;

  if (existing.form && incoming.form) {
    const f1 = existing.form;
    const f2 = incoming.form;
    const checks: FormReference['checks'] = {};
    for (const id of FORM_CHECK_IDS as readonly FormCheckId[]) {
      const c1 = f1.checks[id];
      const c2 = f2.checks[id];
      if (c1 && c2) {
        const usual = round4(weight(c1.usual, c2.usual));
        const spread = round4(
          Math.max(
            weight(c1.spread, c2.spread),
            Math.abs(c1.usual - c2.usual) / 2
          )
        );
        checks[id] = { usual, spread };
        if (id === 'depth') {
          const base = Math.max(Math.abs(c1.usual), Math.abs(c2.usual), 1e-4);
          if (Math.abs(c1.usual - c2.usual) / base > 0.15) {
            depthDiffers = true;
          }
        }
      } else if (c1) {
        checks[id] = c1;
      } else if (c2) {
        checks[id] = c2;
      }
    }

    const timing =
      f1.timing && f2.timing
        ? {
            lowerMs: clampInt(
              weight(f1.timing.lowerMs, f2.timing.lowerMs),
              50,
              60_000
            ),
            liftMs: clampInt(
              weight(f1.timing.liftMs, f2.timing.liftMs),
              50,
              60_000
            ),
          }
        : (f1.timing ?? f2.timing ?? null);

    form = {
      version: 1,
      reps: totalReps,
      timing,
      checks,
    };
  } else {
    form = existing.form ?? incoming.form;
  }

  const repMs =
    existing.form?.timing === null && incoming.form?.timing != null
      ? incoming.repMs
      : incoming.form?.timing === null && existing.form?.timing != null
        ? existing.repMs
        : Math.round(weight(existing.repMs, incoming.repMs));

  return {
    depthDiffers,
    guide: {
      ...existing,
      range: {
        low: Math.round(weight(existing.range.low, incoming.range.low)),
        high: Math.round(weight(existing.range.high, incoming.range.high)),
      },
      repMs,
      reps: totalReps,
      ...(form ? { form } : {}),
    },
  };
}
