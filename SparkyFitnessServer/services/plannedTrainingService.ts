import reportRepository, {
  type CalendarEntryRow,
} from '../models/reportRepository.js';
import workoutPlanTemplateRepository from '../models/workoutPlanTemplateRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import { getRunProgram } from '../models/runProgramRepository.js';
import heartRateZoneService from './heartRateZoneService.js';
import {
  getRecordedTimeOffDays,
  getTimeOffDays,
} from './trainingBreakService.js';
import {
  addDays,
  classifyActivitySport,
  compareDays,
  conflictRange,
  isHardRunPlan,
  plannedLegSets,
  calendarEntryLinks,
  groupPresetEntries,
  isPausedDay,
  loadSportGroup,
  MATCH_WINDOW_DAYS,
  MAX_CALENDAR_PLANS,
  MAX_PLAN_ASSIGNMENTS,
  matchPlan,
  planMinutes,
  planSessionSlot,
  programActivity,
  programSlots,
  sequentialPlanSlots,
  weeklyPlanSlots,
  type CalendarEntry,
  type DayPause,
  type GroupableEntry,
  type LoadSportGroup,
  type PlanAssignmentInput,
  type PlanSlot,
  type PlanTemplateInput,
  type ProgramPlanInput,
  type RunProgramResponse,
} from '@workspace/shared';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A plan assignment's sport: a preset is strength work, an exercise by its name. */
function assignmentSport(
  name: string | null,
  isPreset: boolean
): LoadSportGroup {
  if (isPreset || !name) return 'strength';
  const group = loadSportGroup(
    classifyActivitySport({ exerciseName: name }).sport
  );
  return group === 'other' ? 'strength' : group;
}

const RUN_WORD = /\b(run|runs|running|jog|jogging)\b/i;

/**
 * Whether an exercise is a run. A name that also names another sport ("Run
 * Walk Intervals") is not classified as a run, but still has one in it, so a
 * running word in the name counts.
 */
function exerciseIsRun(x: {
  name?: string | null;
  category?: string | null;
}): boolean {
  const sport = classifyActivitySport({
    exerciseName: x.name ?? null,
    category: x.category ?? null,
  }).sport;
  return sport === 'running' || RUN_WORD.test(x.name ?? '');
}

/** Whether an assignment is a run, or a preset that has one in it. */
export function assignmentHoldsRun(a: {
  name: string | null;
  is_preset: boolean;
  exercises?: ReadonlyArray<{
    name?: string | null;
    category?: string | null;
  }> | null;
}): boolean {
  return (
    assignmentSport(a.name, a.is_preset) === 'running' ||
    (!a.is_preset && exerciseIsRun({ name: a.name })) ||
    (a.exercises ?? []).some(exerciseIsRun)
  );
}

function toEntry(
  row: CalendarEntryRow,
  programIndexByEntry: Map<string, number>
): GroupableEntry {
  const programIndex = programIndexByEntry.get(row.id);
  const links = [
    ...(programIndex !== undefined ? [`runProgram:${programIndex}`] : []),
    ...(row.workoutPlanAssignmentId !== null
      ? [`plan:${row.workoutPlanAssignmentId}`]
      : []),
  ];
  return {
    id: row.id,
    day: row.day,
    name: row.exerciseName,
    sport: loadSportGroup(
      classifyActivitySport({
        exerciseName: row.exerciseName,
        category: row.category,
        notes: row.notes,
        providerName: row.providerName,
        detailData: row.detailData,
        exerciseSourceId: row.exerciseSourceId,
      }).sport
    ),
    durationMinutes: row.durationMinutes,
    distanceKm: row.distanceKm,
    avgHeartRate: row.avgHeartRate,
    presetEntryId: row.presetEntryId,
    presetName: row.presetName,
    untouched: row.untouched,
    // An entry can be both a program workout and a plan item; it keeps both
    // links so each planned item can find it.
    linkKey: links[0] ?? null,
    alsoLinked: links.slice(1),
  };
}

export interface PlannedTrainingRange {
  start: string;
  end: string;
  today: string;
  firstDayOfWeek: number;
}

/** The person's stored run program as the shared schedule helpers read it. */
export function toProgramInput(
  program: RunProgramResponse,
  completions: ProgramPlanInput['completions'],
  pauses: DayPause[] = []
): ProgramPlanInput {
  return {
    programId: program.program_id,
    activity: program.activity ?? programActivity(program.program_id),
    enabled: program.enabled,
    total: program.workouts.length,
    next: program.next_index,
    minutes: program.workouts.map((w) => planMinutes(w.plan)),
    hard: program.workouts.map((w) => isHardRunPlan(w.plan)),
    schedule: {
      runDays: program.run_days,
      startDay: program.start_date,
      endDay: program.end_date,
      pauses,
    },
    doneDay: program.last_done_date,
    completions,
  };
}

