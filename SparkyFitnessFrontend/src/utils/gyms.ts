import type { TFunction } from 'i18next';
import type {
  GymEquipment,
  GymFeature,
  GymFit,
  GymResponse,
  GymStartingSet,
} from '@workspace/shared';
import { localizeEquipment } from '@/utils/exerciseTaxonomy';

const storageKey = (ownerId: string) => `sparky:workout-gym:${ownerId}`;

/** What "At:" was last set to on this browser; 'none' is "no gym". */
export function rememberGymChoice(
  ownerId: string | null,
  gymId: string | null
): void {
  if (!ownerId) return;
  try {
    localStorage.setItem(storageKey(ownerId), gymId ?? 'none');
  } catch {
    // A full or blocked store only loses the memory of the choice.
  }
}

/**
 * The gym a new workout starts at: the last choice while that gym still
 * exists, else the default one.
 */
export function startingGymId(
  ownerId: string | null,
  gyms: readonly GymResponse[]
): string | null {
  let stored: string | null = null;
  try {
    stored = ownerId ? localStorage.getItem(storageKey(ownerId)) : null;
  } catch {
    // Blocked storage: fall back to the default gym.
  }
  if (stored === 'none') return null;
  if (stored && gyms.some((gym) => gym.id === stored)) return stored;
  return (gyms.find((gym) => gym.is_default) ?? gyms[0])?.id ?? null;
}

export function gymFeatureLabel(t: TFunction, feature: GymFeature): string {
  switch (feature) {
    case 'bench':
      return t('gyms.features.bench', 'Bench');
    case 'rack':
      return t('gyms.features.rack', 'Rack');
    case 'pull_up_bar':
      return t('gyms.features.pullUpBar', 'Pull-up bar');
  }
}

export function gymEquipmentLabel(t: TFunction, item: GymEquipment): string {
  return localizeEquipment(t, item);
}

/** "Barbell, Bench": what an exercise needs that the gym does not have. */
export function gymMissingList(t: TFunction, fit: GymFit): string {
  return [
    ...fit.missingEquipment.map((item) => gymEquipmentLabel(t, item)),
    ...fit.missingFeatures.map((item) => gymFeatureLabel(t, item)),
  ].join(', ');
}

export function gymStartingSetLabel(t: TFunction, set: GymStartingSet): string {
  switch (set) {
    case 'bodyweight':
      return t('gyms.startingSets.bodyweight', 'Bodyweight only');
    case 'home_dumbbells':
      return t('gyms.startingSets.homeDumbbells', 'Dumbbells at home');
    case 'garage_rack':
      return t('gyms.startingSets.garageRack', 'Garage with a rack');
    case 'full_gym':
      return t('gyms.startingSets.fullGym', 'Full gym');
  }
}
