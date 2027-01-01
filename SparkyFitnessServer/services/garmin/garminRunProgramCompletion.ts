import { addDays } from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  completeRunProgramWorkout,
  getRunProgram,
  rateRunProgramWorkout,
} from '../../models/runProgramRepository.js';
import { describeError } from '../../utils/errors.js';
import { garminWorkoutName, isActivityOfWorkout } from './garminWorkoutName.js';

/** A Garmin activity stored for the first time by a sync. */
export interface NewGarminActivity {
  entryId: string;
  name: string;
  day: string;
  /** Local start as Garmin sent it, to take the runs in the order they were run. */
  startedAt: string;
  minutes: number;
}

/** Older runs belong to an earlier go at the program, such as a history import. */
const MAX_AGE_DAYS = 7;

/** A run ends a workout once it covers this share of it before the cool-down. */
const MIN_DONE_SHARE = 0.8;

/** Every sent workout name carries its week and day, so other runs cost no read. */
const PROGRAM_NAME = /W\d+D\d+/;

/**
 * Ticks off the run program's workouts that were run from the watch: a synced
 * activity named after the workout that is due, and long enough to be it.
 * Only activities new to the diary are taken, so a re-sync never completes a
 * week the person went back to repeat. Runs after the sync has committed and
 * never throws: the activity itself is already saved.
 */
export async function completeRunProgramFromGarmin(
  userId: string,
  activities: readonly NewGarminActivity[],
  today: string
): Promise<number> {
  const oldest = addDays(today, -MAX_AGE_DAYS);
  const runs = activities
    .filter((run) => PROGRAM_NAME.test(run.name) && run.day >= oldest)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  if (runs.length === 0) return 0;

  let completed = 0;
  try {
    let program = await getRunProgram(userId);
    for (const run of runs) {
      if (!program?.enabled) break;
      const index = program.next_index;
      const due = program.workouts[index];
      if (!due) break;
      const name = garminWorkoutName(
        program.name,
        due.week,
        due.day,
        due.title ?? null,
        program.program_id
      );
      if (!isActivityOfWorkout(run.name, name)) continue;
      const neededSeconds = due.plan.steps
        .filter((step) => step.kind !== 'cooldown')
        .reduce((sum, step) => sum + step.seconds, 0);
      if (run.minutes * 60 < neededSeconds * MIN_DONE_SHARE) continue;

      const options = {
        programId: program.program_id,
        day: run.day,
        entryId: run.entryId,
        revision: program.updated_at,
        requireEntry: true,
      };
      const moved = await completeWhenFree(() =>
        completeRunProgramWorkout(userId, index, undefined, options)
      );
      // Null: marked done or changed elsewhere since it was read, perhaps
      // while this write waited. The rest of the batch was matched against the
      // old progression, so it stops; a later sync reads the program afresh.
      if (!moved) break;
      completed++;
      program = moved;
    }
  } catch (error) {
    log(
      'warn',
      `[garminRunProgramCompletion] Could not complete run program workouts for user ${userId}: ${describeError(error)}`
    );
  }
  return completed;
}

/**
 * The write waits briefly for the training lock (a better week being applied).
 * A resync does not come back to a run it has already read, so a lock that
 * timed out (55P03) is tried again a few times before giving up.
 */
async function completeWhenFree<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code !== '55P03' || attempt >= 3) throw error;
    }
  }
}

/** A synced activity with a rating, given on the watch or in SparkyFitness. */
export interface RatedGarminActivity {
  entryId: string;
  effort: number;
}

/**
 * Answers "How hard was that?" for program workouts done as one of these
 * activities, so the program can suggest a repeat or a skip without asking.
 * An answer given since the workout was done is kept. Works from the
 * program's own record of which entry finished which workout, so a rating
 * added in Garmin Connect after the first sync counts too. Never throws.
 */
export async function rateRunProgramFromGarmin(
  userId: string,
  activities: readonly RatedGarminActivity[]
): Promise<number> {
  if (activities.length === 0) return 0;
  const efforts = new Map(activities.map((a) => [a.entryId, a.effort]));
  let rated = 0;
  try {
    const program = await getRunProgram(userId);
    if (!program?.enabled) return 0;
    // The newest entry of a workout that was repeated.
    const latest = new Map(program.completion_log.map((c) => [c.index, c]));
    for (const [index, completion] of latest) {
      const effort = efforts.get(completion.entry_id);
      if (effort === undefined || index >= program.next_index) continue;
      const answered = program.effort_log.some(
        (entry) =>
          entry.index === index &&
          Date.parse(entry.at) >= Date.parse(completion.at)
      );
      if (answered) continue;
      const saved = await rateRunProgramWorkout(
        userId,
        index,
        effort,
        undefined,
        program.program_id,
        completion.at
      );
      if (saved) rated++;
    }
  } catch (error) {
    log(
      'warn',
      `[garminRunProgramCompletion] Could not rate run program workouts for user ${userId}: ${describeError(error)}`
    );
  }
  return rated;
}
