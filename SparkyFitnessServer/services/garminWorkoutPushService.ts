import { z } from 'zod';
import {
  programActivity,
  addDays,
  compareDays,
  dayOfWeek,
  isPausedDay,
  projectRuns,
  todayInZone,
  zone2TargetBand,
  type HeartRateBand,
  type RunProgramNextResponse,
} from '@workspace/shared';
import heartRateZoneService from './heartRateZoneService.js';
import garminExerciseLinkRepository, {
  type GarminExerciseLink,
} from '../models/garminExerciseLinkRepository.js';
import { log } from '../config/logging.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { garminWorkoutName } from './garmin/garminWorkoutName.js';
import { getRunProgramWithTimeOff } from './trainingBreakService.js';
import { getWorkoutPresetById } from '../models/workoutPresetRepository.js';
import {
  getActiveWorkoutPlanForDate,
  getWorkoutPlanTemplateById,
  type WorkoutPlanTemplateRow,
} from '../models/workoutPlanTemplateRepository.js';
import garminConnectService, {
  GarminLinkChangedError,
  type GarminExerciseMatch,
  type GarminLinkSession,
  type GarminLinkStopReason,
  type GarminStrengthPlanWorkout,
} from '../integrations/garminconnect/garminConnectService.js';

type NextWorkout = NonNullable<RunProgramNextResponse['workout']>;
type ProgramStep = NextWorkout['steps'][number];

/** One step as the Garmin microservice's `/workouts/push_run` takes it. */
export interface GarminRunStep {
  kind: ProgramStep['kind'];
  seconds: number;
  meters?: number;
  pace_min_seconds_per_km?: number;
  pace_max_seconds_per_km?: number;
  heart_rate_min_bpm?: number;
  heart_rate_max_bpm?: number;
}

export type PushNextRunWorkoutResult =
  | { status: 'no_workout' }
  | {
      status: 'pushed';
      workoutId: number | string;
      date: string;
      name: string;
      steps: number;
    };

/** A Zone 2 step that falls back to the person's range: a work or recovery
 * step with no band of its own. */
function usesZone2Fallback(step: ProgramStep): boolean {
  return (
    step.effort === 'zone2' &&
    !step.heartRate &&
    (step.kind === 'work' || step.kind === 'recovery')
  );
}

/**
 * The person's Zone 2 range when a workout has a step that falls back to it,
 * otherwise null without reading their zones. A failed zone read also gives
 * null, so the workout is still sent without the band.
 */
async function loadZone2Band(
  userId: string,
  workouts: readonly { plan: { steps: ProgramStep[] } }[]
): Promise<HeartRateBand | null> {
  const needed = workouts.some((workout) =>
    workout.plan.steps.some(usesZone2Fallback)
  );
  if (!needed) return null;
  try {
    return zone2TargetBand(
      await heartRateZoneService.resolveZonesForUser(userId)
    );
  } catch {
    // The band is a bonus target; the workout still goes up as time only.
    return null;
  }
}

/**
 * The person's own paces and heart-rate bands travel as watch targets, and a
 * Zone 2 work or recovery step without its own band is held to their Zone 2
 * range. A step with
 * any other effort (the built-in programs) goes up as time only. The Garmin
 * service uses a pace before a heart rate, except indoors.
 */
export function toGarminRunSteps(
  steps: ProgramStep[],
  zone2: HeartRateBand | null = null
): GarminRunStep[] {
  return steps.map((step) => {
    const heartRate =
      step.heartRate ?? (usesZone2Fallback(step) ? zone2 : null);
    return {
      kind: step.kind,
      seconds: step.seconds,
      ...(step.meters ? { meters: step.meters } : {}),
      ...(step.pace
        ? {
            pace_min_seconds_per_km: step.pace.minSecondsPerKm,
            pace_max_seconds_per_km: step.pace.maxSecondsPerKm,
          }
        : {}),
      ...(heartRate
        ? {
            heart_rate_min_bpm: heartRate.minBpm,
            heart_rate_max_bpm: heartRate.maxBpm,
          }
        : {}),
    };
  });
}

/**
 * Sends the run program's next workout to Garmin Connect, scheduled on `date`
 * (the person's today by default). Garmin Connect delivers it to the watch.
 */
