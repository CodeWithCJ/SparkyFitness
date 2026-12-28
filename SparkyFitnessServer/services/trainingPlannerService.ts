import {
  addDays,
  moveTrainingDays,
  planLiftingDays,
  sameTrainingWeekMoves,
  SUGGESTION_DAYS,
  suggestTrainingWeek as suggestWeek,
  todayInZone,
  type ApplyTrainingWeekBody,
  type ApplyTrainingWeekResponse,
  type SuggestTrainingWeekResponse,
  type TrainingWeekMove,
} from '@workspace/shared';
import workoutPlanTemplateRepository, {
  type WorkoutPlanTemplateRow,
} from '../models/workoutPlanTemplateRepository.js';
import { withTrainingLock } from '../utils/trainingLocks.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  assignmentHoldsRun,
  loadFirstDayOfWeek,
  loadPlannedTraining,
} from './plannedTrainingService.js';
import workoutPlanTemplateService, {
  type UpdateWorkoutPlanTemplateInput,
} from './workoutPlanTemplateService.js';

/** The plan, or what the suggestion was based on, changed since it was made. */
export class TrainingWeekChangedError extends Error {
  constructor() {
    super('Your training has changed since. Ask for a new suggestion.');
    this.name = 'TrainingWeekChangedError';
  }
}

/**
 * Each plan with days to move costs a search over the weekdays, and this runs
 * inside a request, so only the first few of them are searched.
 */
const MAX_SUGGESTION_PLANS = 5;

const instant = (value: string | Date | null | undefined): string =>
  value ? new Date(value).toISOString() : '';

/**
 * Better lifting days for one active plan: the one asked for, or else the
 * first one that can be improved. Null when there is none. Personal, like the
 * run program it is weighed against, so callers only ever ask for their own.
 */
async function suggestTrainingWeek(
  userId: string,
  planId?: string | number
): Promise<SuggestTrainingWeekResponse['suggestion']> {
  const today = todayInZone(await loadUserTimezone(userId));
  const firstDayOfWeek = await loadFirstDayOfWeek(userId);
  const lastDay = addDays(today, SUGGESTION_DAYS - 1);
  const training = await loadPlannedTraining(userId, userId, {
    start: today,
    end: lastDay,
    today,
    firstDayOfWeek,
  });
  // The range reaches past both ends, so it can hold plans that are over or
  // that start after the weeks being looked at.
  const plans = training.plans.filter(
    (plan) =>
      plan.start <= lastDay &&
      (plan.end === null || plan.end >= today) &&
      (planId === undefined || String(plan.id) === String(planId))
  );
  let first: SuggestTrainingWeekResponse['suggestion'] = null;
  let searched = 0;
  for (const plan of plans) {
    // Only plans with days to move cost a search, so only they use the budget.
    if (planLiftingDays(plan).length > 0) {
      if (searched >= MAX_SUGGESTION_PLANS) continue;
      searched += 1;
    }
    const nextIds = new Set(
      (training.nextByPlan.get(String(plan.id)) ?? []).map(String)
    );
    const suggestion = {
      ...suggestWeek({
        plan,
        next: plan.assignments.filter((a) => nextIds.has(String(a.id))),
        slots: training.slots,
        planned: training.matched.planned,
        end: training.planEnd,
        loggedToday: training.loggedToday.has(String(plan.id)),
        today,
        firstDayOfWeek,
      }),
      updatedAt: instant(training.updatedAt.get(String(plan.id))),
    };
    if (suggestion.state === 'better') return suggestion;
    // Say why nothing can be done before saying that nothing is needed.
    if (!first || (first.state === 'clear' && suggestion.state !== 'clear')) {
      first = suggestion;
    }
  }
  return first;
}

/** The update that puts a stored plan on its new weekdays. */
function movedPlan(
  stored: WorkoutPlanTemplateRow,
  moves: readonly TrainingWeekMove[],
  added: readonly number[] = []
): UpdateWorkoutPlanTemplateInput | null {
  const sequential = stored.schedule_type === 'sequential';
  const assignments = stored.assignments ?? [];
  const days = moveTrainingDays(
    planLiftingDays({
      scheduleType: sequential ? 'sequential' : 'weekly',
      trainingDays: stored.training_days ?? [],
      assignments: assignments.map((a) => ({
        id: a.id,
        dayOfWeek: a.day_of_week ?? null,
        sessionIndex: null,
        sessionName: null,
        name: null,
        sport: 'strength',
        minutes: null,
      })),
    }),
    moves
  );
  if (!days || added.some((day) => days.includes(day))) return null;
  if (sequential) {
    return days.length + added.length > 0
      ? { training_days: [...days, ...added] }
      : null;
  }
  // A weekly plan's days hold its sessions, so none can go or appear.
  if (added.length > 0 || moves.some((m) => m.to === null)) return null;
  const to = new Map(moves.map((m) => [m.from, m.to]));
  return {
    // An update replaces every set, so each assignment goes back whole.
    assignments: assignments.map((a) => ({
      id: a.id,
      day_of_week: to.get(a.day_of_week ?? -1) ?? a.day_of_week,
      session_index: a.session_index,
      session_name: a.session_name,
      workout_preset_id: a.workout_preset_id,
      exercise_id: a.exercise_id,
      sort_order: a.sort_order,
      sets: a.sets,
    })),
  };
}

