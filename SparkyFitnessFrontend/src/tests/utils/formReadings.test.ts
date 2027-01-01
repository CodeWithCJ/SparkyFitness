import {
  createReadingsTracker,
  formOverlay,
  POSE_LANDMARK,
  readingIdsFor,
  thinGraphPoints,
  type PoseFrame,
  type PoseLandmark,
} from '@workspace/shared';

/** A standing person in metres, `y` down, seen from the front. */
function frame(timeMs: number, hipDrop = 0, leftWristUp = 0): PoseFrame {
  const points: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0,
    y: 0,
    z: 0,
    visibility: 1,
  }));
  const put = (id: number, x: number, y: number) => {
    points[id] = { x, y, z: 0, visibility: 1 };
  };
  put(0, 0, -0.65 + hipDrop);
  put(POSE_LANDMARK.leftShoulder, 0.2, -0.5 + hipDrop);
  put(POSE_LANDMARK.rightShoulder, -0.2, -0.5 + hipDrop);
  put(POSE_LANDMARK.leftWrist, 0.25, -leftWristUp);
  put(POSE_LANDMARK.rightWrist, -0.25, 0);
  put(POSE_LANDMARK.leftHip, 0.15, hipDrop);
  put(POSE_LANDMARK.rightHip, -0.15, hipDrop);
  put(POSE_LANDMARK.leftKnee, 0.2, 0.4);
  put(POSE_LANDMARK.rightKnee, -0.2, 0.4);
  put(POSE_LANDMARK.leftAnkle, 0.15, 0.8);
  put(POSE_LANDMARK.rightAnkle, -0.15, 0.8);
  return { timeMs, landmarks: points, worldLandmarks: points };
}

const bottom = { phase: 'bottom' as const, finishedReps: [] };

it('reads which hand is higher and how far the knees are outside the feet', () => {
  const tracker = createReadingsTracker({ exercise: 'squat', view: 'front' });
  const { readings, heightCm } = tracker.update(frame(0, 0, 0.05), bottom);
  expect(heightCm).toBe(80);
  expect(readings).toEqual([
    { id: 'tilt', value: 5, side: 'left' },
    { id: 'hips', value: 0, side: null },
    { id: 'shoulders', value: 0, side: null },
    { id: 'knees', value: 10, side: null },
  ]);
});

it('measures speed upwards and keeps a finished rep apart from the next', () => {
  const tracker = createReadingsTracker({ exercise: 'squat', view: 'front' });
  let last = tracker.update(frame(0, 0.4), bottom);
  // The hips rise 40 cm in one second.
  for (let i = 1; i <= 10; i += 1) {
    last = tracker.update(frame(i * 100, 0.4 - i * 0.04), {
      phase: 'lift',
      finishedReps: [],
    });
  }
  expect(last.speed).toBeCloseTo(0.4, 2);
  expect(last.current.liftMs).toBe(1000);
  expect(last.current.peakSpeed).toBeCloseTo(0.4, 2);
  const next = tracker.update(frame(1100), {
    phase: 'top',
    finishedReps: [{} as never],
  });
  expect(next.previous?.liftMs).toBe(1000);
  expect(next.current.liftMs).toBe(0);
});

it('gives nothing for a body part it cannot see', () => {
  const hidden = frame(0);
  hidden.worldLandmarks![POSE_LANDMARK.leftWrist]!.visibility = 0.1;
  const tracker = createReadingsTracker({ exercise: 'squat', view: 'front' });
  expect(tracker.update(hidden, bottom).readings[0]?.value).toBeNull();
});

it('numbers the markers in the same order as the rows', () => {
  for (const view of ['front', 'side', 'diagonal'] as const) {
    const { markers } = formOverlay(frame(0).landmarks, view);
    expect(markers.map((m) => m.id)).toEqual(readingIdsFor(view));
    expect(markers.map((m) => m.number)).toEqual(
      readingIdsFor(view).map((_, i) => i + 1)
    );
  }
});

it('thins a long graph but keeps each rep mark and the last point', () => {
  const points = Array.from({ length: 3000 }, (_, i) => ({
    i,
    ...(i === 1501 ? { rep: 1 } : {}),
  }));
  const thinned = thinGraphPoints(points);
  expect(thinned.length).toBeLessThanOrEqual(302);
  expect(thinned.some((p) => p.rep === 1)).toBe(true);
  expect(thinned.at(-1)?.i).toBe(2999);
});