export async function pushNextRunWorkoutToGarmin(
  userId: string,
  authenticatedUserId: string,
  date?: string,
  indoor = false
): Promise<PushNextRunWorkoutResult> {
  const program = await getRunProgramWithTimeOff(userId, authenticatedUserId);
  const due = program?.enabled ? program.workouts[program.next_index] : null;
  if (!program || !due) return { status: 'no_workout' };

  const activity = program.activity ?? programActivity(program.program_id);
  // The Garmin push builds run and walk workouts only. A ride is not sent,
  // never sent as a run.
  if (activity === 'ride') return { status: 'no_workout' };

  const day = date ?? todayInZone(await loadUserTimezone(userId));
  const name = garminWorkoutName(
    program.name,
    due.week,
    due.day,
    due.title ?? null,
    program.program_id
  );
  const steps = toGarminRunSteps(
    due.plan.steps,
    await loadZone2Band(userId, [due])
  );
  const workoutId = await garminConnectService.pushRunWorkout(userId, {
    name,
    date: day,
    activity,
    indoor,
    steps,
  });
  return { status: 'pushed', workoutId, date: day, name, steps: steps.length };
}

export type GarminPushStoppedReason = GarminLinkStopReason;

export type PushRunWeekResult =
  | { status: 'no_workout' }
  | {
      status: 'pushed';
      workouts: {
        date: string;
        name: string;
        workoutId: number | string;
        replaced: boolean;
      }[];
      /** Present when a multi-batch send stopped early after the Garmin link changed or was removed. */
      partial?: true;
      stoppedReason?: GarminPushStoppedReason;
      remainingWorkouts?: number;
    };

/** Days ahead (today included) a week push schedules. */
const WEEK_DAYS = 7;

/** The Garmin service takes this many workouts per request. */
const PUSH_BATCH_SIZE = 14;

/** `week`: the next 7 days. `program`: every workout the program has left. */
export type PushRunScope = 'week' | 'program';

/**
 * Sends the run program's workouts for the coming week (or all it has left,
 * with `scope: 'program'`) to Garmin Connect, each
 * on the day the program's calendar puts it. With no weekdays chosen the
 * program only knows its next workout, so that one goes up for today.
 */
export async function pushRunProgramWeekToGarmin(
  userId: string,
  authenticatedUserId: string,
  indoor = false,
  scope: PushRunScope = 'week',
  linkSession?: GarminLinkSession
): Promise<PushRunWeekResult> {
  const program = await getRunProgramWithTimeOff(userId, authenticatedUserId);
  if (!program?.enabled || program.next_index >= program.workouts.length) {
    return { status: 'no_workout' };
  }
  const activity = program.activity ?? programActivity(program.program_id);
  if (activity === 'ride') return { status: 'no_workout' };
  const today = todayInZone(await loadUserTimezone(userId));
  const wholeProgram = scope === 'program';
  const lastDay = addDays(today, WEEK_DAYS - 1);
  const runs =
    program.run_days.length === 0
      ? isPausedDay(today, program.pauses)
        ? []
        : [{ index: program.next_index, day: today }]
      : projectRuns({
          total: program.workouts.length,
          next: program.next_index,
          schedule: {
            runDays: program.run_days,
            startDay: program.start_date,
            endDay: program.end_date,
            pauses: program.pauses,
          },
          today,
          doneToday: program.last_done_date === today,
          limit: wholeProgram ? program.workouts.length : WEEK_DAYS,
        }).filter((run) => wholeProgram || run.day <= lastDay);
  if (runs.length === 0) return { status: 'no_workout' };

  const zone2 = await loadZone2Band(
    userId,
    runs.flatMap((run) => program.workouts[run.index] ?? [])
  );
  const workouts = runs.flatMap((run) => {
    const due = program.workouts[run.index];
    if (!due) return [];
    return [
      {
        name: garminWorkoutName(
          program.name,
          due.week,
          due.day,
          due.title ?? null,
          program.program_id
        ),
        date: run.day,
        activity,
        indoor,
        steps: toGarminRunSteps(due.plan.steps, zone2),
      },
    ];
  });
  const session: GarminLinkSession = linkSession ?? { pinned: null };
  const pushed: Awaited<ReturnType<typeof garminConnectService.pushRunWeek>> =
    [];
  let stoppedReason: GarminPushStoppedReason | undefined;
  let remainingWorkouts = 0;
  for (let from = 0; from < workouts.length; from += PUSH_BATCH_SIZE) {
    try {
      pushed.push(
        ...(await garminConnectService.pushRunWeek(
          userId,
          workouts.slice(from, from + PUSH_BATCH_SIZE),
          session
        ))
      );
    } catch (error: unknown) {
      if (error instanceof GarminLinkChangedError && pushed.length > 0) {
        stoppedReason = error.reason;
        remainingWorkouts = workouts.length - from;
        break;
      }
      throw error;
    }
  }
  return {
    status: 'pushed',
    workouts: pushed,
    ...(stoppedReason
      ? { partial: true as const, stoppedReason, remainingWorkouts }
      : {}),
  };
}

