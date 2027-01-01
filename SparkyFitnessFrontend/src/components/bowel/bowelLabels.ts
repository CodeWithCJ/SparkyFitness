import type { TFunction } from 'i18next';
import type {
  BowelAmount,
  BowelColour,
  BowelConsistency,
} from '@workspace/shared';

export function bristolLabel(t: TFunction, type: number): string {
  switch (type) {
    case 1:
      return t('bowel.bristol.1', 'Hard lumps');
    case 2:
      return t('bowel.bristol.2', 'Lumpy');
    case 3:
      return t('bowel.bristol.3', 'Cracked');
    case 4:
      return t('bowel.bristol.4', 'Smooth and soft');
    case 5:
      return t('bowel.bristol.5', 'Soft blobs');
    case 6:
      return t('bowel.bristol.6', 'Mushy');
    default:
      return t('bowel.bristol.7', 'Watery');
  }
}

export function amountLabel(t: TFunction, amount: BowelAmount): string {
  return {
    small: t('bowel.amounts.small', 'Small'),
    medium: t('bowel.amounts.medium', 'Medium'),
    large: t('bowel.amounts.large', 'Large'),
  }[amount];
}

export function colourLabel(t: TFunction, colour: BowelColour): string {
  return {
    brown: t('bowel.colours.brown', 'Brown'),
    yellow: t('bowel.colours.yellow', 'Yellow'),
    green: t('bowel.colours.green', 'Green'),
    black: t('bowel.colours.black', 'Black'),
    red: t('bowel.colours.red', 'Red'),
    pale: t('bowel.colours.pale', 'Pale'),
  }[colour];
}

/** What a type looks like. */
export function bristolDescription(t: TFunction, type: number): string {
  switch (type) {
    case 1:
      return t('bowel.bristolDescription.1', 'Separate hard lumps');
    case 2:
      return t('bowel.bristolDescription.2', 'Lumpy and sausage-like');
    case 3:
      return t('bowel.bristolDescription.3', 'Sausage shape with cracks');
    case 4:
      return t('bowel.bristolDescription.4', 'Smooth soft sausage or snake');
    case 5:
      return t('bowel.bristolDescription.5', 'Soft blobs with clear-cut edges');
    case 6:
      return t('bowel.bristolDescription.6', 'Mushy with ragged edges');
    default:
      return t('bowel.bristolDescription.7', 'Liquid with no solid pieces');
  }
}

/** What the standard chart says a type points to. */
export function bristolMeaning(t: TFunction, type: number): string {
  switch (type) {
    case 1:
      return t('bowel.bristolMeaning.1', 'Severe constipation');
    case 2:
      return t('bowel.bristolMeaning.2', 'Mild constipation');
    case 3:
      return t('bowel.bristolMeaning.3', 'Normal');
    case 4:
      return t('bowel.bristolMeaning.4', 'Normal');
    case 5:
      return t('bowel.bristolMeaning.5', 'Lacking fiber');
    case 6:
      return t('bowel.bristolMeaning.6', 'Mild diarrhea');
    default:
      return t('bowel.bristolMeaning.7', 'Severe diarrhea');
  }
}

export function strainingLabel(t: TFunction, level: number): string {
  switch (level) {
    case 0:
      return t('bowel.straining.none', 'No straining');
    case 1:
      return t('bowel.straining.mild', 'Mild straining');
    default:
      return t('bowel.straining.severe', 'Severe straining');
  }
}

export function urgencyLabel(t: TFunction, level: number): string {
  switch (level) {
    case 0:
      return t('bowel.urgency.none', 'No urgency');
    case 1:
      return t('bowel.urgency.mild', 'Mild urgency');
    case 2:
      return t('bowel.urgency.moderate', 'Moderate urgency');
    default:
      return t('bowel.urgency.severe', 'Severe urgency');
  }
}

export function consistencyLabel(
  t: TFunction,
  group: BowelConsistency
): string {
  return {
    hard: t('bowel.consistency.hard', 'Hard (1-2)'),
    typical: t('bowel.consistency.typical', 'Typical (3-4)'),
    loose: t('bowel.consistency.loose', 'Loose (5-7)'),
  }[group];
}
