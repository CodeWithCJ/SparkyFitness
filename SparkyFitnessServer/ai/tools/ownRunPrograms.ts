import {
  customProgramId,
  customProgramStyle,
  customRunProgramInputSchema,
  distanceStep,
  planMinutes,
  STEP_METERS_PER_MILE,
  type CustomRunProgramInput,
  type CustomRunProgramResponse,
  type IntervalStep,
} from '@workspace/shared';
import { actorUserIdFor } from '../../db/poolManager.js';
import {
  createCustomRunProgram,
  CustomRunProgramLimitError,
  CustomRunProgramStaleError,
  deleteCustomRunProgram,
  getRunProgram,
  listCustomRunPrograms,
  updateCustomRunProgram,
} from '../../models/runProgramRepository.js';
import { ERRORS, formatZodError } from './errors.js';
import { confirmFirst, formatConfirmation } from './formatting.js';
import type {
  ManageRunProgramInput,
  OwnProgramStep,
  OwnProgramWorkout,
} from './schemas/runProgram.js';

export type OwnRunProgramInput = Extract<
  ManageRunProgramInput,
  { action: `${string}_own_run_program${string}` }
>;
const STALE_PROGRAM =
  'That program was saved since it was read. Nothing was changed. Call get_own_run_program again.';
type ProgramWorkout = CustomRunProgramInput['workouts'][number];
type Activity = CustomRunProgramInput['activity'];

/** Most steps one workout may hold once its repeats are unrolled. */
const MAX_WORKOUT_STEPS = 200;
const TOO_MANY_STEPS = `A workout can hold at most ${MAX_WORKOUT_STEPS} steps once repeats are counted out. Nothing was saved.`;
// Counted before anything is unrolled, so a huge repeat cannot be built first.
const unrolledSteps = (workout: OwnProgramWorkout): number =>
  workout.steps.reduce(
    (total, step) =>
      total + ('repeat' in step ? step.repeat * step.steps.length : 1),
    0
  );

const clock = (totalSeconds: number): string =>
  `${Math.floor(totalSeconds / 60)}:${String(Math.round(totalSeconds % 60)).padStart(2, '0')}`;

/** One step as the app stores it. The schema has checked what goes together. */
function toStep(step: OwnProgramStep): IntervalStep {
  const meters =
    step.distance_m ??
    (step.distance_mi === undefined
      ? undefined
      : step.distance_mi * STEP_METERS_PER_MILE);
  const base: IntervalStep =
    meters === undefined
      ? {
          kind: step.kind,
          seconds: Math.round((step.minutes ?? 0) * 60 + (step.seconds ?? 0)),
        }
      : distanceStep(
          step.kind,
          meters,
          step.distance_mi === undefined ? 'm' : 'mi'
        );
  if (step.pace && base.meters) {
    // The expected time follows the pace asked for, not the usual guess.
    base.seconds = Math.round(
      (((step.pace.minSecondsPerKm + step.pace.maxSecondsPerKm) / 2) *
        base.meters) /
        1000
    );
  }
  return {
    ...base,
    ...(step.pace ? { pace: step.pace } : {}),
    ...(step.heart_rate ? { heartRate: step.heart_rate } : {}),
    ...(step.effort ? { effort: step.effort } : {}),
  };
}

function toWorkout(
  workout: OwnProgramWorkout,
  activity: Activity
): ProgramWorkout {
  return {
    ...(workout.title ? { title: workout.title } : {}),
    plan: {
      style:
        activity === 'walk'
          ? customProgramStyle(activity)
          : (workout.style ?? customProgramStyle(activity)),
      steps: workout.steps.flatMap((step) =>
        'repeat' in step
          ? Array.from({ length: step.repeat }, () =>
              step.steps.map(toStep)
            ).flat()
          : [toStep(step)]
      ),
    },
  };
}