const num = z.coerce.number().nullable();

/** What the push reads of a saved workout; weights are kilograms. */
const presetForGarminSchema = z.object({
  name: z.string().max(255),
  // Capped so one oversized preset cannot tie up the shared Garmin service.
  exercises: z
    .array(
      z.object({
        exercise_id: z.string().nullish(),
        exercise_name: z.string().max(200),
        modality: z.string().nullish(),
        sets: z
          .array(
            z.object({
              reps: num,
              weight: num,
              duration: num,
              rest_time: num,
            })
          )
          .max(60),
      })
    )
    .max(60),
});

/** Distance-based sets (weighted carries) have no rep or time Garmin can show. */
function hasDistanceSets(exercises: PresetExercises): boolean {
  return exercises.some((exercise) => exercise.modality === 'weight_distance');
}

/**
 * Only the person's own saved workouts are copied to their Garmin account: a
 * family member's shared one is readable but not theirs to export.
 */
function isOwnPreset(row: unknown, userId: string): boolean {
  const owner = (row as { user_id?: unknown } | null)?.user_id;
  return owner === undefined || String(owner) === String(userId);
}

type PresetExercises = z.infer<typeof presetForGarminSchema>['exercises'];

/** A saved workout's exercises as the Garmin service takes them (kg, blanks as null). */
function toGarminStrengthExercises(
  exercises: PresetExercises
): GarminStrengthPlanWorkout['exercises'] {
  return exercises.map((exercise) => ({
    name: exercise.exercise_name,
    sets: exercise.sets.map((set) => ({
      reps: set.reps && set.reps > 0 ? set.reps : null,
      weight_kg: set.weight && set.weight > 0 ? set.weight : null,
      duration_seconds: set.duration && set.duration > 0 ? set.duration : null,
      // An explicit 0 means no rest; a blank (null) takes the builder's default.
      rest_seconds:
        typeof set.rest_time === 'number' && set.rest_time >= 0
          ? set.rest_time
          : null,
    })),
  }));
}

/** One exercise of a sent workout and what it is on Garmin. */
interface SentExercise {
  exerciseId: string | null | undefined;
  match: GarminExerciseMatch | undefined;
}

/**
 * Remembers what each sent exercise is on Garmin, so the sync logs it under
 * the same exercise when it comes back. Where one send holds two exercises
 * under one Garmin code, nothing says which of them comes back, so neither is
 * remembered. The workout is already on Garmin, so a failure is only logged.
 */
async function rememberSentExercises(
  userId: string,
  sent: SentExercise[]
): Promise<void> {
  const byCode = new Map<string, GarminExerciseLink>();
  const shared = new Map<string, GarminExerciseLink>();
  for (const { exerciseId, match } of sent) {
    if (!exerciseId || !match) continue;
    const key = `${match.category}/${match.exercise}`;
    const link = { ...match, exerciseId };
    const earlier = byCode.get(key);
    if (earlier && earlier.exerciseId !== exerciseId) shared.set(key, link);
    byCode.set(key, link);
  }
  for (const key of shared.keys()) byCode.delete(key);
  try {
    await garminExerciseLinkRepository.saveLinks(
      userId,
      [...byCode.values()],
      [...shared.values()]
    );
  } catch (error: unknown) {
    log(
      'error',
      `Error remembering the exercises sent to Garmin for user ${userId}:`,
      error
    );
  }
}

export type PushStrengthWorkoutResult =
  | { status: 'not_found' }
  | { status: 'unsupported' }
  | { status: 'empty' }
  | {
      status: 'pushed';
      workoutId: number | string;
      date: string;
      name: string;
      exercises: number;
      unmatched: string[];
    };

/** Sends a saved strength workout to Garmin Connect, scheduled on `date`. */
export async function pushPresetToGarmin(
  userId: string,
  presetId: number | string,
  date?: string
): Promise<PushStrengthWorkoutResult> {
  const row: unknown = await getWorkoutPresetById(presetId, userId);
  if (!isOwnPreset(row, userId)) return { status: 'not_found' };
  const parsed = presetForGarminSchema.safeParse(row);
  // A saved workout that is there but over the size limits is not "missing".
  if (!parsed.success) return { status: row ? 'unsupported' : 'not_found' };
  const preset = parsed.data;
  if (preset.exercises.length === 0) return { status: 'empty' };
  if (hasDistanceSets(preset.exercises)) return { status: 'unsupported' };

  const day = date ?? todayInZone(await loadUserTimezone(userId));
  const { workoutId, unmatched, matches } =
    await garminConnectService.pushStrengthWorkout(userId, {
      name: preset.name,
      date: day,
      exercises: toGarminStrengthExercises(preset.exercises),
    });
  await rememberSentExercises(
    userId,
    preset.exercises.map((exercise, index) => ({
      exerciseId: exercise.exercise_id,
      match: matches[index],
    }))
  );
  return {
    status: 'pushed',
    workoutId,
    date: day,
    name: preset.name,
    exercises: preset.exercises.length,
    unmatched,
  };
}

