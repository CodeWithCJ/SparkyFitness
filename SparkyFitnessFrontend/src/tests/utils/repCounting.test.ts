import {
  REP_EXERCISE_DEFAULTS,
  buildCameraGuide,
  checkFraming,
  createPoseSignal,
  createRepCounter,
  guessRepExercise,
  readBodyAnchor,
  readJoint,
  type CameraGuide,
  type PoseFrame,
  type PoseLandmark,
  type RepCounterOptions,
  type RepCounterSnapshot,
  type RepExercise,
} from '@workspace/shared';

// Made-up bodies only: no recorded person or video is behind these numbers.

interface Pose {
  /** Joint bends in degrees, left then right. */
  knee?: [number, number];
  elbow?: [number, number];
  hip?: [number, number];
  x?: number;
  size?: number;
  hidden?: number[];
  absent?: boolean;
}

const STEP_MS = 66;
const LEFT_LEG = [23, 25, 27];
const RIGHT_LEG = [24, 26, 28];

function frame(timeMs: number, pose: Pose): PoseFrame {
  if (pose.absent) return { timeMs, landmarks: [] };
  const { x = 0.5, size = 0.2, hidden = [] } = pose;
  const points = Array.from({ length: 33 }, () => ({ x: 0, y: -1.2 }));
  /** Puts a limb's end so that the middle joint has exactly this bend. */
  const limb = (
    ids: [number, number, number],
    from: { x: number; y: number },
    bend: number
  ) => {
    const middle = { x: from.x, y: from.y + 0.9 };
    const turn = ((180 - bend) * Math.PI) / 180;
    points[ids[0]] = from;
    points[ids[1]] = middle;
    points[ids[2]] = {
      x: middle.x + 0.9 * Math.sin(turn),
      y: middle.y + 0.9 * Math.cos(turn),
    };
  };
  const [leftKnee, rightKnee] = pose.knee ?? [175, 175];
  const [leftElbow, rightElbow] = pose.elbow ?? [170, 170];
  const shoulderPoint = (
    hipX: number,
    bend: number | undefined,
    fallbackX: number
  ) => {
    if (bend === undefined) return { x: fallbackX, y: -1 };
    const turn = ((180 - bend) * Math.PI) / 180;
    return { x: hipX + Math.sin(turn), y: -Math.cos(turn) };
  };
  const leftShoulder = shoulderPoint(0.2, pose.hip?.[0], 0.3);
  const rightShoulder = shoulderPoint(-0.2, pose.hip?.[1], -0.3);
  limb([11, 13, 15], leftShoulder, leftElbow);
  limb([12, 14, 16], rightShoulder, rightElbow);
  limb([23, 25, 27], { x: 0.2, y: 0 }, leftKnee);
  limb([24, 26, 28], { x: -0.2, y: 0 }, rightKnee);
  const visibility = (id: number) => (hidden.includes(id) ? 0.1 : 0.95);
  const toLandmark = (scale: number, dx: number, dy: number) =>
    points.map((point, id): PoseLandmark => ({
      x: point.x * scale + dx,
      y: point.y * scale + dy,
      z: 0,
      visibility: visibility(id),
    }));
  return {
    timeMs,
    landmarks: toLandmark(size, x, 0.5),
    worldLandmarks: toLandmark(0.5, 0, 0),
  };
}

/** Feeds poses one after another and remembers every snapshot. */
function session(
  exercise: RepExercise,
  options: Partial<RepCounterOptions> = {}
) {
  const counter = createRepCounter({
    ...REP_EXERCISE_DEFAULTS[exercise],
    aspectRatio: 1,
    ...options,
  });
  const history: RepCounterSnapshot[] = [];
  let timeMs = 0;
  const play = (seconds: number, pose: (share: number) => Pose) => {
    const frames = Math.round((seconds * 1000) / STEP_MS);
    for (let i = 0; i < frames; i++) {
      history.push(counter.update(frame(timeMs, pose(i / frames))));
      timeMs += STEP_MS;
    }
    return counter.snapshot();
  };
  return { counter, history, play };
}

/** Down and up again, 0 at both ends and 1 in the middle. */
const wave = (share: number) => (1 - Math.cos(share * 2 * Math.PI)) / 2;
const squat = (share: number, depth = 90): Pose => {
  const knee = 175 - depth * wave(share);
  return { knee: [knee, knee] };
};
const stand = (): Pose => ({});

