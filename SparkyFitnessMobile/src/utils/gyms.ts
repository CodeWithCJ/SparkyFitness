import type { TFunction } from 'i18next';
import type {
  GymEquipment,
  GymFeature,
  GymFit,
  GymResponse,
  GymStartingSet,
} from '@workspace/shared';
import { localizeExerciseTaxonomyValue } from '../localization/exerciseTaxonomy';

/**
 * The gym a new workout starts at: the last choice ('none' for no gym) while
 * that gym still exists, else the default one.
 */
export function startingGymId(
  choice: string | null,
  gyms: readonly GymResponse[]
): string | null {
  if (choice === 'none') return null;
  if (choice && gyms.some((gym) => gym.id === choice)) return choice;
  return (gyms.find((gym) => gym.is_default) ?? gyms[0])?.id ?? null;
}

export function gymFeatureLabel(t: TFunction, feature: GymFeature): string {
  switch (feature) {
    case 'bench':
      return t('gyms.features.bench', { defaultValue: 'Bench' });
    case 'rack':
      return t('gyms.features.rack', { defaultValue: 'Rack' });
    case 'pull_up_bar':
      return t('gyms.features.pullUpBar', { defaultValue: 'Pull-up bar' });
  }
}

export function gymEquipmentLabel(t: TFunction, item: GymEquipment): string {
  return localizeExerciseTaxonomyValue(t, 'equipment', item);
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
      return t('gyms.startingSets.bodyweight', {
        defaultValue: 'Bodyweight only',
      });
    case 'home_dumbbells':
      return t('gyms.startingSets.homeDumbbells', {
        defaultValue: 'Dumbbells at home',
      });
    case 'garage_rack':
      return t('gyms.startingSets.garageRack', {
        defaultValue: 'Garage with a rack',
      });
    case 'full_gym':
      return t('gyms.startingSets.fullGym', { defaultValue: 'Full gym' });
  }
}
