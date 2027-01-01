import {
  MOVEMENT_PROFILES,
  MOVEMENT_TYPES,
  POSE_LANDMARK,
  indexAtTime,
  jointOverlay,
  jointReadingIds,
  replayJointReadings,
  type PoseFrame,
  type PoseLandmark,
} from '@workspace/shared';

/** Both arms with the elbows bent `bend` degrees from straight. */
function frame(timeMs: number, bend: number): PoseFrame {
  const points: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));
  const set = (id: number, x: number, y: number) => {
    points[id] = { x, y, z: 0, visibility: 1 };
  };
  const radians = (bend * Math.PI) / 180;
  for (const [side, x] of [
    ['left', 0.3],
    ['right', -0.3],
  ] as const) {
    set(POSE_LANDMARK[`${side}Shoulder`], x, -0.5);
    set(POSE_LANDMARK[`${side}Elbow`], x, -0.2);
    set(
      POSE_LANDMARK[`${side}Wrist`],
      x + 0.25 * Math.sin(radians),
      -0.2 + 0.25 * Math.cos(radians)
    );
    set(POSE_LANDMARK[`${side}Hip`], x / 2, 0);
    set(POSE_LANDMARK[`${side}Knee`], x / 2, 0.4);
    set(POSE_LANDMARK[`${side}Ankle`], x / 2, 0.8);
  }
  return { timeMs, landmarks: points, worldLandmarks: points };
}

/** Three curls: one second up, one second down, at 20 frames a second. */
const curls = Array.from({ length: 140 }, (_, i) => {
  const t = i * 50;
  const into = (t % 2000) / 1000;
  const up = into < 1 ? into : 2 - into;
  return frame(t, t >= 6000 ? 5 : 5 + 120 * up);
});

describe('joint readings', () => {
  const options = { ...MOVEMENT_PROFILES.curl, aspectRatio: 1 };

  it('reads both elbows and counts the reps with their numbers', () => {
    const { snapshots, points } = replayJointReadings(curls, options, 'front');
    const last = snapshots.at(-1)!;
    expect(last.readings.map((r) => r.id)).toEqual([
      'leftJoint',
      'rightJoint',
      'upperArm',
    ]);
    expect(last.readings[0]!.value).toBeCloseTo(5, 0);
    expect(last.reps.length).toBeGreaterThanOrEqual(2);
    expect(last.reps.at(-1)!.range).toBeGreaterThan(90);
    expect(last.reps.at(-1)!.peakSpeed).toBeGreaterThan(60);
    expect(points.some((point) => point.rep !== undefined)).toBe(true);
  });

  it('finds the frame at a moment, forwards or back', () => {
    expect(indexAtTime(curls, -1)).toBe(-1);
    expect(indexAtTime(curls, 125)).toBe(2);
    expect(indexAtTime(curls, 999999)).toBe(curls.length - 1);
  });

  it('has readings and numbered dots for every movement type', () => {
    for (const type of MOVEMENT_TYPES) {
      const { joint, view } = MOVEMENT_PROFILES[type];
      const ids = jointReadingIds(joint, view);
      const markers = jointOverlay(frame(0, 40).landmarks, joint, view);
      expect(markers.map((m) => m.id)).toEqual(ids);
    }
  });
});