function describeStep(step: IntervalStep): string {
  const length = step.meters
    ? step.unit === 'mi'
      ? `${Number((step.meters / STEP_METERS_PER_MILE).toFixed(2))} mi`
      : `${step.meters} m`
    : `${clock(step.seconds)} min`;
  return [
    `${step.kind} ${length}`,
    step.effort,
    step.pace &&
      `pace ${clock(step.pace.minSecondsPerKm)}-${clock(step.pace.maxSecondsPerKm)}/km`,
    step.heartRate &&
      `heart rate ${step.heartRate.minBpm}-${step.heartRate.maxBpm}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The steps on one line, with repeats folded: "6x(work 400 m, recovery 1:30 min)". */
export function describeSteps(steps: readonly IntervalStep[]): string {
  const texts = steps.map(describeStep);
  const parts: string[] = [];
  let at = 0;
  while (at < texts.length) {
    let size = 1;
    let times = 1;
    for (let length = 1; length <= 4; length++) {
      const group = texts.slice(at, at + length).join();
      let count = 1;
      while (
        texts.slice(at + count * length, at + (count + 1) * length).join() ===
          group &&
        at + (count + 1) * length <= texts.length
      ) {
        count++;
      }
      if (count > 1 && count * length > size * times) {
        size = length;
        times = count;
      }
    }
    const group = texts.slice(at, at + size).join(', ');
    parts.push(times > 1 ? `${times}x(${group})` : group);
    at += size * times;
  }
  return parts.join(', ');
}

const describeWorkouts = (workouts: readonly ProgramWorkout[]): string =>
  workouts
    .map(
      (workout, i) =>
        `${i + 1}. ${workout.title ? `${workout.title}, ` : ''}${planMinutes(workout.plan)} min: ${describeSteps(workout.plan.steps)}`
    )
    .join('\n');

const describeProgram = (program: CustomRunProgramResponse): string =>
  `# ${program.name} (program_id ${customProgramId(program.id)}, program_version ${program.updated_at})
Recorded as a ${program.activity}. ${program.workouts.length} workouts, done in this order:
${describeWorkouts(program.workouts)}`;

/** The workouts after the edits; null when an edit names one there is not. */
function applyEdits(
  current: readonly ProgramWorkout[],
  edits: readonly { number: number; workout: OwnProgramWorkout | null }[],
  activity: Activity
): ProgramWorkout[] | null {
  // Every number means the list as it was read, so removals come out last.
  const next: (ProgramWorkout | null)[] = [...current];
  for (const edit of [...edits].sort((a, b) => a.number - b.number)) {
    if (edit.number > next.length + (edit.workout ? 1 : 0)) return null;
    next[edit.number - 1] = edit.workout && toWorkout(edit.workout, activity);
  }
  return next.filter((workout) => workout !== null);
}

/** Reads and writes the person's own run programs for sparky_manage_run_program. */
export async function manageOwnRunPrograms(
  userId: string,
  args: OwnRunProgramInput
): Promise<string> {
  const actor = actorUserIdFor(userId);

  if (args.action === 'create_own_run_program') {
    if (args.workouts.some((w) => unrolledSteps(w) > MAX_WORKOUT_STEPS)) {
      return ERRORS.VALIDATION(TOO_MANY_STEPS);
    }
    const input = customRunProgramInputSchema.safeParse({
      name: args.name,
      activity: args.activity,
      workouts: args.workouts.map((w) => toWorkout(w, args.activity)),
    });
    if (!input.success) return formatZodError(input.error);
    if (args.confirmed !== true) {
      return confirmFirst(
        `This will save "${input.data.name}" to the user's own programs, without starting it:\n${describeWorkouts(input.data.workouts)}\n`
      );
    }
    try {
      const created = await createCustomRunProgram(userId, input.data, actor);
      return `${formatConfirmation('Program saved. It has not been started; offer to start it with start_run_program.')}\n\n${describeProgram(created)}`;
    } catch (error) {
      if (error instanceof CustomRunProgramLimitError) {
        return ERRORS.VALIDATION(
          'The user has the most own programs they can keep. Nothing was saved. They can delete one first.'
        );
      }
      throw error;
    }
  }

  const programs = await listCustomRunPrograms(userId, actor);
  if (args.action === 'list_own_run_programs') {
    return programs.length === 0
      ? 'The user has no run programs of their own.'
      : programs
          .map(
            (p) =>
              `- ${p.name} (program_id ${customProgramId(p.id)}): ${p.workouts.length} workouts, recorded as a ${p.activity}`
          )
          .join('\n');
  }

  const program = programs.find((p) => p.id === args.program_id);
  if (!program) {
    return ERRORS.VALIDATION(
      'The user has no program of their own with that program_id. Call list_own_run_programs.'
    );
  }
  if (args.action === 'get_own_run_program') return describeProgram(program);

  const followed =
    (await getRunProgram(userId, actor))?.program_id ===
    customProgramId(program.id);

  if (args.action === 'delete_own_run_program') {
    if (args.confirmed !== true) {
      return confirmFirst(
        `This will delete "${program.name}" from the user's own programs. It cannot be undone.${
          followed ? ' They are following it now and keep that copy.' : ''
        }`
      );
    }
    return (await deleteCustomRunProgram(userId, program.id, actor))
      ? formatConfirmation(`"${program.name}" was deleted.`)
      : ERRORS.VALIDATION('That program was already deleted.');
  }

  if (args.program_version !== program.updated_at) {
    return ERRORS.VALIDATION(STALE_PROGRAM);
  }
  const activity = args.activity ?? program.activity;
  const current: ProgramWorkout[] = program.workouts.map(({ title, plan }) => ({
    ...(title ? { title } : {}),
    plan:
      activity === program.activity
        ? plan
        : { ...plan, style: customProgramStyle(activity) },
  }));
  const sent =
    args.workouts ??
    (args.edits ?? []).flatMap((e) => (e.workout ? [e.workout] : []));
  if (sent.some((w) => unrolledSteps(w) > MAX_WORKOUT_STEPS)) {
    return ERRORS.VALIDATION(TOO_MANY_STEPS);
  }
  const workouts = args.workouts
    ? args.workouts.map((w) => toWorkout(w, activity))
    : applyEdits(current, args.edits ?? [], activity);
  if (!workouts) {
    return ERRORS.VALIDATION(
      `The program has ${current.length} workouts. Change or remove one of those, or add the next one as number ${current.length + 1}.`
    );
  }
  const input = customRunProgramInputSchema.safeParse({
    name: args.name ?? program.name,
    activity,
    workouts,
  });
  if (!input.success) return formatZodError(input.error);
  if (args.confirmed !== true) {
    return confirmFirst(
      `This will change "${program.name}".${
        followed
          ? ' The user is following it: their copy changes too, earlier adjustments to it are replaced, and they keep their place by number.'
          : ''
      } Afterwards "${input.data.name}" (recorded as a ${activity}) is:\n${describeWorkouts(input.data.workouts)}\n`
    );
  }
  let updated: Awaited<ReturnType<typeof updateCustomRunProgram>>;
  try {
    updated = await updateCustomRunProgram(
      userId,
      program.id,
      input.data,
      actor,
      args.program_version
    );
  } catch (error) {
    if (error instanceof CustomRunProgramStaleError) {
      return ERRORS.VALIDATION(STALE_PROGRAM);
    }
    throw error;
  }
  return updated
    ? `${formatConfirmation('Program changed.')}\n\n${describeProgram(updated)}`
    : ERRORS.VALIDATION('That program was deleted. Nothing was changed.');
}
