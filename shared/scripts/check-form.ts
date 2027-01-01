// Developer tool: runs rep counter + form engine per split view part on a landmark JSON file.
//   node scripts/check-form.ts <landmarks.json> <squat|deadlift> [front|side|diagonal]
import { readFileSync } from 'node:fs';
import {
  FORM_EXERCISES,
  REP_EXERCISE_DEFAULTS,
  createFormEngine,
  createRepCounter,
  splitByView,
  type FormExercise,
  type FormView,
  type PoseFrame,
} from '../src/repCounting/index.ts';

interface LandmarkFile {
  width: number;
  height: number;
  frames: PoseFrame[];
}

const [file, name, viewArg] = process.argv.slice(2);
const exercise = FORM_EXERCISES.find((key) => key === name) as
  FormExercise | undefined;
if (!file || !exercise) {
  console.error(
    `Usage: node scripts/check-form.ts <landmarks.json> <${FORM_EXERCISES.join('|')}> [front|side|diagonal]`
  );
  process.exit(1);
}

const recording = JSON.parse(readFileSync(file, 'utf8')) as LandmarkFile;
const aspectRatio = recording.width / recording.height;
const defaults = REP_EXERCISE_DEFAULTS[exercise];

const parts = viewArg
  ? [
      {
        startMs: recording.frames[0]?.timeMs ?? 0,
        endMs: recording.frames.at(-1)?.timeMs ?? 0,
        startIndex: 0,
        endIndex: Math.max(0, recording.frames.length - 1),
        suggestedView: viewArg as FormView,
      },
    ]
  : splitByView(recording.frames, aspectRatio);

console.log(`parts=${parts.length}`);

parts.forEach((part, index) => {
  const partFrames = recording.frames.slice(part.startIndex, part.endIndex + 1);
  const counter = createRepCounter({
    ...defaults,
    aspectRatio,
    autoStart: true,
    acceptJumps: true,
  });
  const engine = createFormEngine({
    exercise,
    view: part.suggestedView,
    aspectRatio,
  });

  for (const frame of partFrames) {
    const snap = counter.update(frame);
    engine.update(frame, snap);
  }
  const counted = counter.finish();
  const result = engine.finish();

  console.log(
    JSON.stringify({
      part: index + 1,
      view: part.suggestedView,
      fromSec: Number((part.startMs / 1000).toFixed(2)),
      toSec: Number((part.endMs / 1000).toFixed(2)),
      frames: partFrames.length,
      countedReps: counted.count,
      shortReps: counted.shortReps,
      cameraMoved: result.cameraMoved,
      referenceSource: result.referenceSource,
      cues: result.cues,
      reps: result.reps.map((r) => ({
        rep: r.rep,
        lowerMs: r.lowerMs,
        liftMs: r.liftMs,
        depth: r.depth !== null ? Number(r.depth.toFixed(3)) : null,
        speedVsFirst:
          r.speedVsFirst !== null ? Number(r.speedVsFirst.toFixed(2)) : null,
        off: r.off,
        checks: Object.fromEntries(
          Object.entries(r.checks).map(([k, v]) => [
            k,
            v !== undefined ? Number(v.toFixed(2)) : undefined,
          ])
        ),
      })),
      summary: result.summary,
    })
  );
});
