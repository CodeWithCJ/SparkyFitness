import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildBodyPose,
  buildCameraGuide,
  compareWithGuide,
  replayPose,
  estimateReps,
  repRecordingSchema,
  restingBodyPose,
  saveMovementGuideBodySchema,
  type CameraGuide,
  type PoseFrame,
} from '@workspace/shared';

const fixtureDir = resolve(
  __dirname,
  '../../../../shared/fixtures/repCounting/motion'
);

describe('watch counter fixtures', () => {
  it.each(readdirSync(fixtureDir))('%s', (file) => {
    const { samples, expected } = JSON.parse(
      readFileSync(resolve(fixtureDir, file), 'utf8')
    ) as { samples: number[][]; expected: unknown };
    expect(
      estimateReps(
        samples.map(
          ([timeMs = 0, ax = 0, ay = 0, az = 0, rx = 0, ry = 0, rz = 0]) => ({
            timeMs,
            ax,
            ay,
            az,
            rx,
            ry,
            rz,
          })
        )
      )
    ).toEqual(expected);
  });
});

/** A side view whose knee bends from 175 to 80 degrees, `reps` times. */
function squatFrames(reps: number, repMs = 2000): PoseFrame[] {
  const frames: PoseFrame[] = [];
  for (let t = 0; t <= reps * repMs; t += 50) {
    const depth = (1 - Math.cos((t / repMs) * 2 * Math.PI)) / 2;
    const bend = ((175 - 95 * depth) * Math.PI) / 180;
    const points = Array.from({ length: 33 }, () => ({
      x: 0,
      y: 0,
      z: 0,
      visibility: 1,
    }));
    for (const [hip, knee, ankle] of [
      [23, 25, 27],
      [24, 26, 28],
    ] as const) {
      points[knee] = { x: 0, y: 0, z: 0, visibility: 1 };
      points[ankle] = { x: 0, y: 0.4, z: 0, visibility: 1 };
      points[hip] = {
        x: 0.4 * Math.sin(bend),
        y: 0.4 * Math.cos(bend),
        z: 0,
        visibility: 1,
      };
    }
    frames.push({ timeMs: t, landmarks: points, worldLandmarks: points });
  }
  return frames;
}

const options = {
  joint: 'knee' as const,
  sideRule: 'together' as const,
  startsAt: 'straight' as const,
  minSwing: 30,
  view: 'side' as const,
};
const marks = (n: number) =>
  Array.from({ length: n }, (_, i) => i * 2000 + 1000);

describe('movement guides', () => {
  it('learns the range and speed from marked reps', () => {
    const result = buildCameraGuide(squatFrames(6), marks(6), options);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.guide.range.low).toBeLessThan(90);
    expect(result.guide.range.high).toBeGreaterThan(165);
    expect(result.guide.repMs).toBe(2000);
    const replay = result.guide.replay!;
    expect(replay.frames.length).toBeGreaterThan(1);
    expect(replay.frames.length).toBeLessThanOrEqual(40);
    // It loops.
    expect(replayPose(replay, replay.stepMs * replay.frames.length)).toEqual(
      replayPose(replay, 0)
    );
    expect(
      saveMovementGuideBodySchema.safeParse({
        exercise_id: '3f8b6f0e-3b1a-4b53-9c59-0e8b7a1f2a11',
        source: 'camera',
        view: 'side',
        guide: result.guide,
      }).success
    ).toBe(true);
  });

  it('refuses fewer than five reps', () => {
    expect(buildCameraGuide(squatFrames(4), marks(4), options)).toEqual({
      ok: false,
      problem: 'too_few_reps',
    });
  });

  it('refuses a guide saved under the wrong source', () => {
    expect(
      saveMovementGuideBodySchema.safeParse({
        exercise_id: '3f8b6f0e-3b1a-4b53-9c59-0e8b7a1f2a11',
        source: 'camera',
        view: 'side',
        guide: { kind: 'watch', version: 1, periodMs: 2000, reps: 8 },
      }).success
    ).toBe(false);
  });

  it('says when a set was shallower and slowing down', () => {
    const guide: CameraGuide = {
      kind: 'camera',
      version: 1,
      ...options,
      range: { low: 80, high: 175 },
      repMs: 2000,
      reps: 10,
    };
    const rep = (ms: number) => ({
      startMs: 0,
      endMs: ms,
      sides: ['left' as const],
      swing: 60,
    });
    expect(
      compareWithGuide([2000, 2000, 2000, 3000, 3200].map(rep), guide)
    ).toEqual({ depth: 'shallower', speed: 'slowing' });
  });
});

describe('3D body pose', () => {
  const length = (
    a: readonly [number, number, number],
    b: readonly [number, number, number]
  ) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('keeps limb lengths fixed and feet on the floor', () => {
    let pose = restingBodyPose();
    for (const frame of squatFrames(1)) {
      pose = buildBodyPose(frame, pose, 0) ?? pose;
      const { leftHip, leftKnee } = pose.points;
      expect(length(leftHip, leftKnee)).toBeCloseTo(0.42, 2);
      expect(
        Math.min(...Object.values(pose.points).map((p) => p[1]))
      ).toBeCloseTo(0, 5);
    }
  });

  it('marks a hidden limb as unclear', () => {
    const frame = squatFrames(1)[0]!;
    frame.landmarks = frame.landmarks.map((p, i) =>
      i === 27 ? { ...p, visibility: 0.1 } : p
    );
    expect(buildBodyPose(frame)?.unclear).toContain('leftAnkle');
  });
});

describe('export file', () => {
  it('has no place for personal details', () => {
    const file = {
      format: 'sparky-rep-recording',
      version: 1,
      kind: 'motion',
      exercise_name: 'Squat',
      exercise: 'squat',
      confirmed_reps: 8,
      device_model: 'Watch',
      app_version: '1.0.0',
      samples: [[0, 0, 0, 0, 0, 0, 0]],
    };
    expect(repRecordingSchema.safeParse(file).success).toBe(true);
    expect(
      repRecordingSchema.safeParse({ ...file, email: 'a@b.c' }).success
    ).toBe(false);
  });
});
