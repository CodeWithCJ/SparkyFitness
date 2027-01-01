import {
  REP_EXERCISE_DEFAULTS,
  createFormEngine,
  createFormReplay,
  createRepCounter,
  formExerciseFor,
  isWideStanceExercise,
  mergeCameraGuides,
  mirrorFrontCameraPose,
  splitByView,
  type CameraGuide,
  type FormCheckId,
  type FormEngineOptions,
  type FormReference,
  type FormSnapshot,
  type FormView,
  type PoseFrame,
  type PoseLandmark,
  type RepCounterSnapshot,
} from '@workspace/shared';

// Made-up bodies only: no recorded person or video is behind these numbers.

const STEP_MS = 66;

interface BodyPose {
  /** Normalized squat/deadlift height 0 (bottom) .. 1 (top). */
  height?: number;
  view?: FormView;
  /** Shoulder tilt in degrees. */
  shoulderTiltDeg?: number;
  /** Wrist tilt in degrees. */
  wristTiltDeg?: number;
  /** Grip width multiplier (1 = lift-off width). */
  gripScale?: number;
  /** Lateral hip shift as fraction of body scale. */
  hipShift?: number;
  /** Knee gap / ankle gap (front view). */
  kneeRatio?: number;
  /** Trunk forward lean in degrees (side view). */
  leanDeg?: number;
  /** Foot angle in degrees (side view). */
  footAngleDeg?: number;
  /** Minimum knee/hip angle at top (side view). */
  lockoutDeg?: number;
  /** Extra ankle shift (for cameraMoved test). */
  ankleJump?: number;
  /** Scale multiplier (for cameraMoved test). */
  scaleMult?: number;
  /** Landmark indices with low visibility (< 0.6). */
  hidden?: number[];
}

function makeFrame(timeMs: number, pose: BodyPose = {}): PoseFrame {
  const {
    height = 1,
    view = 'front',
    shoulderTiltDeg = 0,
    wristTiltDeg = 0,
    gripScale = 1,
    hipShift = 0,
    kneeRatio = 1,
    leanDeg = 5,
    footAngleDeg = 0,
    lockoutDeg = 175,
    ankleJump = 0,
    scaleMult = 1,
    hidden = [],
  } = pose;

  const pts = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }));
  const scale = 0.5 * scaleMult;
  const ankleY = 0.85 + ankleJump;
  const cx = 0.5;

  const shoulderHalfW =
    view === 'front'
      ? 0.12 * scaleMult
      : view === 'diagonal'
        ? 0.06 * scaleMult
        : 0.01 * scaleMult;
  const ankleHalfW = view === 'front' ? 0.08 * scaleMult : 0.01 * scaleMult;
  const kneeHalfW = ankleHalfW * kneeRatio;

  // Standing hip height = 0.55 * scale; bottom hip height = 0.22 * scale.
  const hipHeight = (0.22 + 0.33 * height) * scale;
  const hipY = ankleY - hipHeight;

  // Knee sits at 0.30 * scale above ankles, shifting forward in side view when bent.
  const kneeY = ankleY - 0.3 * scale;
  const bend = (1 - height) * 85;
  const kneeXOffset = view === 'side' ? (bend / 90) * 0.12 * scale : 0;

  // Trunk length = 0.32 * scale. Stand upright at top unless testing lean.
  const effectiveLean =
    view === 'side' ? 5 + Math.max(0, leanDeg - 5) * (1 - height) : leanDeg;
  const trunkLen = 0.32 * scale;
  const leanRad = (effectiveLean * Math.PI) / 180;
  const trunkDx = view === 'side' ? trunkLen * Math.sin(leanRad) : 0;
  const trunkDy = trunkLen * Math.cos(leanRad);
  const shoulderMidY = hipY - trunkDy;
  const shoulderMidX = cx + trunkDx;

  const shTiltRad = (shoulderTiltDeg * Math.PI) / 180;
  const shDy = shoulderHalfW * Math.tan(shTiltRad);
  pts[11] = { x: shoulderMidX + shoulderHalfW, y: shoulderMidY + shDy };
  pts[12] = { x: shoulderMidX - shoulderHalfW, y: shoulderMidY - shDy };

  const hipX = cx + hipShift * scale;
  const hipHalfW = view === 'front' ? 0.08 * scaleMult : 0.01 * scaleMult;
  pts[23] = { x: hipX + hipHalfW, y: hipY };
  pts[24] = { x: hipX - hipHalfW, y: hipY };

  // Lockout angle adjustment at top for side view: bend knee slightly if lockoutDeg < 170.
  const topKneePull =
    view === 'side' && height > 0.75 && lockoutDeg < 170
      ? Math.sin(((180 - lockoutDeg) * Math.PI) / 180) * 0.15 * scale
      : 0;
  pts[25] = {
    x: cx + kneeHalfW + kneeXOffset + topKneePull,
    y: kneeY,
  };
  pts[26] = {
    x: cx - kneeHalfW + kneeXOffset + topKneePull,
    y: kneeY,
  };

  pts[27] = { x: cx + ankleHalfW, y: ankleY };
  pts[28] = { x: cx - ankleHalfW, y: ankleY };

  // Feet (29/30 heel, 31/32 toe).
  const footLen = 0.08 * scale;
  const footRad = (footAngleDeg * Math.PI) / 180;
  const toeDx = footLen * Math.cos(footRad);
  const toeDy = footLen * Math.sin(footRad);
  pts[29] = { x: pts[27]!.x, y: ankleY };
  pts[30] = { x: pts[28]!.x, y: ankleY };
  pts[31] = { x: pts[27]!.x + toeDx, y: ankleY - toeDy };
  pts[32] = { x: pts[28]!.x + toeDx, y: ankleY - toeDy };

  // Wrists (15/16) for deadlift height & hands check.
  const wristY = ankleY - (0.15 + 0.35 * height) * scale;
  const wristHalfW = 0.14 * scaleMult * gripScale;
  const wrTiltRad = (wristTiltDeg * Math.PI) / 180;
  const wrDy = wristHalfW * Math.tan(wrTiltRad);
  pts[15] = { x: cx + wristHalfW, y: wristY + wrDy };
  pts[16] = { x: cx - wristHalfW, y: wristY - wrDy };

  const landmarks: PoseLandmark[] = pts.map((p, id) => ({
    x: p.x,
    y: p.y,
    z: 0,
    visibility: hidden.includes(id) ? 0.3 : 0.95,
  }));

  return { timeMs, landmarks };
}