function squatSession(options: Partial<RepCounterOptions> = {}) {
  const set = session('squat', options);
  set.counter.start();
  set.play(1, stand);
  const reps = (count: number, seconds = 2.5, depth = 90, extra: Pose = {}) => {
    for (let i = 0; i < count; i++) {
      set.play(seconds, (share) => ({ ...squat(share, depth), ...extra }));
    }
    return set.counter.snapshot();
  };
  return { ...set, reps };
}

function expectNoRiseWhilePaused(history: RepCounterSnapshot[]) {
  history.forEach((now, i) => {
    const before = history[i - 1];
    if (!before) return;
    expect(now.count).toBeGreaterThanOrEqual(before.count);
    if (now.state === 'paused') expect(now.count).toBe(before.count);
  });
}

describe('pose signal', () => {
  it('reads the bend of a joint', () => {
    const reading = readJoint(frame(0, { knee: [90, 140] }), 'knee', 'left');
    expect(reading?.angle).toBeCloseTo(90, 0);
    expect(
      readJoint(frame(0, { knee: [90, 140] }), 'knee', 'right')?.angle
    ).toBeCloseTo(140, 0);
    expect(readJoint(frame(0, { absent: true }), 'knee', 'left')).toBeNull();
  });

  it('works from picture points alone', () => {
    const { worldLandmarks: _world, ...flat } = frame(0, { knee: [100, 100] });
    expect(readJoint(flat, 'knee', 'left', 1)?.angle).toBeCloseTo(100, 0);
  });

  it('uses both sides while clear and the clearer one otherwise', () => {
    const signal = createPoseSignal({ joint: 'knee', aspectRatio: 1 });
    expect(signal.update(frame(0, {})).source).toBe('both');
    const seen = [1, 2, 3, 4, 5, 6].map((i) =>
      signal.update(frame(i * STEP_MS, { hidden: LEFT_LEG }))
    );
    expect(seen.at(-1)?.source).toBe('right');
    expect(seen.at(-1)?.left).toBeNull();
  });
});

