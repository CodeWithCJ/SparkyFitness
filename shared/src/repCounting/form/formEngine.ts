import { median } from '../../utils/baselineBand.ts';
import type { RepCounterSnapshot } from '../repCounter.ts';
import { DEFAULT_ASPECT_RATIO, hasPerson, type PoseFrame } from '../types.ts';
import { createCueSelector } from './cues.ts';
import {
  readAnkleMid,
  readFootAngle,
  readHipMid,
  readHipOffset,
  readKneeMid,
  readKneeRatio,
  readLockoutAngle,
  readRawHeight,
  readShoulderAnkleHeight,
  readShoulderTilt,
  readShoulderTrunkRatio,
  readTrunkLean,
  readWristTilt,
  type Point2D,
} from './measures.ts';
import { createPhaseTracker } from './phases.ts';
import {
  isValueOff,
  resolveCheckLimit,
  selectReference,
  type FormReference,
} from './reference.ts';
import { buildFormSummary } from './summary.ts';
import {
  FORM_CHECK_IDS,
  FORM_EXERCISE_SPECS,
  type CheckState,
  type DepthGoal,
  type FormCheckId,
  type FormCheckStatus,
  type FormCue,
  type FormEngineOptions,
  type FormPhase,
  type FormRepResult,
  type FormSetResult,
  type FormSnapshot,
  type ReferenceSource,
} from './types.ts';

const SETTLE_WAIT_MS = 700;
const FIRST_REPS_COUNT = 3;
const CAMERA_ANKLE_JUMP_SCALE = 0.25;
const CAMERA_HIP_JUMP_SCALE = 0.15;
const CAMERA_SCALE_RATIO = 1.55;
const CAMERA_STREAK_FRAMES = 3;
const CAMERA_FRAME_WINDOW_MS = 300;
const PARALLEL_HIP_KNEE_TOLERANCE = 0.03;
const DEEPER_HIP_KNEE_OFFSET = 0.03;
const MIN_VALID_PHASE_MS = 250;
const FRONT_TURNED_RATIO = 0.75;

interface RawSample {
  timeMs: number;
  raw: number;
}

interface RepAccum {
  lowerStartMs: number | null;
  lowerEndMs: number | null;
  liftStartMs: number | null;
  liftEndMs: number | null;
  minHipHeight: number | null;
  maxHipKneeDiff: number | null;
  lockoutAngle: number | null;
  worstValues: Partial<Record<FormCheckId, number>>;
  rawSamples: RawSample[];
}

function emptyAccum(): RepAccum {
  return {
    lowerStartMs: null,
    lowerEndMs: null,
    liftStartMs: null,
    liftEndMs: null,
    minHipHeight: null,
    maxHipKneeDiff: null,
    lockoutAngle: null,
    worstValues: {},
    rawSamples: [],
  };
}

function medianValue(values: readonly number[]): number {
  return values.length === 0 ? 0 : median(values);
}

function spreadValue(values: readonly number[], center: number): number {
  if (values.length < 2) return 0;
  const devs = values.map((v) => Math.abs(v - center));
  return median(devs);
}