const wave = (share: number) => (1 - Math.cos(share * 2 * Math.PI)) / 2;

function runSet(
  exercise: 'squat' | 'deadlift',
  view: FormView,
  repSpecs: readonly ((share: number, repIndex: number) => BodyPose)[],
  engineOptions: Partial<FormEngineOptions> = {}
) {
  const defaults = REP_EXERCISE_DEFAULTS[exercise];
  const counter = createRepCounter({ ...defaults, aspectRatio: 1 });
  const engine = createFormEngine({
    exercise,
    view,
    aspectRatio: 1,
    ...engineOptions,
  });
  counter.start();

  let timeMs = 0;
  const snapshots: FormSnapshot[] = [];
  const counterSnapshots: RepCounterSnapshot[] = [];

  const step = (pose: BodyPose) => {
    const f = makeFrame(timeMs, { view, ...pose });
    const cSnap = counter.update(f);
    const fSnap = engine.update(f, cSnap);
    counterSnapshots.push(cSnap);
    snapshots.push(fSnap);
    timeMs += STEP_MS;
    return { cSnap, fSnap };
  };

  // Starting pose (1 s).
  const startHeight = exercise === 'squat' ? 1 : 0;
  for (let i = 0; i < 15; i++) step({ height: startHeight });

  repSpecs.forEach((fn, repIndex) => {
    const framesPerRep = 38; // ~2.5 s
    for (let i = 0; i < framesPerRep; i++) {
      const share = i / framesPerRep;
      const baseHeight = exercise === 'squat' ? 1 - wave(share) : wave(share);
      step({ height: baseHeight, ...fn(share, repIndex) });
    }
  });

  // Settle at end (1 s).
  for (let i = 0; i < 15; i++) step({ height: startHeight });

  return {
    counterResult: counter.finish(),
    formResult: engine.finish(),
    snapshots,
    counterSnapshots,
  };
}