export type PushStrengthPlanResult =
  | { status: 'not_found' }
  | { status: 'unsupported' }
  | { status: 'too_large' }
  | { status: 'no_workout' }
  | {
      status: 'pushed';
      /** First and last day scheduled. */
      from: string;
      to: string;
      workouts: {
        name: string;
        workoutId: number | string;
        days: number;
        replaced: boolean;
        unmatched: string[];
      }[];
      /** Workouts of the plan with no exercises, which were left out. */
      skipped: string[];
      /** Present when a multi-batch send stopped early after the Garmin link changed or was removed. */
      partial?: true;
      stoppedReason?: GarminPushStoppedReason;
      remainingWorkouts?: number;
    };

/** Weeks a plan push schedules ahead when none is asked for. */
export const DEFAULT_PLAN_WEEKS = 4;
export const MAX_PLAN_WEEKS = 12;

/** The Garmin service takes this many workouts and days per request. */
const PLAN_BATCH_WORKOUTS = 20;
const PLAN_BATCH_DAYS = 120;
/** One push may cover this many workouts and days, however many batches that takes. */
const PLAN_MAX_WORKOUTS = 40;
const PLAN_MAX_DAYS = 300;
const PLAN_MAX_SETS = 1500;
/** Stored assignments a plan push will read before refusing the plan. */
const PLAN_MAX_ASSIGNMENTS = 500;
/** Active weekly plans a push will read before refusing. */
const PLAN_MAX_PLANS = 20;