function retroactivePhaseMs(
  samples: readonly RawSample[],
  direction: 'lift' | 'lower',
  startEnd: 'top' | 'bottom'
): number {
  if (samples.length < 4) return 0;

  if (startEnd === 'top') {
    let minIdx = 0;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i]!.raw < samples[minIdx]!.raw) minIdx = i;
    }
    if (direction === 'lower') {
      let topIdx = 0;
      for (let i = 1; i < minIdx; i++) {
        if (samples[i]!.raw > samples[topIdx]!.raw) topIdx = i;
      }
      const span = samples[topIdx]!.raw - samples[minIdx]!.raw;
      if (span < 0.08) return 0;
      const high80 = samples[minIdx]!.raw + 0.8 * span;
      const low20 = samples[minIdx]!.raw + 0.2 * span;
      let t80: number | null = null;
      let t20: number | null = null;
      for (let i = topIdx; i <= minIdx; i++) {
        const s = samples[i]!;
        if (t80 === null && s.raw <= high80) t80 = s.timeMs;
        if (t80 !== null && s.raw <= low20) {
          t20 = s.timeMs;
          break;
        }
      }
      return t80 !== null && t20 !== null && t20 > t80
        ? Math.round((t20 - t80) / 0.6)
        : 0;
    }
    let peakIdx = minIdx;
    for (let i = minIdx + 1; i < samples.length; i++) {
      if (samples[i]!.raw > samples[peakIdx]!.raw) peakIdx = i;
    }
    const span = samples[peakIdx]!.raw - samples[minIdx]!.raw;
    if (span < 0.08) return 0;
    const low20 = samples[minIdx]!.raw + 0.2 * span;
    const high80 = samples[minIdx]!.raw + 0.8 * span;
    let t20: number | null = null;
    let t80: number | null = null;
    for (let i = minIdx; i <= peakIdx; i++) {
      const s = samples[i]!;
      if (t20 === null && s.raw >= low20) t20 = s.timeMs;
      if (t20 !== null && s.raw >= high80) {
        t80 = s.timeMs;
        break;
      }
    }
    return t20 !== null && t80 !== null && t80 > t20
      ? Math.round((t80 - t20) / 0.6)
      : 0;
  }

  // startEnd === 'bottom' (deadlift)
  let maxIdx = 1;
  for (let i = 2; i < samples.length; i++) {
    if (samples[i]!.raw > samples[maxIdx]!.raw) maxIdx = i;
  }
  let minBefore = 0;
  for (let i = 1; i < maxIdx; i++) {
    if (samples[i]!.raw < samples[minBefore]!.raw) minBefore = i;
  }
  if (direction === 'lift') {
    const span = samples[maxIdx]!.raw - samples[minBefore]!.raw;
    if (span < 0.08) return 0;
    const low20 = samples[minBefore]!.raw + 0.2 * span;
    const high80 = samples[minBefore]!.raw + 0.8 * span;
    let t20: number | null = null;
    let t80: number | null = null;
    for (let i = minBefore; i <= maxIdx; i++) {
      const s = samples[i]!;
      if (t20 === null && s.raw >= low20) t20 = s.timeMs;
      if (t20 !== null && s.raw >= high80) {
        t80 = s.timeMs;
        break;
      }
    }
    if (t20 === null || t80 === null || t80 - t20 < 150) return 0;
    return Math.round((t80 - t20) / 0.6);
  }
  let minAfter = maxIdx;
  for (let i = maxIdx + 1; i < samples.length; i++) {
    if (samples[i]!.raw < samples[minAfter]!.raw) minAfter = i;
  }
  const span = samples[maxIdx]!.raw - samples[minAfter]!.raw;
  if (span < 0.08) return 0;
  const high80 = samples[minAfter]!.raw + 0.8 * span;
  const low20 = samples[minAfter]!.raw + 0.2 * span;
  let t80: number | null = null;
  let t20: number | null = null;
  for (let i = maxIdx; i <= minAfter; i++) {
    const s = samples[i]!;
    if (t80 === null && s.raw <= high80) t80 = s.timeMs;
    if (t80 !== null && s.raw <= low20) {
      t20 = s.timeMs;
      break;
    }
  }
  if (t80 === null || t20 === null || t20 - t80 < 150) return 0;
  return Math.round((t20 - t80) / 0.6);
}

