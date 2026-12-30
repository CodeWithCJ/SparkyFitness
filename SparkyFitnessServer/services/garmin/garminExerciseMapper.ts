import { log } from '../../config/logging.js';
import exerciseRepository from '../../models/exercise.js';
import garminExerciseLinkRepository from '../../models/garminExerciseLinkRepository.js';
import { deriveExerciseModality, isExerciseModality } from '@workspace/shared';

const GARMIN_CARDIO_CATEGORY_INDICATORS = [
  'running',
  'walking',
  'cycling',
  'biking',
  'hiking',
  'swimming',
  'rowing',
  'elliptical',
  'treadmill',
  'cardio',
];

// Muscle vocabulary matches the free-exercise-db dataset already used to populate
// `exercises.primary_muscles`/`secondary_muscles` for every other exercise source
// (see BodyMapFilter.tsx's svgClassToSchemaName for the same names: "abdominals",
// "lower back", "quadriceps", etc.) so Garmin-created exercises render on the body map
// and filter correctly alongside everything else, instead of needing their own scheme.
//
// Garmin Connect's exerciseSets[].category/subCategory enum (BENCH_PRESS, LAT_PULLDOWN,
// ...) has no muscle field of its own; this is a best-effort mapping from that category
// name to the muscles it primarily/secondarily works. Unmapped categories fall through
// to empty arrays (exercise created with no muscle data) rather than guessing.
const GARMIN_CATEGORY_TO_MUSCLES: Record<
  string,
  { primary: string[]; secondary: string[] }
> = {
  BENCH_PRESS: { primary: ['chest'], secondary: ['triceps', 'shoulders'] },
  CHEST_PRESS: { primary: ['chest'], secondary: ['triceps', 'shoulders'] },
  FLYE: { primary: ['chest'], secondary: ['shoulders'] },
  PUSH_UP: { primary: ['chest'], secondary: ['triceps', 'shoulders'] },
  DIP: { primary: ['chest', 'triceps'], secondary: ['shoulders'] },
  SHOULDER_PRESS: { primary: ['shoulders'], secondary: ['triceps'] },
  SHOULDER_STABILITY: { primary: ['shoulders'], secondary: [] },
  SHRUG: { primary: ['traps'], secondary: ['shoulders'] },
  LATERAL_RAISE: { primary: ['shoulders'], secondary: [] },
  LAT_PULLDOWN: { primary: ['lats'], secondary: ['biceps'] },
  PULL_UP: { primary: ['lats'], secondary: ['biceps', 'shoulders'] },
  ROW: { primary: ['middle back', 'lats'], secondary: ['biceps'] },
  HYPEREXTENSION: {
    primary: ['lower back'],
    secondary: ['glutes', 'hamstrings'],
  },
  CURL: { primary: ['biceps'], secondary: ['forearms'] },
  TRICEPS_EXTENSION: { primary: ['triceps'], secondary: [] },
  CORE: { primary: ['abdominals'], secondary: [] },
  CRUNCH: { primary: ['abdominals'], secondary: [] },
  SIT_UP: { primary: ['abdominals'], secondary: ['hip flexors'] },
  PLANK: { primary: ['abdominals'], secondary: ['shoulders'] },
  LEG_RAISE: { primary: ['abdominals'], secondary: ['hip flexors'] },
  CHOP: { primary: ['abdominals'], secondary: ['shoulders'] },
  SQUAT: { primary: ['quadriceps'], secondary: ['glutes', 'hamstrings'] },
  LEG_PRESS: { primary: ['quadriceps'], secondary: ['glutes', 'hamstrings'] },
  LEG_CURL: { primary: ['hamstrings'], secondary: [] },
  LEG_EXTENSION: { primary: ['quadriceps'], secondary: [] },
  LUNGE: { primary: ['quadriceps'], secondary: ['glutes', 'hamstrings'] },
  DEADLIFT: {
    primary: ['lower back', 'hamstrings'],
    secondary: ['glutes', 'traps'],
  },
  HIP_RAISE: { primary: ['glutes'], secondary: ['hamstrings'] },
  HIP_SWING: { primary: ['glutes'], secondary: ['hamstrings'] },
  HIP_STABILITY: { primary: ['glutes'], secondary: ['abductors'] },
  CALF_RAISE: { primary: ['calves'], secondary: [] },
  OLYMPIC_LIFT: {
    primary: ['quadriceps', 'shoulders'],
    secondary: ['glutes', 'traps'],
  },
  PLYO: { primary: ['quadriceps'], secondary: ['calves', 'glutes'] },
  TOTAL_BODY: {
    primary: ['abdominals'],
    secondary: ['shoulders', 'quadriceps'],
  },
  WARM_UP: { primary: [], secondary: [] },
  RUN: { primary: ['quadriceps', 'hamstrings'], secondary: ['calves'] },
  BIKE: { primary: ['quadriceps'], secondary: ['calves', 'hamstrings'] },
};