/** A stored date as YYYY-MM-DD, whether the driver gave text or a Date. */
function planDay(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/**
 * Sends the saved workouts of a weekly workout plan to Garmin Connect,
 * scheduled on the plan's weekdays for the next `weeks` weeks (today
 * included, never past the plan's own end day). With no `planId` it uses the
 * weekly plans that are active today. A sequential plan has no weekdays, so
 * it is not sent. A workout on several weekdays is uploaded once.
 */
export async function pushWorkoutPlanToGarmin(
  userId: string,
  planId?: string | number,
  weeks: number = DEFAULT_PLAN_WEEKS,
  linkSession?: GarminLinkSession
): Promise<PushStrengthPlanResult> {
  const today = todayInZone(await loadUserTimezone(userId));
  const horizon = addDays(
    today,
    Math.min(
      Math.max(Math.trunc(weeks) || DEFAULT_PLAN_WEEKS, 1),
      MAX_PLAN_WEEKS
    ) *
      7 -
      1
  );

  let plans: WorkoutPlanTemplateRow[];
  if (planId !== undefined) {
    const plan = await getWorkoutPlanTemplateById(planId, userId);
    if (!plan) return { status: 'not_found' };
    if (plan.schedule_type !== 'weekly') return { status: 'unsupported' };
    plans = [plan];
  } else {
    plans = (await getActiveWorkoutPlanForDate(userId, today)).filter(
      (plan) => plan.schedule_type === 'weekly'
    );
  }

  plans = plans.filter((plan) => (plan.assignments?.length ?? 0) > 0);
  if (plans.length > PLAN_MAX_PLANS) return { status: 'too_large' };
  if (
    plans.reduce((sum, plan) => sum + (plan.assignments?.length ?? 0), 0) >
    PLAN_MAX_ASSIGNMENTS
  ) {
    return { status: 'too_large' };
  }

  // preset id -> the days it is scheduled on
  const daysByPreset = new Map<string, Set<string>>();
  for (const plan of plans) {
    const start = planDay(plan.start_date);
    const first = start && compareDays(start, today) > 0 ? start : today;
    const end = planDay(plan.end_date);
    const last = end && compareDays(end, horizon) < 0 ? end : horizon;
    // The plan's days for each weekday, worked out once however many
    // assignments use that weekday.
    const daysOfWeek = new Map<number, string[]>();
    for (let day = first; compareDays(day, last) <= 0; day = addDays(day, 1)) {
      const weekday = dayOfWeek(day);
      daysOfWeek.set(weekday, [...(daysOfWeek.get(weekday) ?? []), day]);
    }
    for (const a of plan.assignments ?? []) {
      if (
        a.workout_preset_id === null ||
        a.workout_preset_id === undefined ||
        a.day_of_week === null ||
        a.day_of_week === undefined
      ) {
        continue;
      }
      const key = String(a.workout_preset_id);
      const days = daysByPreset.get(key) ?? new Set<string>();
      for (const day of daysOfWeek.get(a.day_of_week) ?? []) days.add(day);
      daysByPreset.set(key, days);
    }
  }

  const items: GarminStrengthPlanWorkout[] = [];
  const presetExercises = new Map<GarminStrengthPlanWorkout, PresetExercises>();
  const skipped: string[] = [];
  for (const [presetId, days] of daysByPreset) {
    if (days.size === 0) continue;
    const row: unknown = await getWorkoutPresetById(presetId, userId);
    if (!isOwnPreset(row, userId)) continue;
    const parsed = presetForGarminSchema.safeParse(row);
    if (!parsed.success) {
      // Over the size limits: say so instead of dropping it silently.
      const name = (row as { name?: unknown } | null)?.name;
      if (typeof name === 'string') skipped.push(name);
      continue;
    }
    const preset = parsed.data;
    if (preset.exercises.length === 0 || hasDistanceSets(preset.exercises)) {
      skipped.push(preset.name);
      continue;
    }
    const item: GarminStrengthPlanWorkout = {
      name: preset.name,
      dates: [...days].sort(),
      exercises: toGarminStrengthExercises(preset.exercises),
    };
    items.push(item);
    presetExercises.set(item, preset.exercises);
  }
  if (items.length === 0) return { status: 'no_workout' };
  const totalDays = items.reduce((sum, item) => sum + item.dates.length, 0);
  const totalSets = items.reduce(
    (sum, item) =>
      sum + item.exercises.reduce((n, ex) => n + ex.sets.length, 0),
    0
  );
  if (
    items.length > PLAN_MAX_WORKOUTS ||
    totalDays > PLAN_MAX_DAYS ||
    totalSets > PLAN_MAX_SETS
  ) {
    return { status: 'too_large' };
  }

  const batches: GarminStrengthPlanWorkout[][] = [];
  let batch: GarminStrengthPlanWorkout[] = [];
  let batchDays = 0;
  for (const item of items) {
    if (
      batch.length >= PLAN_BATCH_WORKOUTS ||
      batchDays + item.dates.length > PLAN_BATCH_DAYS
    ) {
      batches.push(batch);
      batch = [];
      batchDays = 0;
    }
    batch.push(item);
    batchDays += item.dates.length;
  }
  batches.push(batch);

  const session: GarminLinkSession = linkSession ?? { pinned: null };
  const workouts: Extract<
    PushStrengthPlanResult,
    { status: 'pushed' }
  >['workouts'] = [];
  const sentItems: GarminStrengthPlanWorkout[] = [];
  const sentExercises: SentExercise[] = [];
  let stoppedReason: GarminPushStoppedReason | undefined;
  let remainingWorkouts = 0;
  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const group = batches[batchIndex];
    let results: Awaited<
      ReturnType<typeof garminConnectService.pushStrengthPlan>
    >;
    try {
      results = await garminConnectService.pushStrengthPlan(
        userId,
        group,
        session
      );
    } catch (error: unknown) {
      if (error instanceof GarminLinkChangedError && workouts.length > 0) {
        stoppedReason = error.reason;
        remainingWorkouts = batches
          .slice(batchIndex)
          .reduce((sum, pending) => sum + pending.length, 0);
        break;
      }
      await rememberSentExercises(userId, sentExercises);
      throw error;
    }
    sentItems.push(...group);
    // The service answers in the order it was given, one result per workout.
    for (const [index, result] of results.entries()) {
      const sent = group[index];
      workouts.push({
        name: result.name,
        workoutId: result.workoutId,
        days: sent?.dates.length ?? result.scheduled.length,
        replaced: result.replaced,
        unmatched: result.unmatched,
      });
      const exercises = (sent && presetExercises.get(sent)) ?? [];
      sentExercises.push(
        ...exercises.map((exercise, position) => ({
          exerciseId: exercise.exercise_id,
          match: result.matches[position],
        }))
      );
    }
  }
  await rememberSentExercises(userId, sentExercises);
  const all = sentItems.flatMap((item) => item.dates).sort();
  return {
    status: 'pushed',
    from: all[0],
    to: all[all.length - 1],
    workouts,
    skipped,
    ...(stoppedReason
      ? { partial: true as const, stoppedReason, remainingWorkouts }
      : {}),
  };
}
