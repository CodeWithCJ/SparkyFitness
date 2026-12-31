import { guessRepExercise } from '../exerciseDefaults.ts';
import type { FormExercise } from './types.ts';

const EXCLUDED_SQUATS =
  /\b((single|one)[\s-]?leg(ged)?|pistol|shrimp|skater|cossack|sissy|wall|jump(ing)?|hack|belt|thrust)\b|\bsquat\s+(to|and|with)\b/;

const WIDE_STANCE_PATTERN = /\b(sumo|wide[\s-]?stance)\b/;

/**
 * Which form-checked exercise an exercise name belongs to, or null.
 * Narrower than `guessRepExercise` so unusual or combined movements still
 * count reps without receiving squat/deadlift form cues.
 */
export function formExerciseFor(name: string): FormExercise | null {
  const guessed = guessRepExercise(name);
  if (guessed === 'deadlift') return 'deadlift';
  if (guessed !== 'squat') return null;
  if (EXCLUDED_SQUATS.test(name.toLowerCase())) return null;
  return 'squat';
}

/** True for sumo or wide-stance lifts, which skip general lean limits. */
export function isWideStanceExercise(name: string): boolean {
  return WIDE_STANCE_PATTERN.test(name.toLowerCase());
}