/**
 * Best-effort mapping from a Garmin exercise category (e.g. "BENCH_PRESS") to the
 * primary/secondary muscle vocabulary used throughout the app. Returns empty arrays for
 * unrecognized categories rather than guessing from the exercise name.
 */
export function mapGarminCategoryToMuscles(rawCategory: unknown): {
  primary: string[];
  secondary: string[];
} {
  if (typeof rawCategory !== 'string' || rawCategory.trim().length === 0) {
    return { primary: [], secondary: [] };
  }
  const normalized = rawCategory
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return (
    GARMIN_CATEGORY_TO_MUSCLES[normalized] || { primary: [], secondary: [] }
  );
}

/**
 * Maps Garmin categories to user-defined categories.
 * Supported categories: general, strength, cardio, yoga, powerlifting, olympic weightlifting, strongman, plyometrics, stretching, isometrics.
 */
export function mapGarminExerciseCategory(rawCategory: unknown): string {
  if (typeof rawCategory !== 'string' || rawCategory.trim().length === 0) {
    return 'general';
  }

  const normalized = rawCategory
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  const uppercaseKey = normalized.toUpperCase();

  // Yoga
  if (normalized.includes('yoga')) {
    return 'yoga';
  }

  // Stretching
  if (normalized.includes('stretching') || normalized.includes('flexibility')) {
    return 'stretching';
  }

  // Plyometrics
  if (normalized.includes('plyometrics') || normalized.includes('plyo')) {
    return 'plyometrics';
  }

  // Cardio indicators (including RUN, BIKE)
  if (
    uppercaseKey === 'RUN' ||
    uppercaseKey === 'BIKE' ||
    GARMIN_CARDIO_CATEGORY_INDICATORS.some((indicator) =>
      normalized.includes(indicator)
    )
  ) {
    return 'cardio';
  }

  // Olympic
  if (
    normalized.includes('olympic') ||
    normalized.includes('weightlifting') ||
    normalized.includes('weight_lifting')
  ) {
    if (normalized.includes('olympic')) return 'olympic weightlifting';
  }

  // Warm up
  if (uppercaseKey === 'WARM_UP') {
    return 'general';
  }

  // Known Garmin strength category from the muscle map
  if (GARMIN_CATEGORY_TO_MUSCLES[uppercaseKey]) {
    return 'strength';
  }

  // Strength
  if (
    normalized.includes('strength_training') ||
    normalized.includes('strength') ||
    normalized.includes('weight_lifting') ||
    normalized.includes('weightlifting')
  ) {
    return 'strength';
  }

  // Powerlifting
  if (normalized.includes('powerlifting')) {
    return 'powerlifting';
  }

  // Strongman
  if (normalized.includes('strongman')) {
    return 'strongman';
  }

  // Isometrics
  if (normalized.includes('isometric')) {
    return 'isometrics';
  }

  // If the category itself looks like an exercise (e.g. LEG_CURL), it's likely strength
  if (normalized.includes('_')) {
    return 'strength';
  }

  return 'general';
}

/**
 * Formats an exercise name to Title Case.
 * Example: "LEG_CURL" -> "Leg Curl", "LEG CURL" -> "Leg Curl"
 */
export function formatExerciseName(name: string): string {
  if (!name) return 'Unknown Exercise';

  return name
    .replace(/_/g, ' ')
    .toLowerCase()
    .split(' ')
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** "Rope Pressdown", "ropePressdown" and "ROPE_PRESSDOWN" as Garmin's code. */
function toGarminCode(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
}

/** The exercise that was sent to Garmin under this code, if one was. */
async function findSentExercise(
  userId: string,
  rawName: string,
  rawCategory: unknown
) {
  if (typeof rawCategory !== 'string' || !rawName) return null;
  const exerciseId = await garminExerciseLinkRepository.findLinkedExerciseId(
    userId,
    { category: toGarminCode(rawCategory), exercise: toGarminCode(rawName) }
  );
  return exerciseId
    ? exerciseRepository.getExerciseById(exerciseId, userId)
    : null;
}

/** An exercise named the same apart from capitals, spaces and punctuation. */
async function findExerciseNamedAlike(userId: string, rawName: string) {
  // A name in another script would lose letters here and match a shorter one.
  if (!/^[\x20-\x7e]+$/.test(rawName)) return null;
  const compactName = rawName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!compactName) return null;
  const exerciseId =
    await garminExerciseLinkRepository.findExerciseIdByCompactName(
      userId,
      compactName
    );
  return exerciseId
    ? exerciseRepository.getExerciseById(exerciseId, userId)
    : null;
}

