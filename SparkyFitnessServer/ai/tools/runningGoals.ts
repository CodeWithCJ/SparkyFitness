import { todayInZone, type GetRunGoalsResponse } from '@workspace/shared';
import { actorUserIdFor } from '../../db/poolManager.js';
import {
  InvalidRunGoalsError,
  upsertRunGoals,
} from '../../models/runGoalRepository.js';
import { getRunGoalsWithProgress } from '../../services/runGoalService.js';
import { ERRORS } from './errors.js';
import { confirmFirst, formatConfirmation } from './formatting.js';
import type { ManageRunProgramInput } from './schemas/runProgram.js';

export type RunningGoalsInput = Extract<
  ManageRunProgramInput,
  { action: 'get_running_goals' | 'set_running_goals' }
>;

const km = (value: number): string => `${Number(value.toFixed(2))} km`;

function describeGoals({ goals, progress }: GetRunGoalsResponse): string {
  const lines = [
    goals?.weekly_distance_km
      ? `Weekly distance: ${km(goals.weekly_distance_km)}`
      : 'Weekly distance: no target',
    `This week (${progress.week_start} to ${progress.week_end}): ${km(progress.week_distance_km)} in ${progress.run_count} runs${
      progress.weekly_percent === null
        ? ''
        : `, ${progress.weekly_percent}% of the target`
    }`,
  ];
  if (goals?.race_date) {
    const left = progress.race_days_left ?? 0;
    lines.push(
      `Race: ${[
        goals.race_name,
        goals.race_distance_km && km(goals.race_distance_km),
        `on ${goals.race_date}`,
      ]
        .filter(Boolean)
        .join(', ')} (${
        left > 0 ? `${left} days left` : left === 0 ? 'today' : 'over'
      })`
    );
  } else {
    lines.push('Race: none');
  }
  return lines.join('\n');
}

/** Reads and changes the running goals for sparky_manage_run_program. */
export async function manageRunningGoals(
  userId: string,
  args: RunningGoalsInput,
  tz: string
): Promise<string> {
  const actor = actorUserIdFor(userId);
  if (args.action === 'get_running_goals') {
    return describeGoals(await getRunGoalsWithProgress(userId, actor));
  }
  const { action: _action, confirmed, ...fields } = args;
  // Without its day a race has no name or distance either.
  const body =
    fields.race_date === null
      ? { ...fields, race_name: null, race_distance_km: null }
      : fields;
  if (confirmed !== true) {
    const changes = [
      ['weekly distance', body.weekly_distance_km, ' km'],
      ['race day', body.race_date, ''],
      ['race name', body.race_name, ''],
      ['race distance', body.race_distance_km, ' km'],
    ].flatMap(([label, value, unit]) =>
      value === undefined
        ? []
        : [value === null ? `clear the ${label}` : `${label} ${value}${unit}`]
    );
    return confirmFirst(
      `This will change the running goals: ${changes.join(', ')}.`
    );
  }
  try {
    await upsertRunGoals(userId, body, todayInZone(tz), actor);
  } catch (error) {
    if (error instanceof InvalidRunGoalsError) {
      return ERRORS.VALIDATION(error.message);
    }
    throw error;
  }
  return `${formatConfirmation('Running goals changed.')}\n\n${describeGoals(
    await getRunGoalsWithProgress(userId, actor)
  )}`;
}
