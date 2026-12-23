import type { DailyActivity } from '../../services/adaptiveActivityService.js';

/** Logged workout calories per day, shaped as `getDailyActivity` returns them. */
export function workoutsByDay(
  days: readonly (readonly [string, number])[]
): Map<string, DailyActivity> {
  return new Map(
    days.map(([day, kcal]) => [
      day,
      {
        exercise: { activeCalories: 0, otherCalories: kcal, activitySteps: 0 },
        backgroundStepCalories: 0,
      },
    ])
  );
}
