/**
 * Names of the cached document collections. One place, so the code that
 * fills a collection and the code that reads it cannot drift apart.
 */
export const CACHE_COLLECTIONS = {
  /** Saved workouts, keyed by preset id. */
  workoutPreset: 'workout_preset',
  /** The exercise library, keyed by exercise id. */
  exercise: 'exercise',
  /** The workout plans active on a day, keyed by YYYY-MM-DD. */
  planDay: 'plan_day',
  /** A day's workouts as the diary last loaded them, keyed by YYYY-MM-DD. */
  diaryDay: 'diary_day',
  /** The server's whole summary of a day, keyed by YYYY-MM-DD. */
  dailySummary: 'daily_summary',
  /** A day's itemized drinks (the water log), keyed by YYYY-MM-DD. */
  waterLog: 'water_log',
  /** The person's water containers (one document). */
  waterContainers: 'water_containers',
  /** A day's food entries as the diary last loaded them, keyed by YYYY-MM-DD. */
  diaryFoodDay: 'diary_food_day',
  /** Recent and most-used exercises, keyed by the requested count. */
  suggestedExercises: 'suggested_exercises',
  /** Best / last / recent sets, keyed by `exerciseStatsCacheKey`. */
  exerciseStats: 'exercise_stats',
  /** Single documents: the account's preferences, plate inventory. */
  preferences: 'preferences',
  plateInventory: 'plate_inventory',
  /** The places the person trains (one document). */
  gyms: 'gyms',
  /** The bar or machine each exercise uses (one document). */
  exerciseEquipmentLinks: 'exercise_equipment_links',
  /** Rep counting movement guides (one document). */
  movementGuides: 'movement_guides',
  /** The shopping list as last loaded (one document). */
  shoppingList: 'shopping_list',
  profile: 'profile',
  /** The person's foods, keyed by food id, searched by "brand name". */
  food: 'food',
  /** The person's meals (saved templates), keyed by meal id. */
  meal: 'meal',
  /** A food's barcode, keyed by the barcode: points at the food's id. */
  foodBarcode: 'food_barcode',
  /** Every serving of a food, keyed by food id. */
  foodVariants: 'food_variants',
  /** The recent and most-used foods lists (one document). */
  foodRecents: 'food_recents',
  /** A logged meal with its components, keyed by its id. */
  loggedMeal: 'logged_meal',
  /** The person's meal types (one document). */
  mealTypes: 'meal_types',
  /** The person's run program and place in it (one document). */
  runProgram: 'run_program',
  trainingBreaks: 'training_breaks',
  /** The person's own training programs (one document). */
  customRunPrograms: 'custom_run_programs',
  /** The training calendar for a range, keyed `<start>_<end>`. */
  trainingCalendar: 'training_calendar',
  /** The person's running goals (one document). */
  runGoals: 'run_goals',
  /** Fitness tests, newest first (one document). */
  fitnessTests: 'fitness_tests',
  /** Saved routes: the list under the single key, each route under its id. */
  routes: 'routes',
  /** Running shoes, keyed by the status asked for (`all` for none). */
  shoes: 'shoes',
  /** The person's connected data providers (one document). */
  externalProviders: 'external_providers',
  /** The person's immunization records (one document). */
  immunizations: 'immunizations',
  /** Routines with due/done/streak state, keyed by YYYY-MM-DD. */
  routines: 'routines',
  /** Achievements: `status`, `overview`, `history` and `events`. */
  achievements: 'achievements',
  /** The person's saved custom reports (one document). */
  customReports: 'custom_reports',
  /** The person's medications, keyed `all` or `active`. */
  medications: 'medications',
  /** A GLP-1 medication's titration steps, keyed by its id. */
  titration: 'titration',
  /** A day's dose log (injections included), keyed by YYYY-MM-DD. */
  medicationEntriesDay: 'medication_entries_day',
  /** A medication's injections, pens and site suggestion, keyed by its id. */
  injections: 'injections',
  pens: 'pens',
  siteSuggestion: 'site_suggestion',
  /** A day's mood check-ins, keyed by YYYY-MM-DD. */
  moodDay: 'mood_day',
  /** Mood answers that are not one day's list, keyed by what was asked. */
  moodOther: 'mood_other',
  /** A day's standard measurements, keyed by YYYY-MM-DD. */
  checkInDay: 'check_in_day',
  /** A day's custom measurements, keyed by YYYY-MM-DD. */
  customDay: 'custom_day',
  /** Custom categories and the previous-value hints. */
  measurementOther: 'measurement_other',
  /** A day's symptom entries, keyed by YYYY-MM-DD. */
  symptomDay: 'symptom_day',
  /** Symptom definitions, ongoing episodes, single entries and the like. */
  symptomOther: 'symptom_other',
  /** A day's bowel movement summary, keyed by YYYY-MM-DD. */
  bowelDay: 'bowel_day',
  /** A day marked symptom-free, keyed by YYYY-MM-DD. */
  symptomFreeDay: 'symptom_free_day',
  /** Journal lists, stats and prompts, keyed by what was asked. */
  journal: 'journal',
  /** The person's feature switches (one document). */
  featureChoices: 'feature_choices',
  /** Which runner routines the person has added (one document). */
  runnerRoutines: 'runner_routines',
  /** Markers the offline pack writes about itself. */
  pack: 'pack',
} as const;

/** Key of a collection that holds exactly one document. */
export const SINGLE_DOCUMENT_KEY = 'current';

/**
 * Marker written when the person's meals were last refreshed: an empty list
 * that was fetched is an answer, not "never kept".
 */
export const MEALS_KEPT_KEY = 'meals_kept';

/** Marker written when a full offline pack refresh has finished. */
export const PACK_COMPLETED_KEY = 'completed';

/**
 * Marker written when the food, meals and day totals of the pack have all
 * refreshed. Kept apart from the workout marker so a food refresh that failed
 * is tried again on the next trigger, not after the workout pack's six hours.
 */
export const FOOD_PACK_COMPLETED_KEY = 'food_completed';

/**
 * Last-time values are scoped by the saved workout they were done in, so the
 * same exercise is cached once per saved workout and once on its own.
 */
export function exerciseStatsCacheKey(
  exerciseId: string,
  presetId: number | null | undefined
): string {
  return `${exerciseId}|${presetId ?? '-'}`;
}
