import {
  addDays,
  compareDays,
  daysBetween,
  easeForReturn,
  filterEntriesByModality,
  findProgram,
  isPlannedEntryRow,
  lightSessionWindows,
  MAX_BREAK_BACKDATE_DAYS,
  MAX_BREAK_DAYS,
  pausesFromBreaks,
  quietSpellToAskAbout,
  todayInZone,
  trainingBreakStatus,
  type CreateTrainingBreakBody,
  type DayPause,
  type LiftReturnEase,
  type ReturnProgress,
  type RunProgramResponse,
  type TrainingBreak,
  type TrainingBreakReturnChoice,
  type TrainingBreaksResponse,
  type TrainingBreakStatus,
  type UpdateTrainingBreakBody,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import reportRepository from '../models/reportRepository.js';
import {
  adjustRunProgram,
  getRunProgram,
} from '../models/runProgramRepository.js';
import {
  changeTrainingBreak,
  claimTrainingBreakReturn,
  createTrainingBreak,
  listTrainingBreaks,
  setTrainingBreakReturnProgram,
  type TrainingBreakFields,
} from '../models/trainingBreakRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/**
 * Time off from training: sick, away or a break. The rules are the shared
 * `utils/trainingBreak.ts`; this reads and writes the rows and tells the rest
 * of the server which days are off and whether other training advice should
 * stay quiet. The reason can be health data, so nothing here hands it to
 * anyone but the owner.
 */

/** Thrown for dates that are too far away or in the wrong order. */
export class TrainingBreakDatesError extends Error {}

/** How far back time off still matters: the consistency card's 26 weeks. */
const HISTORY_DAYS = 400;
/** Enough history to tell a quiet spell from someone who trains now and then. */
const QUIET_SPELL_LOOKBACK_DAYS = 45;

/** How long before the time off a strength session shows someone lifts. */
const LIFTS_LOOKBACK_DAYS = 28;

async function loadBreaks(
  userId: string,
  today: string
): Promise<TrainingBreak[]> {
  return listTrainingBreaks(userId, addDays(today, -HISTORY_DAYS), userId);
}

const programProgress = (
  program: RunProgramResponse | null
): ReturnProgress['program'] =>
  program && program.enabled && program.next_index < program.workouts.length
    ? { id: program.program_id, next: program.next_index }
    : null;

type TrainingRow = Parameters<typeof isPlannedEntryRow>[0] & {
  exercise_name?: string;
  exercise_source?: string | null;
};

/** Local days with a workout someone really did. */
async function trainingDays(
  userId: string,
  start: string,
  today: string,
  modality: 'all' | 'strength'
): Promise<string[]> {
  const entries = await reportRepository.getExerciseEntries(
    userId,
    start,
    today
  );
  // Synced calorie summaries are no workout, and a plan nobody started is no
  // training.
  const lifted = filterEntriesByModality(
    entries.filter(
      (row: TrainingRow) =>
        row.exercise_name !== 'Active Calories' &&
        !isPlannedEntryRow({
          ...row,
          source: row.exercise_source ?? row.source ?? null,
        })
    ),
    modality
  );
  return [
    ...new Set(
      lifted.flatMap((entry) => (entry.entry_date ? [entry.entry_date] : []))
    ),
  ];
}

async function statusOf(
  userId: string,
  breaks: TrainingBreak[],
  today: string,
  program: RunProgramResponse | null
): Promise<TrainingBreakStatus> {
  const settled = trainingBreakStatus({
    breaks,
    today,
    progress: { program: null, strengthDays: [] },
  });
  const latest = breaks.filter((item) => item.start_date <= today).at(-1);
  // Never used, off now, or asked how it is going: training does not matter.
  if (!latest || settled.phase === 'off' || settled.phase === 'askBetter') {
    return settled;
  }
  return trainingBreakStatus({
    breaks,
    today,
    progress: {
      program: programProgress(program),
      strengthDays: await trainingDays(
        userId,
        addDays(latest.start_date, -LIFTS_LOOKBACK_DAYS),
        today,
        'strength'
      ),
    },
  });
}

/**
 * The program with the person's time off: the days nothing falls on, and
 * whether other offers to ease it stay quiet.
 */
export async function withTimeOff<T extends RunProgramResponse | null>(
  userId: string,
  program: T
): Promise<T> {
  if (!program) return program;
  const today = todayInZone(await loadUserTimezone(userId));
  const breaks = await loadBreaks(userId, today);
  if (breaks.length === 0) {
    return {
      ...program,
      pauses: [],
      time_off_quiet: false,
      time_off_handled_on: null,
    };
  }
  const status = await statusOf(userId, breaks, today, program);
  return {
    ...program,
    pauses: pausesFromBreaks(breaks, today),
    time_off_quiet: status.quiet,
    time_off_handled_on: status.handled_on,
  };
}

/** The person's own program, with their time off. */
export async function getRunProgramWithTimeOff(
  userId: string,
  authenticatedUserId?: string
): Promise<RunProgramResponse | null> {
  return withTimeOff(userId, await getRunProgram(userId, authenticatedUserId));
}

/**
 * The days off, without the reason. Read as the owner, because the rows are
 * owner-only: call it for someone else only after checking that they may see
 * the person's training.
 */
export async function getTimeOffDays(
  ownerId: string,
  today: string
): Promise<DayPause[]> {
  return pausesFromBreaks(await loadBreaks(ownerId, today), today);
}

/**
 * The recorded dates only, as typed. For people the owner shares with: the
 * current-day extension of an unanswered sick break would show the reason.
 */
export async function getRecordedTimeOffDays(
  ownerId: string,
  today: string
): Promise<DayPause[]> {
  return (await loadBreaks(ownerId, today)).map((item) => ({
    start: item.start_date,
    end: item.end_date,
  }));
}

export interface LightDays {
  start: string;
  end: string;
}

export interface TimeOffState {
  /** Off or on the way back: nothing else should push or ease training. */
  quiet: boolean;
  pauses: DayPause[];
  liftEase: LiftReturnEase | null;
  /** Days whose strength sessions were done light on purpose. */
  lightDays: LightDays[];
}

const NO_TIME_OFF: TimeOffState = {
  quiet: false,
  pauses: [],
  liftEase: null,
  lightDays: [],
};

/** What other training advice needs to know. Same rule as `getTimeOffDays`. */
export async function getTimeOffState(ownerId: string): Promise<TimeOffState> {
  const today = todayInZone(await loadUserTimezone(ownerId));
  const breaks = await loadBreaks(ownerId, today);
  if (breaks.length === 0) return NO_TIME_OFF;
  const status = await statusOf(
    ownerId,
    breaks,
    today,
    await getRunProgram(ownerId, ownerId)
  );
  return {
    quiet: status.quiet,
    pauses: pausesFromBreaks(breaks, today),
    liftEase: status.lift_ease,
    lightDays: lightSessionWindows(breaks),
  };
}

/** `getTimeOffState` for advice that must still work when the read fails. */
export async function getTimeOffStateOrNone(
  ownerId: string
): Promise<TimeOffState> {
  try {
    return await getTimeOffState(ownerId);
  } catch (error) {
    log('warn', `Could not read time off for user ${ownerId}:`, error);
    return NO_TIME_OFF;
  }
}

/** `lightDays` on their own, for reads that need nothing else. */
export async function getLightDaysOrNone(
  ownerId: string
): Promise<LightDays[]> {
  try {
    const today = todayInZone(await loadUserTimezone(ownerId));
    return lightSessionWindows(await loadBreaks(ownerId, today));
  } catch (error) {
    log('warn', `Could not read time off for user ${ownerId}:`, error);
    return [];
  }
}

/** The person's time off and whether today is a day off or part of the way back. */
export async function getTrainingBreaks(
  userId: string
): Promise<TrainingBreaksResponse> {
  const today = todayInZone(await loadUserTimezone(userId));
  const breaks = await loadBreaks(userId, today);
  const status = await statusOf(
    userId,
    breaks,
    today,
    breaks.length > 0 ? await getRunProgram(userId, userId) : null
  );
  const askBreakFor =
    status.phase === 'none'
      ? quietSpellToAskAbout({
          trainingDays: await trainingDays(
            userId,
            addDays(today, -QUIET_SPELL_LOOKBACK_DAYS),
            today,
            'all'
          ),
          today,
          // What was dismissed is kept on the person's device.
          dismissedFor: null,
        })
      : null;
  return { today, breaks, status, ask_break_for: askBreakFor };
}

function checkDates(
  start: string,
  end: string | null,
  today: string,
  earliest: string
): void {
  if (compareDays(start, earliest) < 0) {
    throw new TrainingBreakDatesError(
      `Time off can start at most ${MAX_BREAK_BACKDATE_DAYS} days ago.`
    );
  }
  if (daysBetween(today, start) > MAX_BREAK_DAYS) {
    throw new TrainingBreakDatesError('Time off starts too far ahead.');
  }
  if (end === null) return;
  if (compareDays(end, start) < 0) {
    throw new TrainingBreakDatesError(
      'The last day off is before the first one.'
    );
  }
  if (daysBetween(start, end) >= MAX_BREAK_DAYS) {
    throw new TrainingBreakDatesError(
      `Time off can last at most ${MAX_BREAK_DAYS} days.`
    );
  }
}

/**
 * Sick days marked afterwards, with a last day already past, say themselves
 * that the person is over it, so nothing asks again.
 */
function clearedByDates(
  dates: Pick<TrainingBreak, 'reason' | 'end_date'>,
  today: string
): string | null {
  return dates.reason === 'sick' &&
    dates.end_date !== null &&
    dates.end_date < today
    ? today
    : null;
}

export async function startTrainingBreak(
  userId: string,
  body: CreateTrainingBreakBody
): Promise<TrainingBreaksResponse> {
  const today = todayInZone(await loadUserTimezone(userId));
  checkDates(
    body.start_date,
    body.end_date,
    today,
    addDays(today, -MAX_BREAK_BACKDATE_DAYS)
  );
  await createTrainingBreak(
    userId,
    {
      ...body,
      activity: body.activity ?? 'none',
      cleared_on: clearedByDates(body, today),
    },
    userId
  );
  return getTrainingBreaks(userId);
}

/** The way back is asked for again once the time off itself has changed. */
const REOPENED = {
  cleared_on: null,
  return_choice: null,
  resolved_on: null,
  return_program_id: null,
  return_run_target: null,
} satisfies Partial<TrainingBreakFields>;

/** Null when there is no such time off, as for every change below. */
async function changeBreak(
  userId: string,
  id: string,
  change: (
    current: TrainingBreak,
    today: string,
    nextStart: string | null
  ) => TrainingBreakFields | null
): Promise<TrainingBreaksResponse | null> {
  const today = todayInZone(await loadUserTimezone(userId));
  const found = await changeTrainingBreak(
    userId,
    id,
    (current, nextStart) => change(current, today, nextStart),
    userId
  );
  return found ? getTrainingBreaks(userId) : null;
}

export async function updateTrainingBreak(
  userId: string,
  id: string,
  body: UpdateTrainingBreakBody
): Promise<TrainingBreaksResponse | null> {
  return changeBreak(userId, id, (current, today) => {
    const next = { ...current, ...body };
    if (next.reason === 'sick') next.activity = 'none';
    // Older time off keeps its own first day; only a new one is limited.
    const limit = addDays(today, -MAX_BREAK_BACKDATE_DAYS);
    checkDates(
      next.start_date,
      next.end_date,
      today,
      compareDays(current.start_date, limit) < 0 ? current.start_date : limit
    );
    const changed =
      next.reason !== current.reason ||
      next.start_date !== current.start_date ||
      next.end_date !== current.end_date;
    return changed
      ? { ...next, ...REOPENED, cleared_on: clearedByDates(next, today) }
      : next;
  });
}

export async function deleteTrainingBreak(
  userId: string,
  id: string
): Promise<TrainingBreaksResponse | null> {
  return changeBreak(userId, id, () => null);
}

/**
 * "I'm back": today counts as a training day again. After being sick it also
 * means feeling better, and the days until that answer were days off.
 */
export async function endTrainingBreak(
  userId: string,
  id: string
): Promise<TrainingBreaksResponse | null> {
  return changeBreak(userId, id, (current, today, nextStart) => {
    const yesterday = addDays(today, -1);
    const { end_date: end } = current;
    let last =
      end === null || end >= today || current.reason === 'sick'
        ? yesterday
        : end;
    if (nextStart !== null && last >= nextStart) last = addDays(nextStart, -1);
    if (last < current.start_date) return null;
    return {
      ...current,
      end_date: last,
      cleared_on: current.reason === 'sick' ? today : current.cleared_on,
    };
  });
}

/** Still off: asked again in a few days. An end date that passed is dropped. */
export async function stillOffTraining(
  userId: string,
  id: string
): Promise<TrainingBreaksResponse | null> {
  return changeBreak(userId, id, (current, today, nextStart) => {
    const over = current.end_date !== null && current.end_date < today;
    return {
      ...current,
      ...REOPENED,
      end_date: !over
        ? current.end_date
        : nextStart === null
          ? null
          : addDays(nextStart, -1),
      checked_on: today,
    };
  });
}

/** The plan was finished or changed meanwhile, so there is nothing to ease. */
class NothingToEaseError extends Error {}

async function easeProgram(
  userId: string,
  id: string,
  runs: { count: number; percent: number; easy_only: boolean }
): Promise<void> {
  if (runs.count === 0) return;
  const program = await getRunProgram(userId, userId);
  if (!programProgress(program)) return;
  let after = program;
  try {
    after = await adjustRunProgram(
      userId,
      'user',
      (state) => {
        const eased = easeForReturn(state, runs, {
          baseline: findProgram(state.programId)?.workouts,
          // With a goal day the last workout is the race.
          endsWithRace: state.program.end_date !== null,
        });
        if (!eased) throw new NothingToEaseError();
        return eased;
      },
      userId
    );
  } catch (error) {
    if (!(error instanceof NothingToEaseError)) throw error;
  }
  if (!after) return;
  await setTrainingBreakReturnProgram(
    userId,
    id,
    {
      programId: after.program_id,
      target: Math.min(after.workouts.length, after.next_index + runs.count),
    },
    userId
  );
}

/**
 * Comes back gently (`ease`) or carries on as planned (`skip`). Choosing twice
 * changes nothing. Null when there is nothing to choose for this time off.
 */
export async function returnToTraining(
  userId: string,
  id: string,
  choice: TrainingBreakReturnChoice
): Promise<TrainingBreaksResponse | null> {
  const before = await getTrainingBreaks(userId);
  const held = before.breaks.find((item) => item.id === id);
  if (!held) return null;
  if (held.return_choice !== null) return before;
  const { status } = before;
  if (status.phase !== 'choose' || status.break_id !== id || !status.plan) {
    return null;
  }
  const claimed = await claimTrainingBreakReturn(
    userId,
    id,
    choice,
    before.today,
    userId
  );
  if (claimed && choice === 'ease') {
    try {
      await easeProgram(userId, id, status.plan.runs);
    } catch (error) {
      await setTrainingBreakReturnProgram(userId, id, 'undo', userId);
      throw error;
    }
  }
  return getTrainingBreaks(userId);
}