describe('rep counter', () => {
  it.each(['squat', 'pushUp', 'lunge', 'curl', 'shoulderPress'] as const)(
    'counts clean reps of %s',
    (exercise) => {
      const { joint, startsAt } = REP_EXERCISE_DEFAULTS[exercise];
      const set = session(exercise);
      set.counter.start();
      const pose = (share: number): Pose => {
        const bend =
          startsAt === 'straight'
            ? 170 - 90 * wave(share)
            : 70 + 100 * wave(share);
        return joint === 'knee'
          ? { knee: [bend, bend] }
          : { elbow: [bend, bend] };
      };
      set.play(1, () => pose(0));
      for (let i = 0; i < 8; i++) set.play(2.5, pose);
      expect(set.play(1, () => pose(0))).toMatchObject({
        state: 'counting',
        count: 8,
        shortReps: 0,
        certain: true,
      });
      expect(set.counter.finish().state).toBe('done');
    }
  );

  it('counts nothing before it is started', () => {
    const set = session('squat');
    for (let i = 0; i < 4; i++) set.play(2.5, squat);
    expect(set.counter.snapshot()).toMatchObject({
      state: 'checking',
      count: 0,
    });
  });

  it('counts the same with noisy dots', () => {
    const set = squatSession();
    let seed = 7;
    const noise = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed / 2147483647 - 0.5) * 16;
    };
    const wobble = (pose: Pose): Pose => ({
      knee: [
        Math.min(179, (pose.knee?.[0] ?? 175) + noise()),
        Math.min(179, (pose.knee?.[1] ?? 175) + noise()),
      ],
    });
    for (let i = 0; i < 8; i++) set.play(2.5, (share) => wobble(squat(share)));
    expect(set.play(5, () => wobble({}))).toMatchObject({
      count: 8,
      shortReps: 0,
    });
  });

  it('carries on when the joint is hidden for a moment', () => {
    const set = squatSession();
    set.reps(3);
    set.play(2.5, (share) => ({
      ...squat(share),
      hidden:
        share > 0.4 && share < 0.55 ? [...LEFT_LEG, ...RIGHT_LEG] : undefined,
    }));
    set.reps(1);
    expect(set.counter.snapshot()).toMatchObject({ count: 5, certain: true });
    expect(set.history.some((s) => s.state === 'paused')).toBe(false);
  });

  it('pauses while the joint stays hidden and is then unsure', () => {
    const set = squatSession();
    set.reps(4);
    const hidden = [...LEFT_LEG, ...RIGHT_LEG];
    expect(set.reps(2, 2.5, 90, { hidden })).toMatchObject({
      state: 'paused',
      pauseReason: 'joint_hidden',
      count: 4,
    });
    set.play(1.5, stand);
    expect(set.reps(2)).toMatchObject({ count: 6, certain: false });
    expect(set.counter.snapshot().unsureReasons).toContain('was_paused');
    expectNoRiseWhilePaused(set.history);
  });

  it('does not count walking out, away or back', () => {
    const set = squatSession();
    set.reps(5);
    const walk = (from: number, to: number) => (share: number) => {
      const step = 175 - 60 * wave((share * 4) % 1);
      const other = 175 - 60 * wave((share * 4 + 0.5) % 1);
      return {
        x: from + (to - from) * share,
        knee: [step, other] as [number, number],
      };
    };
    set.play(2.5, walk(0.5, 1.4));
    set.play(6, () => ({ absent: true }));
    expect(set.counter.snapshot()).toMatchObject({
      state: 'paused',
      pauseReason: 'no_person',
      count: 5,
    });
    set.play(2.5, walk(1.4, 0.5));
    expect(set.counter.snapshot().count).toBe(5);
    set.play(1.5, stand);
    expect(set.counter.snapshot().state).toBe('counting');
    expect(set.reps(3).count).toBe(8);
    expectNoRiseWhilePaused(set.history);
  });

  it('reports half reps separately', () => {
    const set = squatSession();
    set.reps(6);
    set.reps(2, 2, 45);
    expect(set.play(1, stand)).toMatchObject({
      count: 6,
      shortReps: 2,
      certain: false,
    });
  });

  it('does not follow a second person who steps in front', () => {
    const set = squatSession();
    set.reps(4);
    for (let i = 0; i < 3; i++) {
      set.play(2.5, (share) => ({ ...squat(share), x: 0.95, size: 0.32 }));
    }
    expect(set.counter.snapshot()).toMatchObject({
      state: 'paused',
      pauseReason: 'person_changed',
      count: 4,
    });
    set.play(1.5, stand);
    expect(set.reps(2).count).toBe(6);
    expectNoRiseWhilePaused(set.history);
  });

  it('follows the new place after the person taps themselves', () => {
    const set = squatSession();
    set.reps(3);
    const moved: Pose = { x: 0.95, size: 0.32 };
    set.play(2, () => moved);
    set.counter.relock();
    set.play(1.5, () => moved);
    expect(set.reps(3, 2.5, 90, moved).count).toBe(6);
  });

  it('ignores small movements while getting ready', () => {
    const set = squatSession();
    set.play(4, (share) => squat((share * 4) % 1, 18));
    expect(set.counter.snapshot().count).toBe(0);
    expect(set.reps(6).count).toBe(6);
  });

  it('recovers from one much bigger setup movement', () => {
    const set = squatSession();
    set.reps(1, 3, 140);
    // The range is still being learned here, so the total can be one out.
    const learning = set.reps(3, 2.5, 70).count;
    expect(Math.abs(learning - 3)).toBeLessThanOrEqual(1);
    expect(set.reps(5, 2.5, 70).count).toBe(learning + 5);
    expect(set.counter.snapshot()).toMatchObject({ certain: false });
  });

  it('waits through a long rest and a long hold', () => {
    const set = squatSession();
    set.reps(4);
    expect(set.play(40, stand)).toMatchObject({ state: 'counting', count: 4 });
    set.play(1, (share) => squat(share / 2));
    set.play(6, () => squat(0.5));
    set.play(1, (share) => squat(0.5 + share / 2));
    expect(set.reps(1)).toMatchObject({ count: 6, certain: true });
  });

  it('is unsure about a set of one or two reps unless the range is known', () => {
    const set = squatSession();
    expect(set.reps(2)).toMatchObject({
      count: 2,
      certain: false,
      unsureReasons: ['few_reps'],
    });
    const taught = squatSession({ range: { low: 85, high: 175 } });
    expect(taught.reps(2)).toMatchObject({ count: 2, certain: true });
  });

  it('judges the first rep fairly when the range is known', () => {
    const taught = squatSession({ range: { low: 85, high: 175 } });
    taught.reps(2, 2, 45);
    expect(taught.reps(3)).toMatchObject({ count: 3, shortReps: 2 });
  });

  it('says so when a rep is very slow and skips impossible ones', () => {
    const slow = squatSession();
    slow.reps(3);
    expect(slow.reps(1, 20)).toMatchObject({ count: 4, certain: false });
    expect(slow.counter.snapshot().unsureReasons).toContain('slow_rep');
    const quick = squatSession();
    quick.reps(3);
    expect(quick.reps(4, 0.27).count).toBe(3);
  });

  describe('alternating arms', () => {
    const alternate = (options: Partial<RepCounterOptions>) => {
      const set = session('curl', options);
      set.counter.start();
      set.play(1, stand);
      for (let i = 0; i < 4; i++) {
        set.play(2, (share) => ({ elbow: [170 - 110 * wave(share), 170] }));
        set.play(2, (share) => ({ elbow: [170, 170 - 110 * wave(share)] }));
      }
      return set.play(1, stand);
    };

    it('counts each arm, or left and right as one', () => {
      expect(alternate({ sideRule: 'eachSide' }).count).toBe(8);
      expect(alternate({ sideRule: 'pair' }).count).toBe(4);
    });

    it.each(['eachSide', 'pair'] as const)(
      'counts both arms together once (%s)',
      (sideRule) => {
        const set = session('curl', { sideRule });
        set.counter.start();
        set.play(1, stand);
        for (let i = 0; i < 6; i++) {
          set.play(2, (share) => ({
            elbow: [
              170 - 110 * wave(share),
              170 - 100 * wave(Math.max(0, share - 0.05)),
            ],
          }));
        }
        expect(set.play(1, stand).count).toBe(6);
      }
    );
  });

  it('stops on finish and holds while paused by the user', () => {
    const set = squatSession();
    set.reps(3);
    set.counter.pause();
    expect(set.reps(2)).toMatchObject({
      state: 'paused',
      pauseReason: 'by_user',
      count: 3,
    });
    set.counter.unpause();
    set.play(1.5, stand);
    expect(set.reps(1).count).toBe(4);
    set.counter.finish();
    expect(set.reps(2)).toMatchObject({ state: 'done', count: 4 });
  });
});

