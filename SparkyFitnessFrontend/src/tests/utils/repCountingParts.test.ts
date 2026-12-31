import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildCameraGuide,
  compareWithGuide,
  estimateReps,
  repRecordingSchema,
  saveMovementGuideBodySchema,
  splitByView,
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
    expect(
      saveMovementGuideBodySchema.safeParse({
        exercise_id: '3f8b6f0e-3b1a-4b53-9c59-0e8b7a1f2a11',
        source: 'camera',
        view: 'side',
        guide: result.guide,
      }).success
    ).toBe(true);
  });

  it('refuses fewer than three reps', () => {
    expect(buildCameraGuide(squatFrames(2), marks(2), options)).toEqual({
      ok: false,
      problem: 'too_few_reps',
    });
  });

  it('accepts three reps with form reference for supported exercises', () => {
    const result = buildCameraGuide(squatFrames(3), marks(3), {
      ...options,
      formExercise: 'squat',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.guide.reps).toBe(3);
    expect(result.guide.form).toBeDefined();
    expect(result.guide.form?.reps).toBe(3);
  });

  it('saves two guides from a three-front plus three-side recording', () => {
    const makeViewFrame = (
      timeMs: number,
      bendDeg: number,
      view: 'front' | 'side'
    ): PoseFrame => {
      const pts = Array.from({ length: 33 }, () => ({
        x: 0.5,
        y: 0.5,
        z: 0,
        visibility: 1,
      }));
      const frac = Math.max(0, Math.min(1, (175 - bendDeg) / 95));
      const hipY = 0.5 + frac * 0.22;
      const spread = view === 'front' ? 0.12 : 0.02;
      const kneeOut = view === 'side' ? 0.04 + frac * 0.14 : frac * 0.08;
      pts[11] = { x: 0.5 - spread, y: hipY - 0.25, z: 0, visibility: 1 };
      pts[12] = { x: 0.5 + spread, y: hipY - 0.25, z: 0, visibility: 1 };
      pts[23] = {
        x: 0.5 - spread - (view === 'side' ? frac * 0.1 : 0),
        y: hipY,
        z: 0,
        visibility: 1,
      };
      pts[24] = {
        x: 0.5 + spread - (view === 'side' ? frac * 0.1 : 0),
        y: hipY,
        z: 0,
        visibility: 1,
      };
      pts[25] = {
        x: 0.5 - spread + (view === 'side' ? kneeOut : -kneeOut),
        y: 0.72,
        z: 0,
        visibility: 1,
      };
      pts[26] = {
        x: 0.5 + spread + kneeOut,
        y: 0.72,
        z: 0,
        visibility: 1,
      };
      pts[27] = { x: 0.5 - spread, y: 0.9, z: 0, visibility: 1 };
      pts[28] = { x: 0.5 + spread, y: 0.9, z: 0, visibility: 1 };
      pts[29] = { x: 0.5 - spread, y: 0.93, z: 0, visibility: 1 };
      pts[30] = { x: 0.5 + spread, y: 0.93, z: 0, visibility: 1 };
      pts[31] = { x: 0.5 - spread + 0.04, y: 0.93, z: 0, visibility: 1 };
      pts[32] = { x: 0.5 + spread + 0.04, y: 0.93, z: 0, visibility: 1 };
      return { timeMs, landmarks: pts, worldLandmarks: pts };
    };
    const combined: PoseFrame[] = [];
    let t = 0;
    for (const v of ['front', 'side'] as const) {
      for (let i = 0; i < 12; i += 1) {
        combined.push(makeViewFrame(t, 175, v));
        t += 66;
      }
      for (let r = 0; r < 3; r += 1) {
        for (let i = 0; i < 36; i += 1) {
          const deg = 175 - Math.sin((Math.PI * i) / 36) * 95;
          combined.push(makeViewFrame(t, deg, v));
          t += 66;
        }
      }
      for (let i = 0; i < 12; i += 1) {
        combined.push(makeViewFrame(t, 175, v));
        t += 66;
      }
    }
    const parts = splitByView(combined, 0.5625);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    const saved = parts.slice(0, 2).map((part) => {
      const partFrames = combined.slice(part.startIndex, part.endIndex + 1);
      const stepMs = 2376;
      const partMarks = [
        part.startMs + 12 * 66 + stepMs * 0.5,
        part.startMs + 12 * 66 + stepMs * 1.5,
        part.startMs + 12 * 66 + stepMs * 2.5,
      ];
      return buildCameraGuide(partFrames, partMarks, {
        joint: 'knee',
        sideRule: 'together',
        startsAt: 'straight',
        minSwing: 20,
        view: part.suggestedView,
        formExercise: 'squat',
      });
    });
    expect(saved[0].ok).toBe(true);
    expect(saved[1].ok).toBe(true);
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