/** The first day of the person's week, 0 = Sunday. */
export async function loadFirstDayOfWeek(userId: string): Promise<number> {
  const preferences = await preferenceRepository.getUserPreferences(userId);
  return Number(preferences?.first_day_of_week ?? 0);
}

/**
 * What is planned around a range of local days (run program and scheduled
 * workout plans) and the diary entries matched to it: the one loader behind
 * the training calendar and the better-week suggestion.
 */
export async function loadPlannedTraining(
  authenticatedUserId: string,
  targetUserId: string,
  { start, end, today, firstDayOfWeek }: PlannedTrainingRange
) {
  // A planned item matches an entry up to MATCH_WINDOW_DAYS from its day, and
  // a past program day is rebuilt from the completions around it. So slots and
  // entries are both read and matched over the window widened by that margin,
  // and only the result is trimmed back: a day then has the same status
  // whatever range it was asked for.
  const matchStart = addDays(start, -MATCH_WINDOW_DAYS);
  const matchEnd = addDays(end, MATCH_WINDOW_DAYS);
  // Clashes are judged over whole weeks around the range, so they too are the
  // same whatever range is asked for.
  const around = conflictRange(start, end, firstDayOfWeek);
  const planStart =
    compareDays(around.start, matchStart) < 0 ? around.start : matchStart;
  const planEnd = compareDays(around.end, matchEnd) > 0 ? around.end : matchEnd;

  // Entries are read for the whole window slots are planned over, so a clash
  // sees the same completions however narrow the range asked for.
  const entryStart = addDays(planStart, -MATCH_WINDOW_DAYS);
  const entryEnd = addDays(planEnd, MATCH_WINDOW_DAYS);
  // What was done today decides where a rotation's next session falls, so it
  // is read even when the window lies elsewhere.
  const todayOutside =
    compareDays(today, entryStart) < 0 || compareDays(today, entryEnd) > 0;

  const [windowRows, todayRows, templates, program, zones, pauses] =
    await Promise.all([
      reportRepository.getCalendarEntries(targetUserId, entryStart, entryEnd),
      todayOutside
        ? reportRepository.getCalendarEntries(targetUserId, today, today)
        : Promise.resolve([]),
      workoutPlanTemplateRepository.getPlanTemplatesForCalendar(
        targetUserId,
        planStart,
        planEnd
      ),
      getRunProgram(targetUserId, authenticatedUserId),
      heartRateZoneService.resolveZonesForUser(targetUserId),
      // Dates only. For anyone but the owner the dates as typed, since the
      // extension of an unanswered sick break would show the reason.
      authenticatedUserId === targetUserId
        ? getTimeOffDays(targetUserId, today)
        : getRecordedTimeOffDays(targetUserId, today),
    ]);
  const loggedAssignments = await reportRepository.getPlanAssignmentsLoggedOn(
    targetUserId,
    today
  );

  // Which diary entry each finished program workout was done as, and on
  // which local day.
  const completionLog = (program?.completion_log ?? []).filter((c) =>
    UUID.test(c.entry_id)
  );
  const completionDays = await reportRepository.getEntryDays(
    targetUserId,
    completionLog.map((c) => c.entry_id)
  );
  const programIndexByEntry = new Map(
    completionLog.map((c) => [c.entry_id, c.index])
  );
  const completions = completionLog.flatMap((c) => {
    const day = completionDays.get(c.entry_id);
    return day ? [{ index: c.index, entryId: c.entry_id, day }] : [];
  });

  const entries = groupPresetEntries(
    [...windowRows, ...todayRows].map((row) =>
      toEntry(row, programIndexByEntry)
    ),
    zones.floors
  );

  const programInput = program && toProgramInput(program, completions, pauses);

  // Plans are user-owned and uncapped, so only a bounded part of them is read.
  const plans: PlanTemplateInput[] = templates
    .slice(0, MAX_CALENDAR_PLANS)
    .map((t) => ({
      id: t.id,
      name: t.plan_name,
      scheduleType: t.schedule_type,
      trainingDays: t.training_days ?? [],
      start: t.start_day,
      end: t.end_day,
      assignments: t.assignments
        .slice(0, MAX_PLAN_ASSIGNMENTS)
        .map((a): PlanAssignmentInput => ({
          id: a.id,
          dayOfWeek: a.day_of_week,
          sessionIndex: a.session_index,
          sessionName: a.session_name,
          name: a.name,
          sport: assignmentSport(a.name, a.is_preset),
          minutes: a.minutes === null ? null : Number(a.minutes),
          legSets: plannedLegSets(a.exercises ?? []),
          runsInside: (a.exercises ?? []).some(exerciseIsRun),
        })),
    }));
  const nextByPlan = new Map<string, number[]>();
  // A plan with training days shows its coming sessions in any later range;
  // one without only has its next session, today.
  if (
    compareDays(today, planEnd) <= 0 &&
    plans.some(
      (p) =>
        p.scheduleType === 'sequential' &&
        (compareDays(today, planStart) >= 0 ||
          (p.trainingDays?.length ?? 0) > 0)
    )
  ) {
    // The plan's own progression says which session is next.
    const active =
      await workoutPlanTemplateRepository.getActiveWorkoutPlanForDate(
        targetUserId,
        today
      );
    for (const plan of active) {
      nextByPlan.set(
        String(plan.id),
        (plan.next_assignments ?? []).map((a) => Number(a.id))
      );
    }
  }
  // The plans whose session for today is already in the diary, started or not.
  const loggedToday = new Set<string>();
  const slotsBetween = (from: string, to: string): PlanSlot[] => [
    ...(programInput ? programSlots(programInput, today, from, to) : []),
    ...weeklyPlanSlots(plans, from, to),
    ...sequentialSlots(
      plans,
      entries,
      today,
      from,
      to,
      nextByPlan,
      loggedToday,
      new Set(loggedAssignments),
      pauses
    ),
  ];

  const matched = matchPlan(
    slotsBetween(planStart, planEnd),
    entries,
    today,
    zones.floors,
    pauses
  );
  const plannedIds = new Set(matched.planned.map((item) => item.id));
  return {
    matched,
    pauses,
    floors: zones.floors,
    /**
     * Everything planned from `planStart` to `planEnd`, without the sessions
     * time off removed (unless one was matched to training).
     */
    slots: slotsBetween(planStart, planEnd).filter(
      (slot) => plannedIds.has(slot.id) || !isPausedDay(slot.day, pauses)
    ),
    planEnd,
    plans,
    nextByPlan,
    loggedToday,
    /** When each plan was last saved. */
    updatedAt: new Map(
      templates.map((t) => [String(t.id), t.updated_at ?? null])
    ),
  };
}

