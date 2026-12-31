import {
  conflictRange,
  daysBetween,
  detectTrainingConflicts,
  isHardRunPlan,
  planMinutes,
  programActivity,
  programSlots,
  type PlanSlot,
  type RunAhead,
} from '@workspace/shared';
import reportRepository from '../models/reportRepository.js';
import { getRunProgram } from '../models/runProgramRepository.js';
import { loadFirstDayOfWeek } from '../utils/firstDayOfWeek.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The planned run that a heavy leg session today would get in the way of, by
 * the shared training conflict rules: a long run today or tomorrow, or a hard
 * run in the next two days. Null when there is none, the run program is off, or
 * it has no run days to look ahead on. Owner only, like the run program.
 */
export async function getRunAhead(
  userId: string,
  today: string
): Promise<RunAhead | null> {
  const program = await getRunProgram(userId, userId);
  // Without run days the next run has no day of its own.
  if (!program?.enabled || program.run_days.length === 0) return null;
  const log = program.completion_log.filter((c) => UUID.test(c.entry_id));
  const [firstDayOfWeek, entryDays] = await Promise.all([
    loadFirstDayOfWeek(userId),
    reportRepository.getEntryDays(
      userId,
      log.map((c) => c.entry_id)
    ),
  ]);
  const completions = log.flatMap((c) => {
    const day = entryDays.get(c.entry_id);
    return day ? [{ index: c.index, entryId: c.entry_id, day }] : [];
  });
  const range = conflictRange(today, today, firstDayOfWeek);
  const runs = programSlots(
    {
      programId: program.program_id,
      activity: programActivity(program.program_id),
      enabled: program.enabled,
      total: program.workouts.length,
      next: program.next_index,
      minutes: program.workouts.map((w) => planMinutes(w.plan)),
      hard: program.workouts.map((w) => isHardRunPlan(w.plan)),
      schedule: {
        runDays: program.run_days,
        startDay: program.start_date,
        endDay: program.end_date,
      },
      doneDay: program.last_done_date,
      completions,
    },
    today,
    range.start,
    range.end
  );
  const legs: PlanSlot = {
    id: 'legs-today',
    day: today,
    source: 'workoutPlan',
    sport: 'strength',
    label: null,
    programId: null,
    workoutNumber: null,
    plannedMinutes: null,
    linkKeys: [],
    demanding: true,
  };
  const conflict = detectTrainingConflicts([legs, ...runs], {
    today,
    firstDayOfWeek,
    // A run already done today is no reason to spare the legs for it.
    planned: runs
      .filter(
        (run) =>
          run.day === today &&
          completions.some(
            (c) => c.day === today && c.index + 1 === run.workoutNumber
          )
      )
      .map((run) => ({ id: run.id, status: 'done' as const })),
  }).find(
    (c) =>
      c.day === today &&
      c.itemIds.includes(legs.id) &&
      c.kind.startsWith('legs')
  );
  if (!conflict) return null;
  return {
    kind: conflict.kind === 'legsBeforeHardRun' ? 'hard' : 'long',
    days_ahead: daysBetween(today, conflict.days.at(-1) ?? today),
  };
}
