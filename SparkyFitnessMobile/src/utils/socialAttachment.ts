import type { SocialAttachmentRequest } from '@workspace/shared';
import type { SocialShareSource } from '../types/social';

export type SocialShowKey =
  | 'show_nutrition'
  | 'show_photo'
  | 'show_items'
  | 'show_sets'
  | 'show_route'
  | 'show_calories'
  | 'show_heart_rate'
  | 'show_notes';

export type SocialShowChoices = Partial<Record<SocialShowKey, boolean>>;

/** The same defaults as the server: numbers that say more are off. */
export const defaultShowChoices = (
  kind: SocialShareSource['kind']
): SocialShowChoices => {
  if (kind === 'food') return { show_nutrition: true, show_photo: true };
  if (kind === 'meal') {
    return { show_nutrition: true, show_items: true, show_photo: true };
  }
  return {
    show_sets: true,
    show_route: false,
    show_calories: false,
    show_heart_rate: false,
    show_notes: false,
  };
};

export const toAttachmentRequest = (
  source: SocialShareSource,
  show: SocialShowChoices
): SocialAttachmentRequest => {
  switch (source.kind) {
    case 'food':
      return { kind: 'food', food_entry_id: source.id, ...show };
    case 'meal':
      return { kind: 'meal', food_entry_meal_id: source.id, ...show };
    case 'session':
      return { kind: 'workout', exercise_preset_entry_id: source.id, ...show };
    case 'exercise':
      return { kind: 'workout', exercise_entry_id: source.id, ...show };
  }
};
