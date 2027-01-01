import type {
  TrainingConsistency,
  TrainingConsistencyModality,
} from '../schemas/api/TrainingConsistency.api.zod.ts';
import {
  isCardioModality,
  resolveExerciseModality,
} from '../constants/exercise.ts';
import { countPausedDays, type DayPause } from './dayPauses.ts';
import { addDays, dayOfWeek } from './timezone.ts';
import {
  calculateMuscleGroupSets,
  type MuscleEntry,
} from './exerciseMuscleAggregates.ts';

export type TrainingConsistencyEntry = MuscleEntry & {
  entry_date?: string;
  exercise_modality?: string | null;
  exercise_category?: string | null;
  exercise_equipment?: readonly (string | null | undefined)[] | string | null;
};

/**
 * Whether a logged entry is lifting: it has sets and is not cardio, stretching
 * or flexibility work, or a timed-only set outside a strength or isometric
 * category. The one rule the consistency view and muscle recovery share.
 */
export function isLiftingEntry(entry: TrainingConsistencyEntry): boolean {
  const modalityOfEntry = resolveExerciseModality(
    entry.exercise_modality,
    entry.exercise_category,
    entry.exercise_equipment
  );
  const category = String(entry.exercise_category ?? '')
    .trim()
    .toLowerCase();
  const sets = (entry.sets ?? []) as readonly {
    reps?: number | string | null;
    weight?: number | string | null;
    duration?: number | string | null;
    distance?: number | string | null;
  }[];
  // Sets with only a time or a distance: what a synced run, walk or timed
  // workout looks like, whatever category the sync gave it.
  const timedOnly =
    sets.length > 0 &&
    sets.every((s) => !Number(s.reps) && !Number(s.weight)) &&
    sets.some((s) => Number(s.duration) > 0 || Number(s.distance) > 0);
  const loadedEffort =
    modalityOfEntry === 'weight_duration' ||
    modalityOfEntry === 'weight_distance';
  // Cardio and flexibility work never marks a lifting day. A timed set is a
  // strength hold (a plank) only in a strength or isometric category.
  const notLifting =
    isCardioModality(modalityOfEntry) ||
    ['cardio', 'stretching', 'flexibility'].includes(category) ||
    ((modalityOfEntry === 'duration' || timedOnly) &&
      !loadedEffort &&
      !['strength', 'isometric', 'isometrics'].includes(category));
  return sets.length > 0 && !notLifting;
}

/**
 * Keeps the entries a view counts (#3516). Strength is a workout with sets that
 * is not cardio, so a synced walk or a stretching session does not mark a
 * lifting day. Cardio is a cardio-style exercise, or an activity with no sets.
 * `all` keeps everything.
 */
export function filterEntriesByModality<T extends TrainingConsistencyEntry>(
  entries: readonly T[],
  modality: TrainingConsistencyModality
): T[] {
  if (modality === 'all') return [...entries];
  return entries.filter((entry) => {
    const strength = isLiftingEntry(entry);
    return modality === 'strength' ? strength : !strength;
  });
}

/** Days off from which a week without a workout is a week off. */
export const FROZEN_WEEK_DAYS = 4;

/** How many weeks of history the consistency view looks at. */
export const TRAINING_CONSISTENCY_WEEKS = 26;

/**
 * First day of the week that contains `day`. `firstDayOfWeek` follows the
 * account preference (0 = Sunday ... 6 = Saturday) and defaults to Monday.
 */
export function weekStartOf(day: string, firstDayOfWeek: number = 1): string {
  return addDays(day, -((dayOfWeek(day) - firstDayOfWeek + 7) % 7));
}

function dayOnly(value: string): string {
  return value.length === 10 ? value : value.slice(0, 10);
}

/**
 * Training days, weekly streak and working sets per muscle for the current and
 * previous week. `entries` are logged exercise entries; any with a date counts
 * as a workout day, the way the exercise dashboard's own streak does. Entries
 * outside the window are ignored.
 *
 * A week mostly marked as time off (`FROZEN_WEEK_DAYS` or more) without a
 * workout freezes the streak: it neither breaks it nor adds to it, and is
 * counted apart so the streak can say so.
 */
export function buildTrainingConsistency(
  entries: readonly TrainingConsistencyEntry[],
  today: string,
  weekCount: number = TRAINING_CONSISTENCY_WEEKS,
  firstDayOfWeek: number = 1,
  pauses: readonly DayPause[] = []
): TrainingConsistency {
  const currentWeekStart = weekStartOf(today, firstDayOfWeek);
  const firstWeekStart = addDays(currentWeekStart, -7 * (weekCount - 1));
  const lastWeekStart = addDays(currentWeekStart, -7);

  const daysByWeek = new Map<string, Set<string>>();
  for (let i = 0; i < weekCount; i += 1) {
    daysByWeek.set(addDays(firstWeekStart, 7 * i), new Set());
  }
  const thisWeekEntries: TrainingConsistencyEntry[] = [];
  const lastWeekEntries: TrainingConsistencyEntry[] = [];

  for (const entry of entries) {
    if (!entry.entry_date) continue;
    const day = dayOnly(entry.entry_date);
    if (day > today) continue;
    const weekStart = weekStartOf(day, firstDayOfWeek);
    const bucket = daysByWeek.get(weekStart);
    if (!bucket) continue;
    bucket.add(day);
    if (weekStart === currentWeekStart) thisWeekEntries.push(entry);
    else if (weekStart === lastWeekStart) lastWeekEntries.push(entry);
  }

  const weeks = [...daysByWeek.entries()].map(([weekStart, days]) => {
    const off =
      days.size === 0 &&
      countPausedDays(weekStart, addDays(weekStart, 6), pauses) >=
        FROZEN_WEEK_DAYS;
    return { weekStart, workoutDays: days.size, ...(off && { off }) };
  });
  const trainingDays = [...daysByWeek.values()]
    .flatMap((days) => [...days])
    .sort();

  let longest = 0;
  let longestWeeksOff = 0;
  let run = 0;
  let runOff = 0;
  // Weeks off since the last training week: part of the streak only once
  // training goes on after them.
  let pending = 0;
  for (const week of weeks) {
    if (week.workoutDays > 0) {
      runOff = run > 0 ? runOff + pending : 0;
      run += 1;
      pending = 0;
      if (run > longest) {
        longest = run;
        longestWeeksOff = runOff;
      }
    } else if (week.off) {
      pending += 1;
    } else {
      run = 0;
      runOff = 0;
      pending = 0;
    }
  }

  // Count back from the current week, or from last week while this one is
  // still empty.
  let index = weeks.length - 1;
  if (weeks[index]!.workoutDays === 0 && !weeks[index]!.off) index -= 1;
  let current = 0;
  let currentWeeksOff = 0;
  let skipped = 0;
  for (; index >= 0; index -= 1) {
    const week = weeks[index]!;
    if (week.workoutDays > 0) {
      current += 1;
      currentWeeksOff += skipped;
      skipped = 0;
    } else if (week.off) {
      skipped += 1;
    } else {
      break;
    }
  }

  return {
    today,
    firstDayOfWeek,
    weeks,
    trainingDays,
    weeklyStreak: {
      current,
      longest,
      ...(pauses.length > 0 && { currentWeeksOff, longestWeeksOff }),
    },
    muscleSets: {
      thisWeek: calculateMuscleGroupSets(thisWeekEntries),
      lastWeek: calculateMuscleGroupSets(lastWeekEntries),
    },
  };
}
