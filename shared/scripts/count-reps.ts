// Developer tool: counts reps in a landmark JSON file with the shipped counter.
//   node scripts/count-reps.ts <landmarks.json> <exercise> [--timeline]
// The file holds { width, height, frames: PoseFrame[] }; exercises are the
// REP_EXERCISES keys. Keep recordings of other people's videos out of the repo.
import { readFileSync } from 'node:fs';
import {
  REP_EXERCISES,
  REP_EXERCISE_DEFAULTS,
  createRepCounter,
  readJoint,
  type PoseFrame,
} from '../src/repCounting/index.ts';

interface LandmarkFile {
  width: number;
  height: number;
  frames: PoseFrame[];
}

const [file, name, flag] = process.argv.slice(2);
const exercise = REP_EXERCISES.find((key) => key === name);
if (!file || !exercise) {
  console.error(
    `Usage: node scripts/count-reps.ts <landmarks.json> <${REP_EXERCISES.join('|')}> [--timeline]`
  );
  process.exit(1);
}

const recording = JSON.parse(readFileSync(file, 'utf8')) as LandmarkFile;
const defaults = REP_EXERCISE_DEFAULTS[exercise];
const aspectRatio = recording.width / recording.height;
const counter = createRepCounter({
  ...defaults,
  aspectRatio,
  autoStart: true,
  acceptJumps: true,
});

let clear = 0;
let before = '';
for (const frame of recording.frames) {
  const seen = (['left', 'right'] as const).map(
    (side) => readJoint(frame, defaults.joint, side, aspectRatio)?.visibility
  );
  if (seen.some((visibility) => (visibility ?? 0) >= 0.5)) clear += 1;
  const now = counter.update(frame);
  const line = `${now.state} ${now.pauseReason ?? ''} count=${now.count} short=${now.shortReps}`;
  if (flag === '--timeline' && line !== before) {
    console.log(`${(frame.timeMs / 1000).toFixed(2)}s ${line}`);
  }
  before = line;
}
const { count, shortReps, certain, unsureReasons } = counter.finish();
console.log(
  JSON.stringify({
    count,
    shortReps,
    certain,
    unsureReasons,
    clearFrames: Number((clear / recording.frames.length).toFixed(3)),
  })
);