export function createFormEngine(options: FormEngineOptions) {
  const spec = FORM_EXERCISE_SPECS[options.exercise];
  const aspectRatio = options.aspectRatio ?? DEFAULT_ASPECT_RATIO;
  const disabledChecks = new Set<FormCheckId>(options.disabledChecks ?? []);
  const depthGoal: DepthGoal = options.depthGoal ?? 'usual';
  const wideStance = options.wideStance ?? false;

  const activeChecks: FormCheckId[] = FORM_CHECK_IDS.filter((id) => {
    const checkSpec = spec.checks[id];
    return (
      checkSpec !== undefined &&
      checkSpec.views.includes(options.view) &&
      !disabledChecks.has(id)
    );
  });

  const phaseTracker = createPhaseTracker(spec.startEnd);
  const cueSelector = createCueSelector(options.exercise, disabledChecks);

  let started = false;
  let bodyScale = 0;
  let cameraMoved = false;
  let firstFrameMs: number | null = null;
  let prevFrameMs: number | null = null;
  let stableAnkleMid: Point2D | null = null;
  let stableHipMid: Point2D | null = null;
  let stableScale: number | null = null;
  let cameraMovedStreak = 0;

  // Standing / floor baselines to cancel out phone tilt.
  const shoulderBaselines: number[] = [];
  const wristBaselines: number[] = [];
  const hipOffsetBaselines: number[] = [];
  const footBaselines: number[] = [];
  const standingHipHeights: number[] = [];
  const standingLockoutAngles: number[] = [];
  let leftStartYet = false;
  let deadliftLeftStanding = false;

  let liftOffGripWidth: number | null = null;
  let firstRepLiftSpeed: number | null = null;

  let firstRepsRef: FormReference | null = null;
  const firstRepsBuffer: FormRepResult[] = [];
  let referenceSource: ReferenceSource = selectReference(
    options.references,
    null
  ).source;

  let currentPhase: FormPhase = spec.startEnd;
  let currentHeight = spec.startEnd === 'top' ? 1 : 0;
  let prevHeight: number | null = null;
  let prevTimeMs: number | null = null;
  let lastStatuses: FormCheckStatus[] = activeChecks.map((id) => ({
    id,
    value: null,
    state: 'unclear',
  }));
  const clearlySeenChecks = new Set<FormCheckId>();
  const floorAnkleYSamples: number[] = [];

  let accum = emptyAccum();
  let processedCounterReps = 0;
  let waitingRepEndMs: number | null = null;
  let waitingTurnPrevHeight: number | null = null;
  const finishedReps: FormRepResult[] = [];
  const cues: FormCue[] = [];

  const updateWorst = (id: FormCheckId, value: number) => {
    const checkSpec = spec.checks[id];
    if (!checkSpec) return;
    const prev = accum.worstValues[id];
    if (prev === undefined) {
      accum.worstValues[id] = value;
      return;
    }
    accum.worstValues[id] =
      checkSpec.direction === 'high_off'
        ? Math.max(prev, value)
        : Math.min(prev, value);
  };

  const buildFirstRepsReference = (
    reps: readonly FormRepResult[]
  ): FormReference => {
    const checks: FormReference['checks'] = {};
    for (const id of activeChecks) {
      if (id === 'slowing') continue;
      const vals = reps
        .map((r) => (id === 'depth' ? r.depth : r.checks[id]))
        .filter((v): v is number => v !== undefined && v !== null);
      if (vals.length > 0) {
        const usual = medianValue(vals);
        checks[id] = { usual, spread: spreadValue(vals, usual) };
      }
    }
    const lowers = reps
      .map((r) => r.lowerMs)
      .filter((v): v is number => v !== null);
    const lifts = reps
      .map((r) => r.liftMs)
      .filter((v): v is number => v !== null);
    const lowerMs = lowers.length > 0 ? Math.round(medianValue(lowers)) : 1000;
    const liftMs = lifts.length > 0 ? Math.round(medianValue(lifts)) : 1000;
    return {
      version: 1,
      reps: reps.length,
      timing: lowerMs >= 50 && liftMs >= 50 ? { lowerMs, liftMs } : null,
      checks,
    };
  };

  const finalizeWaitingRep = (paused: boolean) => {
    const repNumber = finishedReps.length + 1;
    const ref = selectReference(options.references, firstRepsRef);
    referenceSource = ref.source;

    // Time every rep uniformly from the same raw-height samples.
    const rawLower = retroactivePhaseMs(
      accum.rawSamples,
      'lower',
      spec.startEnd
    );
    const rawLift = retroactivePhaseMs(accum.rawSamples, 'lift', spec.startEnd);
    const lowerDuration = rawLower >= MIN_VALID_PHASE_MS ? rawLower : null;
    const liftDuration = rawLift >= MIN_VALID_PHASE_MS ? rawLift : null;

    const liftSpeed = liftDuration !== null ? 1 / (liftDuration / 1000) : null;

    if (firstRepLiftSpeed === null && liftSpeed !== null && liftSpeed > 0) {
      firstRepLiftSpeed = liftSpeed;
    }
    const speedVsFirst =
      firstRepLiftSpeed !== null &&
      firstRepLiftSpeed > 0 &&
      liftSpeed !== null &&
      liftSpeed > 0
        ? liftSpeed / firstRepLiftSpeed
        : null;

    let depth: number | null = null;
    if (standingHipHeights.length > 0 && accum.minHipHeight !== null) {
      const standH = medianValue(standingHipHeights);
      if (standH > 0) {
        depth = Math.max(0, (standH - accum.minHipHeight) / standH);
      }
    }

    const endOffChecks: { id: FormCheckId; amount: number }[] = [];
    const latched = cueSelector.getRepOffChecks();
    const offSet = new Set<FormCheckId>(latched.off);
    const offAmounts: Partial<Record<FormCheckId, number>> = {
      ...latched.amounts,
    };

    if (activeChecks.includes('depth')) {
      clearlySeenChecks.add('depth');
      if (depthGoal === 'parallel' || depthGoal === 'deeper') {
        if (accum.maxHipKneeDiff !== null) {
          const target =
            depthGoal === 'deeper'
              ? DEEPER_HIP_KNEE_OFFSET
              : -PARALLEL_HIP_KNEE_TOLERANCE;
          if (accum.maxHipKneeDiff < target) {
            const amount = target - accum.maxHipKneeDiff;
            offSet.add('depth');
            offAmounts.depth = amount;
            endOffChecks.push({ id: 'depth', amount });
          }
        }
      } else if (depth !== null) {
        const depthSpec = spec.checks.depth;
        if (depthSpec) {
          const resolved = resolveCheckLimit(
            'depth',
            depthSpec,
            ref,
            wideStance
          );
          if (resolved) {
            const res = isValueOff(depth, resolved.limit, depthSpec.direction);
            if (res.off) {
              offSet.add('depth');
              offAmounts.depth = res.amount;
              endOffChecks.push({ id: 'depth', amount: res.amount });
            }
          }
        }
      }
    }

    if (activeChecks.includes('straight') && accum.lockoutAngle !== null) {
      const straightSpec = spec.checks.straight;
      if (straightSpec) {
        const resolved = resolveCheckLimit(
          'straight',
          straightSpec,
          ref,
          wideStance
        );
        if (resolved) {
          const limit =
            ref.source === 'none' && standingLockoutAngles.length > 0
              ? medianValue(standingLockoutAngles) - 15
              : resolved.limit;
          const res = isValueOff(
            accum.lockoutAngle,
            limit,
            straightSpec.direction
          );
          if (res.off) {
            offSet.add('straight');
            offAmounts.straight = res.amount;
            endOffChecks.push({ id: 'straight', amount: res.amount });
          }
        }
      }
    }

    if (
      activeChecks.includes('slowing') &&
      repNumber >= 2 &&
      speedVsFirst !== null
    ) {
      clearlySeenChecks.add('slowing');
      const slowSpec = spec.checks.slowing;
      if (slowSpec) {
        const resolved = resolveCheckLimit(
          'slowing',
          slowSpec,
          ref,
          wideStance
        );
        if (resolved) {
          const res = isValueOff(
            speedVsFirst,
            resolved.limit,
            slowSpec.direction
          );
          if (res.off) {
            offSet.add('slowing');
            offAmounts.slowing = res.amount;
            endOffChecks.push({ id: 'slowing', amount: res.amount });
          }
        }
      }
    }

    const repResult: FormRepResult = {
      rep: repNumber,
      lowerMs: lowerDuration,
      liftMs: liftDuration,
      liftSpeed,
      depth,
      speedVsFirst,
      checks: {
        ...accum.worstValues,
        ...(accum.lockoutAngle !== null
          ? { straight: accum.lockoutAngle }
          : {}),
      },
      off: FORM_CHECK_IDS.filter((id) => offSet.has(id)),
      offAmounts,
    };

    finishedReps.push(repResult);

    // Only learn personal limits from clean ("good") reps.
    if (
      selectReference(options.references, null).source === 'none' &&
      firstRepsRef === null &&
      repResult.off.length === 0
    ) {
      firstRepsBuffer.push(repResult);
      if (firstRepsBuffer.length >= FIRST_REPS_COUNT) {
        firstRepsRef = buildFirstRepsReference(firstRepsBuffer);
        referenceSource = 'first_reps';
      }
    }

    const cue = cueSelector.finalizeRep(repNumber, endOffChecks, paused);
    if (cue && !cues.some((c) => c.rep === cue.rep && c.id === cue.id)) {
      cues.push(cue);
    }

    accum = emptyAccum();
    waitingRepEndMs = null;
    waitingTurnPrevHeight = null;
  };

  return {
    update(frame: PoseFrame, counter: RepCounterSnapshot): FormSnapshot {
      const timeMs = frame.timeMs;

      if (!started) {
        if (counter.state !== 'counting') {
          return {
            phase: currentPhase,
            height: currentHeight,
            checks: lastStatuses,
            latestCue: null,
            finishedReps: [],
            referenceSource,
            cameraMoved: false,
          };
        }
        started = true;
        firstFrameMs = timeMs;
      }

      if (counter.state === 'paused') {
        prevFrameMs = null;
        stableAnkleMid = null;
        stableHipMid = null;
        stableScale = null;
        cameraMovedStreak = 0;
        lastStatuses = activeChecks.map((id) => ({
          id,
          value: null,
          state: 'unclear',
        }));
        return {
          phase: currentPhase,
          height: currentHeight,
          checks: lastStatuses,
          latestCue: cueSelector.getLatestCue(),
          finishedReps: [...finishedReps],
          referenceSource,
          cameraMoved,
        };
      }

      // 1. Scale and camera-moved detection.
      const frameScale = readShoulderAnkleHeight(frame, aspectRatio);
      if (frameScale !== null) {
        bodyScale = Math.max(bodyScale, frameScale);
      }

      const ankleMid = readAnkleMid(frame, aspectRatio);
      const hipMid = readHipMid(frame, aspectRatio);
      if (
        !cameraMoved &&
        hasPerson(frame) &&
        counter.pauseReason !== 'person_changed' &&
        firstFrameMs !== null &&
        timeMs - firstFrameMs > 500 &&
        prevFrameMs !== null &&
        timeMs - prevFrameMs <= CAMERA_FRAME_WINDOW_MS &&
        bodyScale > 0
      ) {
        const ankleShift =
          stableAnkleMid !== null && ankleMid !== null
            ? Math.hypot(
                ankleMid.x - stableAnkleMid.x,
                ankleMid.y - stableAnkleMid.y
              ) / bodyScale
            : 0;
        const hipShift =
          stableHipMid !== null && hipMid !== null
            ? Math.hypot(hipMid.x - stableHipMid.x, hipMid.y - stableHipMid.y) /
              bodyScale
            : 0;
        const scaleRatio =
          stableScale !== null && frameScale !== null
            ? Math.max(frameScale / stableScale, stableScale / frameScale)
            : 1;

        const multiPointShift =
          ankleShift > CAMERA_ANKLE_JUMP_SCALE &&
          hipShift > CAMERA_HIP_JUMP_SCALE;
        const scaleJump = scaleRatio > CAMERA_SCALE_RATIO;

        if (multiPointShift || scaleJump) {
          cameraMovedStreak += 1;
          if (cameraMovedStreak >= CAMERA_STREAK_FRAMES) {
            cameraMoved = true;
          }
        } else {
          cameraMovedStreak = 0;
          if (ankleMid !== null) stableAnkleMid = ankleMid;
          if (hipMid !== null) stableHipMid = hipMid;
          if (frameScale !== null) stableScale = frameScale;
        }
      } else {
        cameraMovedStreak = 0;
        if (ankleMid !== null) stableAnkleMid = ankleMid;
        if (hipMid !== null) stableHipMid = hipMid;
        if (frameScale !== null) stableScale = frameScale;
      }
      prevFrameMs = timeMs;

      // 2. Height and phase.
      const ankleMidNow = readAnkleMid(frame, aspectRatio);
      if (
        ankleMidNow !== null &&
        (floorAnkleYSamples.length < 5 ||
          (spec.startEnd === 'bottom'
            ? currentHeight < 0.35
            : currentHeight > 0.7))
      ) {
        floorAnkleYSamples.push(ankleMidNow.y);
        if (floorAnkleYSamples.length > 30) floorAnkleYSamples.shift();
      }
      const floorAnkleY =
        floorAnkleYSamples.length >= 3 ? medianValue(floorAnkleYSamples) : null;

      const raw = readRawHeight(
        frame,
        spec.heightSource,
        bodyScale,
        aspectRatio,
        floorAnkleY
      );
      if (raw !== null) {
        accum.rawSamples.push({ timeMs, raw: raw.height });
        if (accum.rawSamples.length > 300) accum.rawSamples.shift();

        const phaseSample = phaseTracker.update(timeMs, raw.height);
        currentPhase = phaseSample.phase;
        currentHeight = phaseSample.height;

        if (raw.hipHeight !== null) {
          if (currentPhase === 'top' || !phaseSample.ready) {
            standingHipHeights.push(raw.hipHeight);
            if (standingHipHeights.length > 30) standingHipHeights.shift();
          }
          accum.minHipHeight =
            accum.minHipHeight === null
              ? raw.hipHeight
              : Math.min(accum.minHipHeight, raw.hipHeight);
        }

        const kneeMid = readKneeMid(frame, aspectRatio);
        if (hipMid && kneeMid && bodyScale > 0) {
          const diff = (hipMid.y - kneeMid.y) / bodyScale;
          accum.maxHipKneeDiff =
            accum.maxHipKneeDiff === null
              ? diff
              : Math.max(accum.maxHipKneeDiff, diff);
        }

        // Track 80% <-> 20% crossing times for lower/lift speed without pauses.
        if (
          accum.lowerStartMs === null &&
          currentPhase === 'lower' &&
          currentHeight < 0.85
        ) {
          accum.lowerStartMs = prevTimeMs ?? timeMs;
        }
        if (prevHeight !== null && prevTimeMs !== null) {
          if (prevHeight >= 0.8 && currentHeight < 0.8) {
            accum.lowerStartMs = timeMs;
          }
          if (
            prevHeight > 0.2 &&
            currentHeight <= 0.2 &&
            accum.lowerStartMs !== null
          ) {
            accum.lowerEndMs = timeMs;
          }
          if (prevHeight <= 0.2 && currentHeight > 0.2) {
            accum.liftStartMs = timeMs;
          }
          if (
            prevHeight < 0.8 &&
            currentHeight >= 0.8 &&
            accum.liftStartMs !== null
          ) {
            accum.liftEndMs = timeMs;
          }
        }
        prevHeight = currentHeight;
        prevTimeMs = timeMs;
      }

      if (cameraMoved) {
        lastStatuses = activeChecks.map((id) => ({
          id,
          value: null,
          state: 'unclear',
        }));
        return {
          phase: currentPhase,
          height: currentHeight,
          checks: lastStatuses,
          latestCue: cueSelector.getLatestCue(),
          finishedReps: [...finishedReps],
          referenceSource,
          cameraMoved: true,
        };
      }

      // 3. Standing / floor baselines & deadlift grip tracking.
      const shoulderTilt = readShoulderTilt(frame, aspectRatio);
      const wristInfo = readWristTilt(frame, aspectRatio);
      const hipOffset = readHipOffset(frame, bodyScale, aspectRatio);
      const footAngle = readFootAngle(
        frame,
        aspectRatio,
        floorAnkleY,
        bodyScale
      );
      const trunkRatio = readShoulderTrunkRatio(frame, aspectRatio);
      const frontTurned =
        trunkRatio !== null && trunkRatio < FRONT_TURNED_RATIO;
      const standingLockout = readLockoutAngle(frame, aspectRatio);

      if (currentPhase !== 'top') {
        leftStartYet = true;
      } else if (
        !leftStartYet &&
        finishedReps.length === 0 &&
        standingLockout !== null
      ) {
        standingLockoutAngles.push(standingLockout);
        if (standingLockoutAngles.length > 30) standingLockoutAngles.shift();
      }

      if (options.exercise === 'squat') {
        if (currentPhase === 'top') {
          if (shoulderTilt !== null) {
            shoulderBaselines.push(shoulderTilt);
            if (shoulderBaselines.length > 30) shoulderBaselines.shift();
          }
          if (hipOffset !== null) {
            hipOffsetBaselines.push(hipOffset);
            if (hipOffsetBaselines.length > 30) hipOffsetBaselines.shift();
          }
          if (footAngle !== null) {
            footBaselines.push(footAngle);
            if (footBaselines.length > 30) footBaselines.shift();
          }
        }
      } else {
        // Deadlift: hands baseline from bar on the floor; body baselines from standing before first lift.
        if (currentPhase === 'bottom') {
          liftOffGripWidth = null;
          deadliftLeftStanding = true;
          if (wristInfo !== null) {
            wristBaselines.push(wristInfo.tiltDeg);
            if (wristBaselines.length > 30) wristBaselines.shift();
          }
        } else {
          if (liftOffGripWidth === null && wristInfo !== null) {
            liftOffGripWidth = wristInfo.gripWidth;
          }
          if (
            !deadliftLeftStanding &&
            finishedReps.length === 0 &&
            currentPhase === 'top'
          ) {
            if (shoulderTilt !== null) {
              shoulderBaselines.push(shoulderTilt);
              if (shoulderBaselines.length > 30) shoulderBaselines.shift();
            }
            if (hipOffset !== null) {
              hipOffsetBaselines.push(hipOffset);
              if (hipOffsetBaselines.length > 30) hipOffsetBaselines.shift();
            }
          }
        }
      }

      // 4. Evaluate active checks.
      const ref = selectReference(options.references, firstRepsRef);
      referenceSource = ref.source;

      const inActiveWindow =
        options.exercise === 'squat'
          ? currentPhase !== 'top'
          : currentPhase !== 'bottom';

      const amounts = new Map<FormCheckId, number>();
      const statuses: FormCheckStatus[] = [];

      for (const id of activeChecks) {
        const checkSpec = spec.checks[id]!;
        let value: number | null = null;
        let state: CheckState = 'ok';

        if (id === 'hands') {
          if (frontTurned || !wristInfo || wristBaselines.length === 0) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            const holdingBar =
              liftOffGripWidth !== null &&
              Math.abs(wristInfo.gripWidth - liftOffGripWidth) /
                liftOffGripWidth <=
                0.25;
            if (inActiveWindow && holdingBar) {
              const baseline = medianValue(wristBaselines);
              value = Math.abs(wristInfo.tiltDeg - baseline);
            }
          }
        } else if (id === 'shoulders') {
          if (
            frontTurned ||
            shoulderTilt === null ||
            shoulderBaselines.length === 0
          ) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            if (inActiveWindow) {
              const baseline = medianValue(shoulderBaselines);
              value = Math.abs(shoulderTilt - baseline);
            }
          }
        } else if (id === 'hips') {
          if (
            frontTurned ||
            hipOffset === null ||
            hipOffsetBaselines.length === 0
          ) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            if (inActiveWindow) {
              const baseline = medianValue(hipOffsetBaselines);
              value = Math.abs(hipOffset - baseline);
            }
          }
        } else if (id === 'knees') {
          const ratio = readKneeRatio(frame, bodyScale, aspectRatio);
          if (ratio === null) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            if (inActiveWindow && currentHeight < 0.7) {
              value = ratio;
            }
          }
        } else if (id === 'lean') {
          const lean = readTrunkLean(frame, aspectRatio);
          if (lean === null) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            if (inActiveWindow) {
              value = lean;
            }
          }
        } else if (id === 'heels') {
          if (footAngle === null) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            if (inActiveWindow && footBaselines.length > 0) {
              const baseline = medianValue(footBaselines);
              value = Math.abs(footAngle - baseline);
            }
          }
        } else if (id === 'straight') {
          const lockout = readLockoutAngle(
            frame,
            aspectRatio,
            floorAnkleY,
            bodyScale
          );
          if (lockout === null) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            value = lockout;
            if (currentHeight < 0.5 && spec.startEnd === 'top') {
              accum.lockoutAngle = null;
            } else if (currentHeight > 0.75 && currentPhase !== 'lower') {
              accum.lockoutAngle =
                accum.lockoutAngle === null
                  ? lockout
                  : Math.max(accum.lockoutAngle, lockout);
            }
          }
        } else if (id === 'depth') {
          if (raw === null || raw.hipHeight === null) {
            state = 'unclear';
          } else {
            clearlySeenChecks.add(id);
            const standH =
              standingHipHeights.length > 0
                ? medianValue(standingHipHeights)
                : raw.hipHeight;
            value =
              standH > 0 ? Math.max(0, (standH - raw.hipHeight) / standH) : 0;
          }
        } else if (id === 'slowing') {
          const last = finishedReps.at(-1);
          if (last && last.speedVsFirst !== null) {
            clearlySeenChecks.add(id);
            value = last.speedVsFirst;
          } else {
            state = 'ok';
          }
        }

        if (value !== null && state !== 'unclear') {
          if (checkSpec.timing === 'live') {
            updateWorst(id, value);
            const resolved = resolveCheckLimit(id, checkSpec, ref, wideStance);
            if (resolved) {
              const check = isValueOff(
                value,
                resolved.limit,
                checkSpec.direction
              );
              if (check.off) {
                state = 'off';
                amounts.set(id, check.amount);
              }
            }
          }
        }

        statuses.push({ id, value, state });
      }

      lastStatuses = statuses;
      const liveCue = cueSelector.updateLive(timeMs, statuses, amounts, false);
      if (
        liveCue &&
        !cues.some((c) => c.rep === liveCue.rep && c.id === liveCue.id)
      ) {
        cues.push(liveCue);
      }

      // 5. Handle counter reps & settling window.
      if (counter.reps.length > processedCounterReps) {
        if (waitingRepEndMs !== null) {
          finalizeWaitingRep(false);
        }
        processedCounterReps = counter.reps.length;
        waitingRepEndMs = counter.reps[processedCounterReps - 1]!.endMs;
        waitingTurnPrevHeight = currentHeight;
      }

      if (waitingRepEndMs !== null) {
        const turnedRound =
          waitingTurnPrevHeight !== null &&
          (spec.startEnd === 'top'
            ? currentHeight < waitingTurnPrevHeight - 0.05
            : currentHeight > waitingTurnPrevHeight + 0.05);
        waitingTurnPrevHeight =
          spec.startEnd === 'top'
            ? Math.max(waitingTurnPrevHeight ?? currentHeight, currentHeight)
            : Math.min(waitingTurnPrevHeight ?? currentHeight, currentHeight);
        const timedOut = timeMs - waitingRepEndMs >= SETTLE_WAIT_MS;
        if (turnedRound || timedOut) {
          finalizeWaitingRep(false);
        }
      }

      return {
        phase: currentPhase,
        height: currentHeight,
        checks: lastStatuses,
        latestCue: cueSelector.getLatestCue(),
        finishedReps: [...finishedReps],
        referenceSource,
        cameraMoved: false,
      };
    },

    finish(): FormSetResult {
      if (waitingRepEndMs !== null) {
        finalizeWaitingRep(false);
      }
      return {
        exercise: options.exercise,
        view: options.view,
        referenceSource,
        cameraMoved,
        reps: [...finishedReps],
        cues: [...cues],
        summary: buildFormSummary(
          finishedReps,
          activeChecks,
          clearlySeenChecks
        ),
      };
    },
  };
}