/**
 * Gets an existing exercise or creates a new one, ensuring name is Title Case
 * and handling potential duplicates from previous Garmin imports. An exercise
 * sent to Garmin from here comes back as itself, whatever Garmin calls it.
 */
export async function getOrCreateGarminExercise(
  userId: string,
  rawName: string,
  rawCategory: unknown,
  source = 'garmin'
) {
  const formattedName = formatExerciseName(rawName);
  const mappedCategory = mapGarminExerciseCategory(rawCategory);
  const { primary: primaryMuscles, secondary: secondaryMuscles } =
    mapGarminCategoryToMuscles(rawCategory);

  /** Fills a category or muscles the person's own exercise does not have yet. */
  const fillMissingDetails = async (
    found: NonNullable<
      Awaited<ReturnType<typeof exerciseRepository.findExerciseByNameAndUserId>>
    >
  ) => {
    if (found.user_id !== userId) return found;
    const updates: {
      category?: string;
      modality?: ReturnType<typeof deriveExerciseModality>;
      primary_muscles?: string[];
      secondary_muscles?: string[];
    } = {};
    if (
      (found.category === 'general' || found.category === 'Uncategorized') &&
      mappedCategory !== 'general'
    ) {
      updates.category = mappedCategory;
      // A modality the person chose stays; only a missing one is derived.
      if (!isExerciseModality(found.modality)) {
        updates.modality = deriveExerciseModality(mappedCategory);
      }
    }
    // Backfill muscles for a previously-created Garmin exercise that has none, so
    // the body map and muscle-group reports work for entries synced before this
    // mapping existed, without touching exercises the user has since edited.
    const isEmptyMuscles = (value: unknown) =>
      !value ||
      value === '[]' ||
      value === 'null' ||
      (Array.isArray(value) && value.length === 0);
    if (isEmptyMuscles(found.primary_muscles) && primaryMuscles.length > 0) {
      updates.primary_muscles = primaryMuscles;
      // Secondary muscles the person already chose are kept.
      if (isEmptyMuscles(found.secondary_muscles)) {
        updates.secondary_muscles = secondaryMuscles;
      }
    }
    if (Object.keys(updates).length > 0) {
      await exerciseRepository.updateExercise(found.id, userId, updates);
      Object.assign(found, updates);
    }
    return found;
  };

  // 1. The exercise that was sent to Garmin under this code
  const sent = await findSentExercise(userId, rawName, rawCategory);
  if (sent) return fillMissingDetails(sent);

  // 2. Try to find by formatted name (Title Case)
  let exercise = await exerciseRepository.findExerciseByNameAndUserId(
    formattedName,
    userId
  );
  if (exercise) return fillMissingDetails(exercise);

  // 3. Try to find by uppercase name (to catch existing "LEG CURL" style entries)
  const uppercaseName = rawName.toUpperCase().replace(/_/g, ' ');
  if (uppercaseName !== formattedName) {
    exercise = await exerciseRepository.findExerciseByNameAndUserId(
      uppercaseName,
      userId
    );

    if (exercise) {
      // If found by uppercase name, rename it to Title Case
      log(
        'info',
        `[garminExerciseMapper] Renaming existing exercise "${exercise.name}" (ID: ${exercise.id}) to "${formattedName}"`
      );

      if (exercise.user_id === userId) {
        const hasNoMuscles =
          !exercise.primary_muscles ||
          exercise.primary_muscles === '[]' ||
          exercise.primary_muscles === 'null';
        await exerciseRepository.updateExercise(exercise.id, userId, {
          name: formattedName,
          category: mappedCategory,
          modality: deriveExerciseModality(mappedCategory),
          ...(hasNoMuscles && primaryMuscles.length > 0
            ? {
                primary_muscles: primaryMuscles,
                secondary_muscles: secondaryMuscles,
              }
            : {}),
        });
        exercise.name = formattedName;
        exercise.category = mappedCategory;
      }
      return exercise;
    }
  }

  // 4. The same name written another way, such as "Rope Press-down"
  const alike = await findExerciseNamedAlike(userId, rawName);
  if (alike) return fillMissingDetails(alike);

  // 5. Not found, create new exercise
  log(
    'info',
    `[garminExerciseMapper] Creating new Garmin exercise: "${formattedName}" (Category: ${mappedCategory})`
  );
  return await exerciseRepository.createExercise({
    user_id: userId,
    name: formattedName,
    category: mappedCategory,
    source: source,
    is_custom: true,
    shared_with_public: false,
    force: null,
    level: null,
    mechanic: null,
    equipment: null,
    primary_muscles: primaryMuscles.length > 0 ? primaryMuscles : null,
    secondary_muscles: secondaryMuscles.length > 0 ? secondaryMuscles : null,
    instructions: null,
    images: null,
  });
}
