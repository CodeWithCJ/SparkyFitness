import {
  CANONICAL_EQUIPMENT,
  isIgnoredEquipment,
  normalizeEquipment,
  type CanonicalEquipment,
} from '../constants/exerciseTaxonomy.ts';

/**
 * Whether an exercise can be done at a saved gym, and why not. Server, web and
 * mobile all ask here. It only ever marks an exercise: nothing is hidden or
 * removed on its say-so.
 */

/** Gear a gym can have besides equipment that carries the load. */
export const GYM_FEATURES = ['bench', 'rack', 'pull_up_bar'] as const;
export type GymFeature = (typeof GYM_FEATURES)[number];

/** Equipment a gym can tick. Bodyweight is always available, so it is not one. */
export const GYM_EQUIPMENT = CANONICAL_EQUIPMENT.filter(
  (item): item is Exclude<CanonicalEquipment, 'body only'> =>
    item !== 'body only'
);
export type GymEquipment = (typeof GYM_EQUIPMENT)[number];

export interface GymGear {
  equipment: readonly string[];
  features: readonly string[];
}

export interface GymFitExercise {
  name: string;
  equipment?: readonly string[] | null;
}

export type GymFitStatus = 'fits' | 'unknown' | 'missing';

export interface GymFit {
  status: GymFitStatus;
  missingEquipment: GymEquipment[];
  missingFeatures: GymFeature[];
}

const RACK_NAMES = new Set(['rack', 'squat rack', 'power rack']);
const PULL_UP_BAR_NAMES = new Set(['pull-up bar', 'pullup bar', 'pull up bar']);
/** Listed as equipment, but no reason to say a place cannot do the exercise. */
const ALWAYS_AVAILABLE = new Set(['gym mat', 'mat']);

const BENCH_NAME = /\bbench\b/;
/** The gap is bounded, so a very long name cannot make the match slow. */
const ANGLED_LIFT_NAME =
  /\b(incline|decline)\b.{0,60}\b(press|presses|fly|flye|flyes|flies|curl|curls|row|rows|raise|raises|extension|extensions)\b/;
/** Longest name read for its wording; a longer one is cut first. */
const NAME_READ_LIMIT = 200;
const SQUAT_NAME = /\bsquats?\b/;
const RACKLESS_SQUAT_NAME = /\b(zercher|hack|jefferson|overhead|landmine)\b/;
const RACK_PULL_NAME = /\brack pulls?\b/;
const PULL_UP_BAR_NAME =
  /\b(pull[\s-]?ups?|chin[\s-]?ups?|muscle[\s-]?ups?|hanging)\b/;

function requirementsOf(exercise: GymFitExercise): {
  recorded: boolean;
  equipment: Set<GymEquipment>;
  features: Set<GymFeature>;
} {
  const equipment = new Set<GymEquipment>();
  const features = new Set<GymFeature>();
  let recorded = false;

  for (const raw of exercise.equipment ?? []) {
    const value = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!value) continue;
    recorded = true;
    if (isIgnoredEquipment(value)) features.add('bench');
    else if (RACK_NAMES.has(value)) features.add('rack');
    else if (PULL_UP_BAR_NAMES.has(value)) features.add('pull_up_bar');
    else if (!ALWAYS_AVAILABLE.has(value)) {
      // A name we do not know is still something the place has to have.
      const canonical = normalizeEquipment(value) ?? 'other';
      if (canonical !== 'body only') equipment.add(canonical);
    }
  }

  const name = exercise.name.slice(0, NAME_READ_LIMIT).toLowerCase();
  // A fixed machine brings its own seat and bar; a Smith machine does not
  // bring a bench.
  const fixedMachine = equipment.has('machine') && !name.includes('smith');
  if (!fixedMachine && (BENCH_NAME.test(name) || ANGLED_LIFT_NAME.test(name))) {
    features.add('bench');
  }
  if (
    RACK_PULL_NAME.test(name) ||
    (equipment.has('barbell') &&
      SQUAT_NAME.test(name) &&
      !RACKLESS_SQUAT_NAME.test(name))
  ) {
    features.add('rack');
  }
  if (!equipment.has('machine') && PULL_UP_BAR_NAME.test(name)) {
    features.add('pull_up_bar');
  }

  return { recorded, equipment, features };
}

export function gymExerciseFit(exercise: GymFitExercise, gym: GymGear): GymFit {
  const needed = requirementsOf(exercise);
  const owned = new Set(
    gym.equipment.map((item) => normalizeEquipment(item) ?? item)
  );
  const ownedFeatures = new Set(gym.features);

  const missingEquipment = [...needed.equipment].filter(
    (item) => !owned.has(item)
  );
  const missingFeatures = [...needed.features].filter(
    (item) => !ownedFeatures.has(item)
  );

  if (missingEquipment.length > 0 || missingFeatures.length > 0) {
    return { status: 'missing', missingEquipment, missingFeatures };
  }
  // No equipment recorded means unknown, not bodyweight.
  return {
    status: needed.recorded ? 'fits' : 'unknown',
    missingEquipment,
    missingFeatures,
  };
}

const FIT_ORDER: Record<GymFitStatus, number> = {
  fits: 0,
  unknown: 1,
  missing: 2,
};

/** The same items with what fits first. Order is otherwise unchanged. */
export function sortByGymFit<T>(
  items: readonly T[],
  gym: GymGear,
  exerciseOf: (item: T) => GymFitExercise
): T[] {
  return items
    .map((item, index) => ({
      item,
      index,
      order: FIT_ORDER[gymExerciseFit(exerciseOf(item), gym).status],
    }))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map((entry) => entry.item);
}

export const GYM_STARTING_SETS = [
  'bodyweight',
  'home_dumbbells',
  'garage_rack',
  'full_gym',
] as const;
export type GymStartingSet = (typeof GYM_STARTING_SETS)[number];

/** What a new gym starts with; the person then ticks what it really has. */
export function gymStartingSet(set: GymStartingSet): {
  equipment: GymEquipment[];
  features: GymFeature[];
} {
  switch (set) {
    case 'bodyweight':
      return { equipment: [], features: [] };
    case 'home_dumbbells':
      return { equipment: ['dumbbell'], features: [] };
    case 'garage_rack':
      return {
        equipment: ['barbell', 'dumbbell'],
        features: ['bench', 'rack', 'pull_up_bar'],
      };
    case 'full_gym':
      return { equipment: [...GYM_EQUIPMENT], features: [...GYM_FEATURES] };
  }
}