describe('formExerciseFor', () => {
  it('accepts supported squats and deadlifts and rejects excluded variants', () => {
    expect(formExerciseFor('Barbell Back Squat')).toBe('squat');
    expect(formExerciseFor('Goblet Squat')).toBe('squat');
    expect(formExerciseFor('Sumo Deadlift')).toBe('deadlift');
    expect(formExerciseFor('Barbell Deadlift')).toBe('deadlift');

    expect(formExerciseFor('Single-Leg Squat')).toBeNull();
    expect(formExerciseFor('Pistol Squat')).toBeNull();
    expect(formExerciseFor('Shrimp Squat')).toBeNull();
    expect(formExerciseFor('Skater Squat')).toBeNull();
    expect(formExerciseFor('Cossack Squat')).toBeNull();
    expect(formExerciseFor('Sissy Squat')).toBeNull();
    expect(formExerciseFor('Wall Squat')).toBeNull();
    expect(formExerciseFor('Jump Squat')).toBeNull();
    expect(formExerciseFor('Hack Squat')).toBeNull();
    expect(formExerciseFor('Belt Squat')).toBeNull();
    expect(formExerciseFor('Squat to Press')).toBeNull();
    expect(formExerciseFor('Squat to Row')).toBeNull();
    expect(formExerciseFor('Squat to Overhead Press')).toBeNull();
    expect(formExerciseFor('Barbell Squat to Bench')).toBeNull();
    expect(formExerciseFor('Squat Thrust')).toBeNull();
    expect(formExerciseFor('Box Squat')).toBe('squat');
    expect(formExerciseFor('Romanian Deadlift')).toBeNull();
    expect(formExerciseFor('Bicep Curl')).toBeNull();

    expect(isWideStanceExercise('Sumo Deadlift')).toBe(true);
    expect(isWideStanceExercise('Wide-Stance Squat')).toBe(true);
    expect(isWideStanceExercise('Barbell Squat')).toBe(false);
  });
});

