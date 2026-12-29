import {
  addDays,
  compareDays,
  placeRunnerStrength,
  programSlots,
  runnerStrengthPhases,
  runnerWeekOf,
  todayInZone,
  type RunnerScheduleResponse,
  type RunnerWeek,
} from '@workspace/shared';
import { getRunGoals } from '../models/runGoalRepository.js';
import { getRunProgram } from '../models/runProgramRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  loadFirstDayOfWeek,
  toProgramInput,
} from './plannedTrainingService.js';

/** Far enough ahead for the longest run program (52 weeks). */
const LOOK_AHEAD_DAYS = 370;

export interface RunnerSchedule extends RunnerScheduleResponse {
  /** The weekdays the person runs on, by kind of run. */
  week: RunnerWeek;
}

/**
 * Where a runner's strength program added today would go: the weekdays that
 * suit the person's run program, and the phases up to their race. The race day
 * is the one in their running goals, else their run program's goal date.
 */
export async function loadRunnerSchedule(
  userId: string
): Promise<RunnerSchedule> {
  const [timezone, firstDayOfWeek, program, goals] = await Promise.all([
    loadUserTimezone(userId),
    loadFirstDayOfWeek(userId),
    getRunProgram(userId),
    getRunGoals(userId),
  ]);
  const today = todayInZone(timezone);
  // Without run days only the next run has a day, which says nothing about
  // the weeks to come.
  const programInput = program && toProgramInput(program, []);
  // Every workout still to come, not the calendar's display limit, so the
  // last long run is found however long the program is.
  // A program that starts later than the look-ahead from today still counts.
  const startDay = programInput?.schedule.startDay;
  const windowStart =
    startDay && compareDays(startDay, today) > 0 ? startDay : today;
  const slots =
    programInput && program.run_days.length > 0
      ? programSlots(
          programInput,
          today,
          today,
          addDays(windowStart, LOOK_AHEAD_DAYS),
          programInput.total
        )
      : [];
  const week = runnerWeekOf(slots, firstDayOfWeek);
  const raceDay =
    [goals?.race_date, program?.enabled ? program.end_date : null].find(
      (day): day is string => !!day && compareDays(day, today) >= 0
    ) ?? null;
  return {
    hasRunDays: week.easy.length + week.hard.length + week.long.length > 0,
    trainingDays: placeRunnerStrength(week),
    raceDay,
    ...runnerStrengthPhases(today, raceDay),
    week,
  };
}