/**
 * A sequential plan runs its sessions in order. Sessions already logged show on
 * the day they were done. With training days set, the coming ones fall on those
 * days; without them only the next one (per the plan's own progression) shows,
 * today. Neither puts another session on a day one was already logged. Days
 * off are skipped without using up a session.
 */
function sequentialSlots(
  plans: readonly PlanTemplateInput[],
  entries: readonly CalendarEntry[],
  today: string,
  start: string,
  end: string,
  nextByPlan: ReadonlyMap<string, readonly (number | string)[]>,
  loggedToday: Set<string> = new Set(),
  loggedAssignments: ReadonlySet<number> = new Set(),
  pauses: readonly DayPause[] = []
): PlanSlot[] {
  const todayInRange =
    compareDays(today, start) >= 0 && compareDays(today, end) <= 0;
  const slots = new Map<string, PlanSlot>();
  for (const plan of plans) {
    if (plan.scheduleType !== 'sequential') continue;
    const sessions = new Map<number, PlanAssignmentInput[]>();
    for (const a of plan.assignments) {
      const key = a.sessionIndex ?? 1;
      sessions.set(key, [...(sessions.get(key) ?? []), a]);
    }
    // Which session each assignment link belongs to, built once.
    const sessionOfLink = new Map<string, [number, PlanAssignmentInput[]]>();
    for (const [index, group] of sessions) {
      for (const a of group) sessionOfLink.set(`plan:${a.id}`, [index, group]);
    }
    for (const entry of entries) {
      const match = calendarEntryLinks(entry)
        .map((link) => sessionOfLink.get(link))
        .find((found) => found !== undefined);
      if (!match) continue;
      const slot = planSessionSlot(plan, entry.day, match[0], match[1]);
      slots.set(slot.id, slot);
      if (entry.day === today) loggedToday.add(String(plan.id));
    }
    // A session written from the plan but not timed yet is still today's.
    if (plan.assignments.some((a) => loggedAssignments.has(Number(a.id)))) {
      loggedToday.add(String(plan.id));
    }
    const nextIds = new Set(
      (nextByPlan.get(String(plan.id)) ?? []).map(String)
    );
    const next = plan.assignments.filter((a) => nextIds.has(String(a.id)));
    const doneToday = loggedToday.has(String(plan.id));
    if (plan.trainingDays && plan.trainingDays.length > 0) {
      const from = doneToday ? addDays(today, 1) : today;
      for (const slot of sequentialPlanSlots(
        plan,
        next,
        from,
        start,
        end,
        pauses
      )) {
        slots.set(slot.id, slot);
      }
      continue;
    }
    if (doneToday || !todayInRange) continue;
    if (next.length > 0) {
      const slot = planSessionSlot(
        plan,
        today,
        next[0]?.sessionIndex ?? null,
        next
      );
      slots.set(slot.id, slot);
    }
  }
  return [...slots.values()];
}
