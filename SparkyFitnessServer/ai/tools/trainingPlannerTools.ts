import { tool } from 'ai';
import {
  addDays,
  dayOfWeek,
  daysBetween,
  isCustomProgramId,
  todayInZone,
  weekStartOf,
  type TrainingCalendarResponse,
  type TrainingConflictKind,
  type TrainingWeekOption,
  type SuggestTrainingWeekResponse,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  applyTrainingWeek,
  suggestTrainingWeek,
  TrainingWeekChangedError,
  undoTrainingWeek,
} from '../../services/trainingPlannerService.js';
import { loadFirstDayOfWeek } from '../../services/plannedTrainingService.js';
import { getTrainingCalendar } from '../../services/trainingCalendarService.js';
import { CalendarEntryLimitError } from '../../utils/errors.js';
import { ERRORS, formatZodError } from './errors.js';
import { confirmFirst, formatConfirmation } from './formatting.js';
import { normalizeActionArgs } from './dates.js';
import {
  describeTrainingWeekMoves,
  planTrainingWeekInput,
  planTrainingWeekSchema,
  TRAINING_PLANNER_ACTIONS,
  WEEKDAY_NAMES,
  type PlanTrainingWeekInput,
} from './schemas/trainingPlanner.js';

const VALID_ACTIONS = [...TRAINING_PLANNER_ACTIONS];

const REASONS: Record<TrainingConflictKind, string> = {
  legsOnLongRun: 'heavy legs on the day of a long run',
  legsBeforeLongRun: 'heavy legs the day before a long run',
  legsBeforeHardRun: 'heavy legs within two days before a hard run',
  demandingDays: 'three or more demanding days in a row',
  noRestDay: 'a week without a rest day',
};

const clashes = (count: { warnings: number; suggestions: number }): string =>
  `${count.warnings} warnings and ${count.suggestions} suggestions`;

function describeOption(title: string, option: TrainingWeekOption): string[] {
  return [
    '',
    `${title}: ${clashes(option)} left.`,
    ...option.changes.map(
      (change) =>
        `- ${describeTrainingWeekMoves([change])}: ${
          change.reason
            ? `clears ${REASONS[change.reason]}`
            : 'makes room for the other changes'
        }`
    ),
    `To apply: moves=${JSON.stringify(option.changes.map(({ from, to }) => ({ from, to })))}`,
  ];
}

function describeSuggestion(
  suggestion: SuggestTrainingWeekResponse['suggestion']
): string {
  if (!suggestion) {
    return 'The user has no active workout plan, so there are no lifting days to move.';
  }
  const lines = [
    `# ${suggestion.planName} (plan_id ${suggestion.planId}, plan_version ${suggestion.updatedAt})`,
  ];
  if (suggestion.state === 'noTrainingDays') {
    lines.push(
      'This rotating plan has no training days. The user can choose them in the plan first.'
    );
  } else if (suggestion.state === 'clear') {
    lines.push('Nothing clashes in the next four weeks. No change is needed.');
  } else {
    lines.push(`Now, next four weeks: ${clashes(suggestion.current)}.`);
    if (suggestion.state === 'noBetter') {
      lines.push(
        suggestion.runDaysMayHelp
          ? 'No other lifting days help. Different run days might; say so and leave the choice to the user.'
          : 'No other lifting days help.'
      );
    }
  }
  if (suggestion.move) {
    lines.push(...describeOption('Move lifting days', suggestion.move));
  }
  if (suggestion.fewer) {
    lines.push(
      ...describeOption(
        'Or do less, one lifting day a week fewer',
        suggestion.fewer
      )
    );
  }
  return lines.join('\n');
}

/** Longest calendar one call may ask for, so the answer stays readable. */
const MAX_CALENDAR_DAYS = 31;

function describeCalendar(calendar: TrainingCalendarResponse): string {
  const minutes = (value: number | null) =>
    value ? `, ${Math.round(value)} min` : '';
  const lines = [
    `# Training from ${calendar.start} to ${calendar.end} (today is ${calendar.today})`,
  ];
  for (let day = calendar.start; day <= calendar.end; day = addDays(day, 1)) {
    const items = [
      ...calendar.planned
        .filter((item) => item.day === day)
        .map((item) => {
          const name =
            item.source === 'runProgram'
              ? `${
                  item.programId && !isCustomProgramId(item.programId)
                    ? item.programId
                    : 'own run program'
                }, workout ${item.workoutNumber}`
              : (item.label ?? 'workout');
          return `- ${item.sport}: ${name}${minutes(item.plannedMinutes)} (${item.status})`;
        }),
      // A completion matched to a workout planned for another day is shown on
      // the day it was done, as the app's day marks do.
      ...calendar.completed
        .filter(
          (item) =>
            item.day === day &&
            (!item.plannedItemId ||
              !calendar.planned.some(
                (planned) =>
                  planned.day === day && planned.id === item.plannedItemId
              ))
        )
        .map(
          (item) =>
            `- ${item.sport}: ${item.name ?? 'workout'}${minutes(item.minutes)}${
              item.distanceKm
                ? `, ${Number(item.distanceKm.toFixed(2))} km`
                : ''
            } (done${item.plannedItemId ? '' : ', not planned'})`
        ),
    ];
    lines.push(
      `${WEEKDAY_NAMES[dayOfWeek(day)]} ${day}${items.length ? '' : ': nothing'}`,
      ...items
    );
  }
  const conflicts = calendar.conflicts ?? [];
  if (conflicts.length > 0) {
    lines.push(
      '',
      'Days that clash:',
      ...conflicts.map(
        (conflict) =>
          `- ${conflict.day}: ${REASONS[conflict.kind]} (${conflict.level})`
      )
    );
  }
  return lines.join('\n');
}

