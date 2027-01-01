import measurementRepository from '../models/measurementRepository.js';
import symptomContextRepository from '../models/symptomContextRepository.js';

// What the diary holds for a day, for the views that show what else was logged
// around an entry (symptoms, bowel tracking). Read through the caller's
// row-level security, so a delegate only sees what they are allowed to.

/** A day's worth of names shown per entry; keeps the report readable. */
const MAX_NAMES_PER_DAY = 30;

export interface DiaryDay {
  foods: string[];
  alcohol_g: number;
  /** Null when no food with a fibre value was logged. */
  fibre_g: number | null;
  water_ml: number | null;
  steps: number | null;
  workouts: string[];
}

function groupNames<T extends { entry_date: string }>(
  rows: T[],
  pick: (row: T) => string
): Map<string, string[]> {
  const byDay = new Map<string, string[]>();
  for (const row of rows) {
    const list = byDay.get(row.entry_date) ?? [];
    list.push(pick(row));
    byDay.set(row.entry_date, list);
  }
  return byDay;
}

export async function loadDiaryDays(
  userId: string,
  dates: string[]
): Promise<(date: string) => DiaryDay> {
  const sorted = [...dates].sort();
  const [foods, water, steps, workouts] = await Promise.all([
    symptomContextRepository.getFoodNames(
      userId,
      sorted[0] as string,
      sorted[sorted.length - 1] as string
    ),
    measurementRepository.getWaterIntakesByDates(userId, sorted),
    symptomContextRepository.getSteps(userId, sorted),
    symptomContextRepository.getWorkoutNames(userId, sorted),
  ]);

  const foodsByDay = groupNames(foods, (r) => r.food_name);
  const alcoholByDay = new Map<string, number>();
  const fibreByDay = new Map<string, number>();
  for (const row of foods) {
    const g = Number(row.alcohol_g) || 0;
    if (g > 0) {
      alcoholByDay.set(
        row.entry_date,
        (alcoholByDay.get(row.entry_date) ?? 0) + g
      );
    }
    if (row.fibre_g !== null && row.fibre_g !== undefined) {
      fibreByDay.set(
        row.entry_date,
        (fibreByDay.get(row.entry_date) ?? 0) + Number(row.fibre_g)
      );
    }
  }
  const workoutsByDay = groupNames(workouts, (r) => r.exercise_name);
  const waterByDay = new Map<string, number>(
    (water as Array<{ entry_date: string; water_ml: number | string }>).map(
      (r) => [r.entry_date, Number(r.water_ml)]
    )
  );
  const stepsByDay = new Map(steps.map((r) => [r.entry_date, Number(r.steps)]));

  return (date) => ({
    foods: (foodsByDay.get(date) ?? []).slice(0, MAX_NAMES_PER_DAY),
    alcohol_g: alcoholByDay.get(date) ?? 0,
    fibre_g: fibreByDay.get(date) ?? null,
    water_ml: waterByDay.get(date) ?? null,
    steps: stepsByDay.get(date) ?? null,
    workouts: [...new Set(workoutsByDay.get(date) ?? [])].slice(
      0,
      MAX_NAMES_PER_DAY
    ),
  });
}
