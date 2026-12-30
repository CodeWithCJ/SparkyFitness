import { tool } from 'ai';
import {
  type TrainingConflictKind,
  type TrainingWeekOption,
  type SuggestTrainingWeekResponse,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  applyTrainingWeek,
  suggestTrainingWeek,
  TrainingWeekChangedError,
} from '../../services/trainingPlannerService.js';
import { ERRORS, formatZodError } from './errors.js';
import { formatConfirmation } from './formatting.js';
import { normalizeActionArgs } from './dates.js';
import {
  describeTrainingWeekMoves,
  planTrainingWeekInput,
  planTrainingWeekSchema,
  TRAINING_PLANNER_ACTIONS,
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

export function buildTrainingPlannerTools(userId: string, tz: string) {
  return {
    sparky_plan_training_week: tool({
      description: `Finds better weekdays for the user's lifting plan next to their run program, so heavy leg days do not land right before a long or hard run and the week keeps a rest day. Runs stay where they are; exercises, sets and weights never change.

This tool takes a FLAT object with an "action" field. Do NOT nest fields under the action name.

Actions:
- action: 'suggest_training_week' (fields: plan_id?) — looks at the next four weeks and says which lifting days to move and why. Without plan_id it takes the first active plan that can be improved. Changes nothing.
- action: 'apply_training_week' (fields: plan_id, plan_version, moves, confirmed) — makes one suggested change. Copy plan_id, plan_version and moves unchanged from the suggestion; anything else is refused. Needs confirmed=true after the user has agreed.

Present it as advice they can ignore, and say when an option means training one day less. On a weekly plan the calendar shows the new days for past weeks too.`,
      inputSchema: planTrainingWeekInput,
      execute: async (rawArgs) => {
        const parsed = planTrainingWeekSchema.safeParse(
          normalizeActionArgs(
            rawArgs,
            tz,
            VALID_ACTIONS,
            () => 'suggest_training_week'
          )
        );
        if (!parsed.success) return formatZodError(parsed.error);
        const args: PlanTrainingWeekInput = parsed.data;
        try {
          if (args.action === 'suggest_training_week') {
            return describeSuggestion(
              await suggestTrainingWeek(userId, args.plan_id)
            );
          }
          const moves = describeTrainingWeekMoves(args.moves);
          if (args.confirmed !== true) {
            return `This will change the lifting days: ${moves}. Confirm with the user first. If they agree, call this action again with the same fields and confirmed=true. Nothing was changed.`;
          }
          const result = await applyTrainingWeek(userId, {
            planId: args.plan_id,
            updatedAt: args.plan_version,
            moves: args.moves,
          });
          return formatConfirmation(
            `Lifting days changed: ${moves}.${
              result.regenerationFailed
                ? ' Some planned diary entries could not be rewritten; saving the plan again fixes that.'
                : ''
            }`
          );
        } catch (error) {
          if (error instanceof TrainingWeekChangedError) {
            return ERRORS.VALIDATION(
              'The training has changed since that suggestion, or these are not the suggested changes. Nothing was changed. Call suggest_training_week again.'
            );
          }
          log('error', '[Training Planner Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