/** What the plan service says when the plan is gone, as the routes expect. */
const PLAN_NOT_FOUND = 'Workout plan template not found.';

async function save(
  userId: string,
  { planId, updatedAt }: ApplyTrainingWeekBody,
  moves: readonly TrainingWeekMove[],
  added: readonly number[] = []
): Promise<ApplyTrainingWeekResponse> {
  const updated = await workoutPlanTemplateService
    .updateWorkoutPlanTemplate(userId, planId, (stored) => {
      const update =
        stored && instant(stored.updated_at) === instant(updatedAt)
          ? movedPlan(stored, moves, added)
          : null;
      if (!update) throw new TrainingWeekChangedError();
      return update;
    })
    .catch((error: unknown) => {
      // A plan deleted since is a change too: nothing was written.
      if (error instanceof Error && error.message === PLAN_NOT_FOUND) {
        throw new TrainingWeekChangedError();
      }
      throw error;
    });
  return {
    planId: String(planId),
    updatedAt: instant(updated.updated_at),
    regenerationFailed: 'regeneration_failed' in updated,
  };
}

/**
 * Makes the changes of a suggestion. It is worked out again first: the changes
 * asked for must still be what would be suggested, so a run program or a day
 * that changed in between is refused as well as a changed plan.
 */
async function applyTrainingWeek(
  userId: string,
  body: ApplyTrainingWeekBody
): Promise<ApplyTrainingWeekResponse> {
  // The run program is held still from the check to the save.
  return withTrainingLock(userId, async () => {
    const suggestion = await suggestTrainingWeek(userId, body.planId);
    const offered = [suggestion?.move, suggestion?.fewer].some(
      (option) => option && sameTrainingWeekMoves(option.changes, body.moves)
    );
    if (!offered) throw new TrainingWeekChangedError();
    return save(userId, body, body.moves);
  });
}

/** Puts back the days that applying `moves` changed, if nothing did since. */
async function undoTrainingWeek(
  userId: string,
  body: ApplyTrainingWeekBody
): Promise<ApplyTrainingWeekResponse> {
  // Under the same lock as apply, and refused the way apply refuses: a plan
  // that holds a run now (a preset gained one since) is not to be rescheduled.
  return withTrainingLock(userId, async () => {
    const movedFrom = body.moves.flatMap((m) => (m.to === null ? [] : [m.to]));
    if (await planHoldsRun(userId, body.planId, movedFrom)) {
      throw new TrainingWeekChangedError();
    }
    return save(
      userId,
      body,
      body.moves.flatMap((m) =>
        m.to === null ? [] : [{ from: m.to, to: m.from }]
      ),
      body.moves.flatMap((m) => (m.to === null ? [m.from] : []))
    );
  });
}

/**
 * Whether undoing would move a run: a rotation that holds one at all, or a
 * weekly plan with one on a weekday the undo would move. The plan is read by
 * its id, whatever its dates.
 */
async function planHoldsRun(
  userId: string,
  planId: string | number,
  movedFrom: readonly number[]
): Promise<boolean> {
  // The id as the save reads it ("007" is plan 7); one that is no number
  // cannot be saved, so it is refused here too.
  const id = Number(planId);
  if (!Number.isInteger(id)) return true;
  const { getPlanTemplatesForCalendar } = workoutPlanTemplateRepository;
  const rows = await getPlanTemplatesForCalendar(
    userId,
    '1970-01-01',
    '9999-12-31',
    id
  );
  const plan = rows.find((p) => Number(p.id) === id);
  if (!plan) return false;
  const sequential = plan.schedule_type === 'sequential';
  return plan.assignments.some(
    (a) =>
      (sequential || movedFrom.includes(a.day_of_week ?? -1)) &&
      assignmentHoldsRun(a)
  );
}

export { suggestTrainingWeek, applyTrainingWeek, undoTrainingWeek };
export default { suggestTrainingWeek, applyTrainingWeek, undoTrainingWeek };