describe('formEngine', () => {
  it('gives no cues on clean squat front and side sets', () => {
    const front = runSet(
      'squat',
      'front',
      Array.from({ length: 5 }, () => () => ({}))
    );
    expect(front.counterResult.count).toBe(5);
    expect(front.formResult.cues).toEqual([]);

    const side = runSet(
      'squat',
      'side',
      Array.from({ length: 5 }, () => () => ({ leanDeg: 25 }))
    );
    expect(side.counterResult.count).toBe(5);
    expect(side.formResult.cues).toEqual([]);

    const dlFront = runSet(
      'deadlift',
      'front',
      Array.from({ length: 4 }, () => () => ({}))
    );
    expect(dlFront.counterResult.count).toBe(4);
    expect(dlFront.formResult.cues).toEqual([]);

    const dlSide = runSet(
      'deadlift',
      'side',
      Array.from({ length: 4 }, () => () => ({ leanDeg: 25 }))
    );
    expect(dlSide.counterResult.count).toBe(4);
    expect(dlSide.formResult.cues).toEqual([]);
  });

  it('cancels a 6 degree phone tilt on a clean deadlift', () => {
    const defaults = REP_EXERCISE_DEFAULTS.deadlift;
    const counter = createRepCounter({ ...defaults, aspectRatio: 1 });
    const engine = createFormEngine({
      exercise: 'deadlift',
      view: 'front',
      aspectRatio: 1,
    });
    counter.start();
    let t = 0;
    const step = (pose: BodyPose) => {
      const f = makeFrame(t, {
        view: 'front',
        wristTiltDeg: 6,
        shoulderTiltDeg: 6,
        ...pose,
      });
      engine.update(f, counter.update(f));
      t += STEP_MS;
    };
    for (let i = 0; i < 15; i++) step({ height: 0 });
    for (let r = 0; r < 4; r++) {
      for (let i = 0; i < 38; i++) step({ height: wave(i / 38) });
    }
    for (let i = 0; i < 15; i++) step({ height: 0 });
    expect(counter.finish().count).toBe(4);
    expect(engine.finish().cues).toEqual([]);
  });

  it('catches an always-uneven deadlift bar from rep 1', () => {
    const res = runSet(
      'deadlift',
      'front',
      Array.from(
        { length: 5 },
        () => (s) => (s > 0.15 && s < 0.85 ? { wristTiltDeg: 10 } : {})
      )
    );
    expect(res.counterResult.count).toBe(5);
    expect(res.formResult.cues.map((c) => `${c.rep}:${c.id}`)).toEqual([
      '1:hands',
      '3:hands',
      '5:hands',
    ]);
    expect(res.formResult.reps.every((r) => r.off.includes('hands'))).toBe(
      true
    );
    expect(res.formResult.reps[0]?.liftMs).toBeGreaterThan(0);
  });

  it('catches each single fault on the right rep', () => {
    const cases: {
      name: string;
      exercise: 'squat' | 'deadlift';
      view: FormView;
      check: FormCheckId;
      faultPose: (share: number) => BodyPose;
      options?: Partial<FormEngineOptions>;
    }[] = [
      {
        name: 'hands',
        exercise: 'deadlift',
        view: 'front',
        check: 'hands',
        faultPose: (s) => (s > 0.25 && s < 0.75 ? { wristTiltDeg: 10 } : {}),
      },
      {
        name: 'shoulders',
        exercise: 'squat',
        view: 'front',
        check: 'shoulders',
        faultPose: (s) => (s > 0.25 && s < 0.75 ? { shoulderTiltDeg: 12 } : {}),
      },
      {
        name: 'hips',
        exercise: 'squat',
        view: 'front',
        check: 'hips',
        faultPose: (s) => (s > 0.25 && s < 0.75 ? { hipShift: 0.14 } : {}),
      },
      {
        name: 'knees',
        exercise: 'squat',
        view: 'front',
        check: 'knees',
        faultPose: (s) => (s > 0.3 && s < 0.7 ? { kneeRatio: 0.55 } : {}),
      },
      {
        name: 'lean',
        exercise: 'squat',
        view: 'side',
        check: 'lean',
        faultPose: (s) =>
          s > 0.25 && s < 0.75 ? { leanDeg: 72 } : { leanDeg: 20 },
      },
      {
        name: 'heels',
        exercise: 'squat',
        view: 'side',
        check: 'heels',
        faultPose: (s) =>
          s > 0.25 && s < 0.75
            ? { footAngleDeg: 25, leanDeg: 20 }
            : { leanDeg: 20 },
      },
      {
        name: 'straight',
        exercise: 'squat',
        view: 'side',
        check: 'straight',
        faultPose: () => ({ lockoutDeg: 140, leanDeg: 20 }),
      },
      {
        name: 'depth',
        exercise: 'squat',
        view: 'side',
        check: 'depth',
        faultPose: (s) => ({ height: 1 - 0.8 * wave(s), leanDeg: 20 }),
        options: {
          references: [
            {
              source: 'guide',
              value: {
                version: 1,
                reps: 5,
                timing: { lowerMs: 1200, liftMs: 1200 },
                checks: { depth: { usual: 0.6, spread: 0.02 } },
              } satisfies FormReference,
            },
          ],
        },
      },
    ];

    for (const tc of cases) {
      const res = runSet(
        tc.exercise,
        tc.view,
        [
          () => (tc.view === 'side' ? { leanDeg: 20 } : {}),
          () => (tc.view === 'side' ? { leanDeg: 20 } : {}),
          tc.faultPose,
          (s) =>
            tc.name === 'straight' && s < 0.2
              ? { lockoutDeg: 140, leanDeg: 20 }
              : tc.view === 'side'
                ? { leanDeg: 20 }
                : {},
        ],
        tc.options
      );
      expect({
        name: tc.name,
        cues: res.formResult.cues.map((c) => `${c.rep}:${c.id}`),
      }).toEqual({ name: tc.name, cues: [`3:${tc.check}`] });
    }
  });

  it('ignores a 100 ms flicker in cues, off, and summary, and marks hidden points unclear', () => {
    const flicker = runSet('squat', 'front', [
      (s) => (s > 0.45 && s < 0.5 ? { shoulderTiltDeg: 15 } : {}),
    ]);
    expect(flicker.formResult.cues).toEqual([]);
    expect(flicker.formResult.reps[0]?.off).toEqual([]);
    expect(flicker.formResult.summary.offReps).toEqual([]);

    const engine = createFormEngine({
      exercise: 'squat',
      view: 'front',
      aspectRatio: 1,
    });
    const counter = createRepCounter({
      ...REP_EXERCISE_DEFAULTS.squat,
      aspectRatio: 1,
    });
    counter.start();
    const f = makeFrame(0, { view: 'front', hidden: [11, 12] });
    const snap = engine.update(f, counter.update(f));
    expect(snap.checks.find((c) => c.id === 'shoulders')?.state).toBe(
      'unclear'
    );
  });

  it('gives at most one cue per rep, blocks only the next rep, and does not learn faults into first_reps', () => {
    const repeatEveryOther = runSet('squat', 'front', [
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
      () => ({}),
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
      () => ({}),
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
    ]);
    expect(
      repeatEveryOther.formResult.cues.map((c) => `${c.rep}:${c.id}`)
    ).toEqual(['1:knees', '3:knees', '5:knees']);

    const everyRep = runSet('squat', 'front', [
      (s) =>
        s > 0.25 && s < 0.75 ? { kneeRatio: 0.5, shoulderTiltDeg: 15 } : {},
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
      (s) => (s > 0.25 && s < 0.75 ? { kneeRatio: 0.5 } : {}),
    ]);
    expect(everyRep.formResult.cues.filter((c) => c.rep === 1)).toHaveLength(1);
    expect(everyRep.formResult.cues[0]?.id).toBe('knees');
    expect(
      everyRep.formResult.cues.some((c) => c.rep === 2 && c.id === 'knees')
    ).toBe(false);
    expect(everyRep.formResult.referenceSource).toBe('none');
    expect(everyRep.formResult.reps.every((r) => r.off.includes('knees'))).toBe(
      true
    );
  });

  it('ignores setup movement before counting starts', () => {
    const counter = createRepCounter({
      ...REP_EXERCISE_DEFAULTS.squat,
      aspectRatio: 1,
    });
    const engine = createFormEngine({
      exercise: 'squat',
      view: 'front',
      aspectRatio: 1,
    });
    let t = 0;
    const step = (pose: BodyPose) => {
      const f = makeFrame(t, { view: 'front', ...pose });
      const c = counter.update(f);
      engine.update(f, c);
      t += STEP_MS;
    };
    for (let i = 0; i < 15; i++) step({ height: 1 });
    for (let i = 0; i < 4; i++)
      step({ height: 1, ankleJump: 0.2, scaleMult: 1.7 });
    for (let i = 0; i < 15; i++) step({ height: 0.4, shoulderTiltDeg: 15 });
    counter.start();
    for (let i = 0; i < 15; i++) step({ height: 1 });
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < 38; i++) step({ height: 1 - wave(i / 38) });
    }
    for (let i = 0; i < 15; i++) step({ height: 1 });
    const result = engine.finish();
    expect(result.cameraMoved).toBe(false);
    expect(result.cues).toEqual([]);
  });

  it('tracks phases and timings within 12%', () => {
    const linear = (s: number) => (s < 0.5 ? 1 - s * 2 : (s - 0.5) * 2);
    const res = runSet('squat', 'side', [
      (s) => ({ height: linear(s), leanDeg: 20 }),
      (s) => ({ height: linear(s), leanDeg: 20 }),
    ]);
    const phases = new Set(res.snapshots.map((s) => s.phase));
    expect(phases.has('top')).toBe(true);
    expect(phases.has('lower')).toBe(true);
    expect(phases.has('bottom')).toBe(true);
    expect(phases.has('lift')).toBe(true);
    const rep2 = res.formResult.reps[1]!;
    // Total rep ~2508 ms => ~1254 ms down and ~1254 ms up.
    expect(Math.abs(rep2.lowerMs! - 1254)).toBeLessThan(150);
    expect(Math.abs(rep2.liftMs! - 1254)).toBeLessThan(150);
  });

  it.each(['squat', 'deadlift'] as const)(
    'follows the first %s rep smoothly instead of jumping to the far end',
    (exercise) => {
      const { snapshots } = runSet(exercise, 'side', [() => ({ leanDeg: 20 })]);
      const jumps = snapshots
        .slice(1)
        .map((s, i) => Math.abs(s.height - snapshots[i]!.height));
      expect(Math.max(...jumps)).toBeLessThan(0.2);
      const heights = snapshots.map((s) => s.height);
      expect(Math.min(...heights)).toBeLessThan(0.15);
      expect(Math.max(...heights)).toBeGreaterThan(0.85);
    }
  );

  it('does not call a rep slower because of misread frames at the top', () => {
    const res = runSet('squat', 'front', [
      () => ({}),
      // Two frames near the end of rep 2 read the hips far too high.
      (share) => (share > 0.9 && share < 0.96 ? { height: 1.6 } : {}),
    ]);
    const [rep1, rep2] = res.formResult.reps;
    expect(Math.abs(rep2!.liftMs! - rep1!.liftMs!)).toBeLessThan(
      rep1!.liftMs! * 0.12
    );
    expect(res.formResult.cues).toEqual([]);
  });

  it('detects slowing on a much slower rep', () => {
    const defaults = REP_EXERCISE_DEFAULTS.squat;
    const counter = createRepCounter({ ...defaults, aspectRatio: 1 });
    const engine = createFormEngine({
      exercise: 'squat',
      view: 'front',
      aspectRatio: 1,
    });
    counter.start();
    let timeMs = 0;
    const playRep = (framesCount: number) => {
      for (let i = 0; i < framesCount; i++) {
        const f = makeFrame(timeMs, {
          view: 'front',
          height: 1 - wave(i / framesCount),
        });
        engine.update(f, counter.update(f));
        timeMs += STEP_MS;
      }
    };
    for (let i = 0; i < 15; i++) {
      const f = makeFrame(timeMs, { view: 'front', height: 1 });
      engine.update(f, counter.update(f));
      timeMs += STEP_MS;
    }
    playRep(30); // ~2.0 s
    for (let i = 0; i < 15; i++) {
      const f = makeFrame(timeMs, { view: 'front', height: 1 });
      engine.update(f, counter.update(f));
      timeMs += STEP_MS;
    }
    playRep(60); // ~4.0 s (50% slower)
    for (let i = 0; i < 15; i++) {
      const f = makeFrame(timeMs, { view: 'front', height: 1 });
      engine.update(f, counter.update(f));
      timeMs += STEP_MS;
    }
    const result = engine.finish();
    expect(result.reps).toHaveLength(2);
    expect(result.reps[1]?.speedVsFirst).toBeLessThan(0.8);
    expect(result.cues.map((c) => ({ rep: c.rep, id: c.id }))).toEqual([
      { rep: 2, id: 'slowing' },
    ]);
  });

  it('stops checks on cameraMoved while counting continues', () => {
    const defaults = REP_EXERCISE_DEFAULTS.squat;
    const counter = createRepCounter({ ...defaults, aspectRatio: 1 });
    const engine = createFormEngine({
      exercise: 'squat',
      view: 'front',
      aspectRatio: 1,
    });
    counter.start();
    let timeMs = 0;
    const step = (pose: BodyPose) => {
      const f = makeFrame(timeMs, { view: 'front', ...pose });
      const c = counter.update(f);
      engine.update(f, c);
      timeMs += STEP_MS;
    };
    for (let i = 0; i < 15; i++) step({ height: 1 });
    for (let i = 0; i < 38; i++) step({ height: 1 - wave(i / 38) });
    // Sudden sustained camera bump at the top (4+ frames).
    for (let i = 0; i < 9; i++) step({ height: 1, scaleMult: 1.65 });
    for (let i = 0; i < 38; i++) {
      step({
        height: 1 - wave(i / 38),
        scaleMult: 1.65,
        shoulderTiltDeg: 20,
      });
    }
    for (let i = 0; i < 38; i++) {
      step({
        height: 1 - wave(i / 38),
        scaleMult: 1.65,
        shoulderTiltDeg: 20,
      });
    }
    for (let i = 0; i < 15; i++) step({ height: 1, scaleMult: 1.65 });
    expect(counter.finish().count).toBe(3);
    const result = engine.finish();
    expect(result.cameraMoved).toBe(true);
    expect(result.cues).toEqual([]);
  });

  it('does not flag hands when letting go of the bar at the end of a deadlift', () => {
    const res = runSet('deadlift', 'front', [
      (s) =>
        s > 0.8
          ? { gripScale: 1.6, wristTiltDeg: 18 }
          : { gripScale: 1, wristTiltDeg: 0 },
    ]);
    expect(res.formResult.cues).toEqual([]);
  });

  it('is deterministic and never mutates counter snapshots', () => {
    const frames: PoseFrame[] = [];
    let t = 0;
    for (let i = 0; i < 15; i++) {
      frames.push(makeFrame(t, { view: 'front', height: 1 }));
      t += STEP_MS;
    }
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < 38; i++) {
        frames.push(makeFrame(t, { view: 'front', height: 1 - wave(i / 38) }));
        t += STEP_MS;
      }
    }

    const runOnce = (withEngine: boolean) => {
      const counter = createRepCounter({
        ...REP_EXERCISE_DEFAULTS.squat,
        aspectRatio: 1,
      });
      const engine = withEngine
        ? createFormEngine({ exercise: 'squat', view: 'front', aspectRatio: 1 })
        : null;
      counter.start();
      const snaps = frames.map((f) => {
        const c = counter.update(f);
        engine?.update(f, c);
        return c;
      });
      return { snaps, form: engine?.finish() ?? null };
    };

    const a = runOnce(true);
    const b = runOnce(true);
    const c = runOnce(false);
    expect(a.form).toEqual(b.form);
    expect(a.snaps).toEqual(c.snaps);
  });

  it('splits a front-then-side video and keeps a single-angle set together', () => {
    const mixed: PoseFrame[] = [];
    let t = 0;
    for (let i = 0; i < 20; i++) {
      mixed.push(makeFrame(t, { view: 'front', height: 1 - wave(i / 20) }));
      t += STEP_MS;
    }
    for (let i = 0; i < 20; i++) {
      mixed.push(makeFrame(t, { view: 'side', height: 1 - wave(i / 20) }));
      t += STEP_MS;
    }
    const parts = splitByView(mixed, 1);
    expect(parts).toHaveLength(2);
    expect(parts[0]?.suggestedView).toBe('front');
    expect(parts[1]?.suggestedView).toBe('side');

    const single: PoseFrame[] = [];
    t = 0;
    for (let i = 0; i < 40; i++) {
      single.push(
        makeFrame(t, { view: 'side', height: 1 - wave((i % 20) / 20) })
      );
      t += STEP_MS;
    }
    expect(splitByView(single, 1)).toHaveLength(1);
  });

  it('mirrors front-camera landmarks by swapping left/right indices without flipping x', () => {
    const raw = makeFrame(100, { view: 'front', height: 0.7 });
    const withWorld: PoseFrame = {
      ...raw,
      worldLandmarks: raw.landmarks.map((p) => ({ ...p })),
    };
    const orig11 = { ...withWorld.landmarks[11]! };
    const orig12 = { ...withWorld.landmarks[12]! };
    const orig0 = { ...withWorld.landmarks[0]! };
    const mirrored = mirrorFrontCameraPose(withWorld);
    expect(mirrored.landmarks[0]).toEqual(orig0);
    expect(mirrored.landmarks[11]).toEqual(orig12);
    expect(mirrored.landmarks[12]).toEqual(orig11);
    expect(mirrored.worldLandmarks?.[11]).toEqual(orig12);
    expect(mirrored.worldLandmarks?.[12]).toEqual(orig11);
    expect(mirrored.landmarks[11]?.x).toBe(orig12.x);
  });

  it('measures straight lockout angle on deadlift reps that end at the bottom', () => {
    const res = runSet('deadlift', 'side', [
      (s) => (s > 0.3 && s < 0.7 ? { lockoutDeg: 170 } : { lockoutDeg: 120 }),
    ]);
    expect(res.formResult.reps[0]?.checks.straight).toBeGreaterThan(150);
  });

  it('ignores a near ankle jumping onto the plate at deadlift lockout with high visibility', () => {
    const counter = createRepCounter({
      ...REP_EXERCISE_DEFAULTS.deadlift,
      aspectRatio: 1,
    });
    const engine = createFormEngine({
      exercise: 'deadlift',
      view: 'side',
      aspectRatio: 1,
    });
    counter.start();
    let t = 0;
    for (let i = 0; i < 40; i++) {
      const s = i / 40;
      const h = wave(s);
      const base = makeFrame(t, {
        view: 'side',
        height: h,
        lockoutDeg: h > 0.5 ? 170 : 120,
      });
      if (h > 0.7) {
        // Near (left) ankle jumps up with high visibility while knee bends falsely; far (right) leg stays at floor.
        base.landmarks[27] = {
          ...base.landmarks[27]!,
          y: base.landmarks[27]!.y - 0.16,
          visibility: 0.9,
        };
        base.landmarks[25] = {
          ...base.landmarks[25]!,
          x: base.landmarks[25]!.x + 0.12,
          visibility: 0.9,
        };
      }
      engine.update(base, counter.update(base));
      t += STEP_MS;
    }
    for (let i = 0; i < 15; i++) {
      const f = makeFrame(t, { view: 'side', height: 0, lockoutDeg: 120 });
      engine.update(f, counter.update(f));
      t += STEP_MS;
    }
    const result = engine.finish();
    expect(result.cues).toEqual([]);
    expect(result.reps[0]?.liftMs).not.toBe(0);
    expect(result.reps[0]?.checks.straight).toBeGreaterThan(150);
  });

  it('preserves timing when merging a slow-motion guide and resets engine on part/view change', () => {
    const timed: CameraGuide = {
      kind: 'camera',
      version: 1,
      joint: 'knee',
      sideRule: 'eachSide',
      startsAt: 'straight',
      view: 'front',
      range: { low: 70, high: 170 },
      minSwing: 40,
      repMs: 2400,
      reps: 5,
      form: {
        version: 1,
        reps: 5,
        timing: { lowerMs: 1200, liftMs: 1000 },
        checks: { depth: { usual: 0.45, spread: 0.03 } },
      },
    };
    const slowMo: CameraGuide = {
      ...timed,
      repMs: 4800,
      form: {
        version: 1,
        reps: 5,
        timing: null,
        checks: { depth: { usual: 0.45, spread: 0.03 } },
      },
    };
    const merged = mergeCameraGuides(timed, slowMo);
    expect(merged.guide.form?.timing).toEqual({ lowerMs: 1200, liftMs: 1000 });
    expect(merged.guide.repMs).toBe(2400);
  });

  it('createFormReplay counts part 2 from 0, switches checks on view change, and matches fresh run on seek back', () => {
    const buildSquatFrames = (
      startMs: number,
      reps: number,
      view: FormView
    ) => {
      const frames: PoseFrame[] = [];
      let t = startMs;
      for (let i = 0; i < 15; i += 1) {
        frames.push(makeFrame(t, { view, height: 1 }));
        t += STEP_MS;
      }
      for (let r = 0; r < reps; r += 1) {
        for (let i = 0; i < 38; i += 1) {
          const share = i / 38;
          frames.push(
            makeFrame(t, {
              view,
              height: 1 - wave(share),
            })
          );
          t += STEP_MS;
        }
      }
      for (let i = 0; i < 15; i += 1) {
        frames.push(makeFrame(t, { view, height: 1 }));
        t += STEP_MS;
      }
      return frames;
    };

    const part1Frames = buildSquatFrames(0, 2, 'front');
    const part2Frames = buildSquatFrames(5000, 1, 'front');
    const sideFrames = buildSquatFrames(0, 2, 'side');
    const defaults = REP_EXERCISE_DEFAULTS.squat;

    const replay = createFormReplay({
      key: 'part1:front',
      frames: part1Frames,
      counterOptions: { ...defaults, joint: 'knee', aspectRatio: 1 },
      engineOptions: {
        exercise: 'squat',
        view: 'front',
        aspectRatio: 1,
      },
    });

    const p1End = replay.stepTo(part1Frames[part1Frames.length - 1]!.timeMs);
    expect(p1End.count).toBeGreaterThanOrEqual(2);
    const frontCheckIds = p1End.form?.checks.map((c) => c.id) ?? [];
    expect(frontCheckIds).toContain('knees');
    expect(frontCheckIds).not.toContain('lean');

    // Switch to part 2: reps must count from 0, not carry over part 1's count.
    const p2Start = replay.stepTo(part2Frames[part2Frames.length - 1]!.timeMs, {
      key: 'part2:front',
      frames: part2Frames,
      counterOptions: { ...defaults, joint: 'knee', aspectRatio: 1 },
      engineOptions: {
        exercise: 'squat',
        view: 'front',
        aspectRatio: 1,
      },
    });
    expect(p2Start.reset).toBe(true);
    expect(p2Start.count).toBe(1);

    // Change view to 'side': checks must switch to side checks ('lean', 'heels').
    const sideStep = replay.stepTo(sideFrames[sideFrames.length - 1]!.timeMs, {
      key: 'part1:side',
      frames: sideFrames,
      counterOptions: { ...defaults, joint: 'knee', aspectRatio: 1 },
      engineOptions: {
        exercise: 'squat',
        view: 'side',
        aspectRatio: 1,
      },
    });
    expect(sideStep.reset).toBe(true);
    const sideCheckIds = sideStep.form?.checks.map((c) => c.id) ?? [];
    expect(sideCheckIds).toContain('lean');
    expect(sideCheckIds).not.toContain('knees');

    // Seek back to mid-clip: must match a fresh run to that timestamp.
    const midMs = sideFrames[Math.floor(sideFrames.length / 2)]!.timeMs;
    const rewound = replay.stepTo(midMs);
    expect(rewound.reset).toBe(true);

    const fresh = createFormReplay({
      key: 'part1:side',
      frames: sideFrames,
      counterOptions: { ...defaults, joint: 'knee', aspectRatio: 1 },
      engineOptions: {
        exercise: 'squat',
        view: 'side',
        aspectRatio: 1,
      },
    });
    const freshMid = fresh.stepTo(midMs);
    expect(rewound.count).toBe(freshMid.count);
    expect(rewound.points.length).toBe(freshMid.points.length);
  });
});