export function buildTrainingPlannerTools(userId: string, tz: string) {
  return {
    sparky_plan_training_week: tool({
      description: `Shows the user's planned running and lifting together, and finds better weekdays for the user's lifting plan next to their run program, so heavy leg days do not land right before a long or hard run and the week keeps a rest day. Runs stay where they are; exercises, sets and weights never change.

This tool takes a FLAT object with an "action" field. Do NOT nest fields under the action name.

Actions:
- action: 'get_training_calendar' (fields: start_date?, end_date?) — what is planned and done each day, runs and lifting together, and the days that clash. This week by default, a week from start_date without an end_date, at most 31 days. Use it for "what is my training this week".
- action: 'suggest_training_week' (fields: plan_id?) — looks at the next four weeks and says which lifting days to move and why. Without plan_id it takes the first active plan that can be improved. Changes nothing.
- action: 'apply_training_week' (fields: plan_id, plan_version, moves, confirmed) — makes one suggested change. Copy plan_id, plan_version and moves unchanged from the suggestion; anything else is refused. Needs confirmed=true after the user has agreed.
- action: 'undo_training_week' (fields: plan_id, plan_version, moves, confirmed) — puts the days back. Pass the same plan_id and moves, and the plan_version the change answered with. Refused once the plan was saved again. Needs confirmed=true after the user has agreed.

Present it as advice they can ignore, and say when an option means training one day less. On a weekly plan the calendar shows the new days for past weeks too.`,
      inputSchema: planTrainingWeekInput,
      execute: async (rawArgs) => {
        const parsed = planTrainingWeekSchema.safeParse(
          normalizeActionArgs(rawArgs, tz, VALID_ACTIONS, (args) =>
            args.start_date || args.end_date
              ? 'get_training_calendar'
              : 'suggest_training_week'
          )
        );
        if (!parsed.success) return formatZodError(parsed.error);
        const args: PlanTrainingWeekInput = parsed.data;
        try {
          if (args.action === 'get_training_calendar') {
            const { start_date, end_date } = args;
            const start =
              start_date ??
              weekStartOf(
                end_date ?? todayInZone(tz),
                await loadFirstDayOfWeek(userId)
              );
            const end = end_date ?? addDays(start, 6);
            const length = daysBetween(start, end) + 1;
            if (length < 1 || length > MAX_CALENDAR_DAYS) {
              return ERRORS.VALIDATION(
                `Ask for 1 to ${MAX_CALENDAR_DAYS} days, the first one first.`
              );
            }
            return describeCalendar(
              await getTrainingCalendar(userId, userId, start, end)
            );
          }
          if (args.action === 'suggest_training_week') {
            return describeSuggestion(
              await suggestTrainingWeek(userId, args.plan_id)
            );
          }
          const moves = describeTrainingWeekMoves(args.moves);
          const undo = args.action === 'undo_training_week';
          if (args.confirmed !== true) {
            return confirmFirst(
              undo
                ? `This will undo the change of lifting days (${moves}).`
                : `This will change the lifting days: ${moves}.`
            );
          }
          const save = undo ? undoTrainingWeek : applyTrainingWeek;
          const result = await save(userId, {
            planId: args.plan_id,
            updatedAt: args.plan_version,
            moves: args.moves,
          });
          return formatConfirmation(
            `${undo ? `Lifting days put back (undid ${moves})` : `Lifting days changed: ${moves}`}.${
              result.regenerationFailed
                ? ' Some planned diary entries could not be rewritten; saving the plan again fixes that.'
                : ''
            }${
              undo
                ? ''
                : ` To undo it: undo_training_week with the same plan_id and moves, and plan_version ${result.updatedAt}.`
            }`
          );
        } catch (error) {
          if (error instanceof TrainingWeekChangedError) {
            return ERRORS.VALIDATION(
              args.action === 'undo_training_week'
                ? 'The plan was saved since that change, so it cannot be undone here. Nothing was changed.'
                : 'The training has changed since that suggestion, or these are not the suggested changes. Nothing was changed. Call suggest_training_week again.'
            );
          }
          if (error instanceof CalendarEntryLimitError) {
            return ERRORS.VALIDATION(error.message);
          }
          log('error', '[Training Planner Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
