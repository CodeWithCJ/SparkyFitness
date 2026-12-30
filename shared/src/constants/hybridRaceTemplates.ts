/**
 * Race templates for hybrid racing: eight 1 km runs, each followed by a
 * station, always in this order. Weights include the sled, and are per hand
 * for the carry.
 *
 * These figures come from published guides, not from an organizer's rulebook.
 * Rules change between seasons, so every screen offering a template asks the
 * person to check their event's rules, and the preset made can be edited.
 */

/**
 * The description a race template's workout is made with. It marks a workout
 * as made for racing: only those open on the split clock by default.
 */
export const HYBRID_RACE_PRESET_DESCRIPTION = 'Hybrid race';

export function isHybridRacePreset(
  description: string | null | undefined
): boolean {
  return description === HYBRID_RACE_PRESET_DESCRIPTION;
}

export const HYBRID_RACE_DIVISIONS = [
  'women_open',
  'men_open',
  'women_pro',
  'men_pro',
] as const;
export type HybridRaceDivision = (typeof HYBRID_RACE_DIVISIONS)[number];

export const HYBRID_RACE_TEMPLATE_IDS = ['full', 'half', 'single'] as const;
export type HybridRaceTemplateId = (typeof HYBRID_RACE_TEMPLATE_IDS)[number];

export const HYBRID_RACE_STATION_IDS = [
  'ski_erg',
  'sled_push',
  'sled_pull',
  'burpee_broad_jump',
  'row',
  'farmers_carry',
  'sandbag_lunge',
  'wall_balls',
] as const;
export type HybridRaceStationId = (typeof HYBRID_RACE_STATION_IDS)[number];

export interface HybridRaceExercise {
  key: string;
  /** The name the exercise gets in the person's library. */
  name: string;
  category: 'cardio' | 'strength';
  modality: 'duration_distance' | 'weight_distance' | 'weight_reps';
}

export interface HybridRaceSet {
  /** kg */
  weight?: number;
  /** km */
  distance?: number;
  reps?: number;
}

export interface HybridRacePart {
  exercise: HybridRaceExercise;
  set: HybridRaceSet;
}

const RUN: HybridRaceExercise = {
  key: 'run',
  name: 'Run',
  category: 'cardio',
  modality: 'duration_distance',
};

type DivisionWeights = Record<HybridRaceDivision, number>;

interface Station extends Omit<HybridRaceExercise, 'key' | 'category'> {
  distanceKm?: number;
  reps?: number;
  weightKg?: DivisionWeights;
}

const STATIONS: Record<HybridRaceStationId, Station> = {
  ski_erg: {
    name: 'Ski Erg',
    modality: 'duration_distance',
    distanceKm: 1,
  },
  sled_push: {
    name: 'Sled Push',
    modality: 'weight_distance',
    distanceKm: 0.05,
    weightKg: { women_open: 102, men_open: 152, women_pro: 152, men_pro: 202 },
  },
  sled_pull: {
    name: 'Sled Pull',
    modality: 'weight_distance',
    distanceKm: 0.05,
    weightKg: { women_open: 78, men_open: 103, women_pro: 103, men_pro: 153 },
  },
  burpee_broad_jump: {
    name: 'Burpee Broad Jump',
    modality: 'duration_distance',
    distanceKm: 0.08,
  },
  row: { name: 'Row', modality: 'duration_distance', distanceKm: 1 },
  farmers_carry: {
    name: 'Farmers Carry',
    modality: 'weight_distance',
    distanceKm: 0.2,
    weightKg: { women_open: 16, men_open: 24, women_pro: 24, men_pro: 32 },
  },
  sandbag_lunge: {
    name: 'Sandbag Lunge',
    modality: 'weight_distance',
    distanceKm: 0.1,
    weightKg: { women_open: 10, men_open: 20, women_pro: 20, men_pro: 30 },
  },
  wall_balls: {
    name: 'Wall Balls',
    modality: 'weight_reps',
    reps: 100,
    weightKg: { women_open: 4, men_open: 6, women_pro: 6, men_pro: 9 },
  },
};

function stationPart(
  id: HybridRaceStationId,
  division: HybridRaceDivision
): HybridRacePart {
  const station = STATIONS[id];
  return {
    exercise: {
      key: id,
      name: station.name,
      category: 'strength',
      modality: station.modality,
    },
    set: {
      ...(station.weightKg ? { weight: station.weightKg[division] } : {}),
      ...(station.distanceKm ? { distance: station.distanceKm } : {}),
      ...(station.reps ? { reps: station.reps } : {}),
    },
  };
}

/** Rounds of the one-station template. */
const SINGLE_STATION_ROUNDS = 4;

/**
 * The parts of a template in race order. `station` picks the station of the
 * one-station template and is ignored by the others.
 */
export function hybridRaceParts(
  template: HybridRaceTemplateId,
  division: HybridRaceDivision,
  station: HybridRaceStationId = 'ski_erg'
): HybridRacePart[] {
  const stations: readonly HybridRaceStationId[] =
    template === 'full'
      ? HYBRID_RACE_STATION_IDS
      : template === 'half'
        ? HYBRID_RACE_STATION_IDS.slice(0, 4)
        : Array.from({ length: SINGLE_STATION_ROUNDS }, () => station);
  return stations.flatMap((id) => [
    { exercise: RUN, set: { distance: 1 } },
    stationPart(id, division),
  ]);
}