describe('framing', () => {
  const options = { joint: 'knee', aspectRatio: 1 } as const;

  it('passes a body that fits', () => {
    expect(checkFraming(frame(0, {}), options)).toMatchObject({
      ok: true,
      reasons: [],
    });
  });

  it.each([
    ['nobody', { absent: true }, {}, 'no_person'],
    ['far away', { size: 0.05 }, {}, 'too_far'],
    ['too close', { size: 0.4 }, {}, 'too_close'],
    ['feet cut off', { size: 0.3 }, {}, 'cut_off'],
    ['hidden legs', { hidden: [25, 26] }, {}, 'joint_hidden'],
    ['a leaning phone', {}, { deviceRollDegrees: 25 }, 'tilted'],
  ])('notices %s', (_name, pose, extra, reason) => {
    const result = checkFraming(frame(0, pose), { ...options, ...extra });
    expect(result.ok).toBe(false);
    expect(result.reasons).toContain(reason);
  });

  it('names the edge that cuts the body off', () => {
    expect(checkFraming(frame(0, { size: 0.3 }), options).cutOffEdges).toEqual([
      'bottom',
    ]);
  });

  it('accepts one clear side, a phone on its side, and needs both for pairs', () => {
    const oneSide = frame(0, { hidden: LEFT_LEG });
    expect(
      checkFraming(oneSide, { ...options, deviceRollDegrees: 91 }).ok
    ).toBe(true);
    expect(
      checkFraming(oneSide, { ...options, sideRule: 'pair' }).reasons
    ).toEqual(['joint_hidden']);
  });

  it('notices a jump to another person', () => {
    const previous = readBodyAnchor(frame(0, {}), 1);
    const next = frame(STEP_MS, { x: 0.8 });
    expect(checkFraming(next, { ...options, previous }).reasons).toContain(
      'person_changed'
    );
  });
});

