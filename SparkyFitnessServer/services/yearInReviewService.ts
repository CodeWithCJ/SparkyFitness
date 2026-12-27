import { addDays, type YearInReviewResponse } from '@workspace/shared';
import yearInReviewRepository from '../models/yearInReviewRepository.js';

/** The longest run of days in a row, from sorted unique day strings. */
function longestStreak(days: readonly string[]): number {
  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of days) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return longest;
}

/** The index of the largest count, the earliest one on a tie. */
function busiest(counts: readonly number[]): number {
  return counts.indexOf(Math.max(...counts));
}

function weekdayCounts(days: readonly string[]): number[] {
  const counts = Array.from({ length: 7 }, () => 0);
  for (const day of days) counts[new Date(`${day}T00:00:00Z`).getUTCDay()]++;
  return counts;
}

/** Null unless there is something: assisted sets or a bad entry can go below zero. */
const positiveOrNull = (total: number) => (total > 0 ? total : null);

async function getYearInReview(
  userId: string,
  year: number
): Promise<YearInReviewResponse> {
  const rows = await yearInReviewRepository.getYearInReviewRows(
    userId,
    `${year}-01-01`,
    `${year}-12-31`
  );

  const byMonth = Array.from({ length: 12 }, () => 0);
  let workouts = 0;
  let activeMinutes = 0;
  for (const row of rows.months) {
    byMonth[row.month - 1] = row.workouts;
    workouts += row.workouts;
    activeMinutes += row.minutes;
  }

  const totalSteps =
    rows.totalSteps === null ? null : Math.round(rows.totalSteps);
  const averageSleepSeconds =
    rows.averageSleepSeconds === null
      ? null
      : Math.round(rows.averageSleepSeconds);

  return {
    year,
    workouts:
      workouts > 0
        ? {
            count: workouts,
            activeMinutes: Math.round(activeMinutes),
            byMonth,
            // Rounded first: a total that rounds to nothing is no total.
            totalVolumeKg: positiveOrNull(Math.round(rows.totalVolumeKg)),
            totalDistanceKm: positiveOrNull(
              Math.round(rows.totalDistanceKm * 10) / 10
            ),
          }
        : null,
    consistency:
      rows.trainedDays.length > 0
        ? {
            longestStreakDays: longestStreak(rows.trainedDays),
            trainedDays: rows.trainedDays.length,
            bestMonth: busiest(byMonth),
            favouriteWeekday: busiest(weekdayCounts(rows.trainedDays)),
          }
        : null,
    topExercises: rows.topExercises.length > 0 ? rows.topExercises : null,
    food:
      rows.foodDays > 0
        ? { daysLogged: rows.foodDays, topFoods: rows.topFoods }
        : null,
    stepsAndSleep:
      totalSteps === null && averageSleepSeconds === null
        ? null
        : { totalSteps, averageSleepSeconds },
  };
}

export default { getYearInReview };