describe('deadlift', () => {
  const bentPose = (): Pose => ({ hip: [75, 75] });
  const standingPose = (): Pose => ({ hip: [175, 175] });
  const deadliftLift = (share: number): Pose => {
    const hip = 75 + 100 * wave(share);
    return { hip: [hip, hip] };
  };

  function deadliftSession(options: Partial<RepCounterOptions> = {}) {
    const set = session('deadlift', options);
    set.counter.start();
    return set;
  }

  it('counts five lifts from standing as 5', () => {
    const set = deadliftSession();
    set.play(1, standingPose);
    // Bend down to grip the bar.
    set.play(1, (share) => {
      const hip = 175 - 100 * share;
      return { hip: [hip, hip] };
    });
    for (let i = 0; i < 5; i++) set.play(2.5, deadliftLift);
    // Stand up empty-handed at the end.
    set.play(1, (share) => {
      const hip = 75 + 100 * share;
      return { hip: [hip, hip] };
    });
    set.play(1, standingPose);
    expect(set.counter.finish()).toMatchObject({
      state: 'done',
      count: 5,
      shortReps: 0,
      certain: true,
    });
  });

  it('counts five lifts from bent as 5', () => {
    const set = deadliftSession();
    set.play(1, bentPose);
    for (let i = 0; i < 5; i++) set.play(2.5, deadliftLift);
    expect(set.play(1, bentPose)).toMatchObject({
      state: 'counting',
      count: 5,
      shortReps: 0,
      certain: true,
    });
  });

  it('counts five lifts from bent and standing up afterwards as 5', () => {
    const set = deadliftSession();
    set.play(1, bentPose);
    for (let i = 0; i < 5; i++) set.play(2.5, deadliftLift);
    set.play(1, (share) => {
      const hip = 75 + 100 * share;
      return { hip: [hip, hip] };
    });
    set.play(1, standingPose);
    expect(set.counter.finish()).toMatchObject({
      state: 'done',
      count: 5,
      shortReps: 0,
      certain: true,
    });
  });

  it('counts five lifts with 1.5 s floor pauses as 5', () => {
    const set = deadliftSession();
    set.play(1, bentPose);
    for (let i = 0; i < 5; i++) {
      set.play(2.5, deadliftLift);
      set.play(1.5, bentPose);
    }
    expect(set.counter.finish()).toMatchObject({
      state: 'done',
      count: 5,
      shortReps: 0,
      certain: true,
    });
  });

  it('matches deadlift names and rejects hinge variations', () => {
    expect(guessRepExercise('Barbell Deadlift')).toBe('deadlift');
    expect(guessRepExercise('Sumo Deadlift')).toBe('deadlift');
    expect(guessRepExercise('Trap Bar Deadlift')).toBe('deadlift');
    expect(guessRepExercise('Snatch-Grip Deadlift')).toBe('deadlift');
    expect(guessRepExercise('Clean Deadlift')).toBe('deadlift');
    expect(guessRepExercise('Elevated Platform Deadlift')).toBe('deadlift');

    expect(guessRepExercise('Romanian Deadlift')).toBeNull();
    expect(guessRepExercise('RDL')).toBeNull();
    expect(guessRepExercise('Stiff-Legged Deadlift')).toBeNull();
    expect(guessRepExercise('Stiff-Leg Deadlift')).toBeNull();
    expect(guessRepExercise('Straight-Leg Deadlift')).toBeNull();
    expect(guessRepExercise('Single-Leg Deadlift')).toBeNull();
    expect(guessRepExercise('Single-Leg Romanian Deadlift')).toBeNull();
    expect(guessRepExercise('Single-Arm Deadlift')).toBeNull();
    expect(guessRepExercise('One-Arm Deadlift')).toBeNull();
    expect(guessRepExercise('One Arm Deadlift')).toBeNull();
    expect(guessRepExercise('One-Leg Deadlift')).toBeNull();
    expect(guessRepExercise('One Leg Deadlift')).toBeNull();
    expect(guessRepExercise('One-Legged Deadlift')).toBeNull();
    expect(guessRepExercise('Suitcase Deadlift')).toBeNull();
    expect(guessRepExercise('Deadlift High Pull')).toBeNull();
    expect(guessRepExercise('Deadlift Calf Raise')).toBeNull();
    expect(guessRepExercise('Deadlift Row')).toBeNull();
    expect(guessRepExercise('Deadlift Shrug')).toBeNull();
  });

  it('keeps startsBent when merged with a saved guide', () => {
    const frames: PoseFrame[] = [];
    const marksMs: number[] = [];
    let timeMs = 0;
    for (let rep = 0; rep < 5; rep++) {
      marksMs.push(timeMs + 1250);
      for (let i = 0; i < 38; i++) {
        frames.push(frame(timeMs, deadliftLift(i / 38)));
        timeMs += STEP_MS;
      }
    }
    const built = buildCameraGuide(frames, marksMs, {
      ...REP_EXERCISE_DEFAULTS.deadlift,
      aspectRatio: 1,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const guide: CameraGuide = built.guide;
    expect('startsBent' in guide).toBe(false);

    const set = deadliftSession({ ...guide, range: guide.range });
    set.play(1, standingPose);
    set.play(1, (share) => {
      const hip = 175 - 100 * share;
      return { hip: [hip, hip] };
    });
    for (let i = 0; i < 5; i++) set.play(2.5, deadliftLift);
    set.play(1, (share) => {
      const hip = 75 + 100 * share;
      return { hip: [hip, hip] };
    });
    set.play(1, standingPose);
    expect(set.counter.finish().count).toBe(5);
  });
});
