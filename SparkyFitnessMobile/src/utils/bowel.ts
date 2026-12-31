import type { TFunction } from 'i18next';
import {
  localDateTimeToUtc,
  utcToLocalDateTimeInput,
  type BowelAmount,
  type BowelColour,
  type BowelMovementResponse,
  formatRaceTime,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../localization';
import { formatLocalizedTimeOfDay } from './medicationScheduleLocalization';

export function bristolLabel(type: number, t: TFunction): string {
  switch (type) {
    case 1:
      return t('bowel.bristol.1', { defaultValue: 'Hard lumps' });
    case 2:
      return t('bowel.bristol.2', { defaultValue: 'Lumpy' });
    case 3:
      return t('bowel.bristol.3', { defaultValue: 'Cracked' });
    case 4:
      return t('bowel.bristol.4', { defaultValue: 'Smooth and soft' });
    case 5:
      return t('bowel.bristol.5', { defaultValue: 'Soft blobs' });
    case 6:
      return t('bowel.bristol.6', { defaultValue: 'Mushy' });
    default:
      return t('bowel.bristol.7', { defaultValue: 'Watery' });
  }
}

/** What a type looks like. */
export function bristolDescription(type: number, t: TFunction): string {
  switch (type) {
    case 1:
      return t('bowel.bristolDescription.1', {
        defaultValue: 'Separate hard lumps',
      });
    case 2:
      return t('bowel.bristolDescription.2', {
        defaultValue: 'Lumpy and sausage-like',
      });
    case 3:
      return t('bowel.bristolDescription.3', {
        defaultValue: 'Sausage shape with cracks',
      });
    case 4:
      return t('bowel.bristolDescription.4', {
        defaultValue: 'Smooth soft sausage or snake',
      });
    case 5:
      return t('bowel.bristolDescription.5', {
        defaultValue: 'Soft blobs with clear-cut edges',
      });
    case 6:
      return t('bowel.bristolDescription.6', {
        defaultValue: 'Mushy with ragged edges',
      });
    default:
      return t('bowel.bristolDescription.7', {
        defaultValue: 'Liquid with no solid pieces',
      });
  }
}

/** What the standard chart says a type points to. */
export function bristolMeaning(type: number, t: TFunction): string {
  switch (type) {
    case 1:
      return t('bowel.bristolMeaning.1', {
        defaultValue: 'Severe constipation',
      });
    case 2:
      return t('bowel.bristolMeaning.2', { defaultValue: 'Mild constipation' });
    case 3:
      return t('bowel.bristolMeaning.3', { defaultValue: 'Normal' });
    case 4:
      return t('bowel.bristolMeaning.4', { defaultValue: 'Normal' });
    case 5:
      return t('bowel.bristolMeaning.5', { defaultValue: 'Lacking fiber' });
    case 6:
      return t('bowel.bristolMeaning.6', { defaultValue: 'Mild diarrhea' });
    default:
      return t('bowel.bristolMeaning.7', { defaultValue: 'Severe diarrhea' });
  }
}

/** "Type 4, Smooth and soft", or that no type was noted. */
export function bowelTypeTitle(type: number | null, t: TFunction): string {
  return type == null
    ? t('bowel.typeUnknown', { defaultValue: 'Type not noted' })
    : t('bowel.typeNumbered', {
        defaultValue: 'Type {{type}}: {{name}}',
        type: formatLocalizedNumber(type),
        name: bristolLabel(type, t),
      });
}

export function amountLabel(amount: BowelAmount, t: TFunction): string {
  return {
    small: t('bowel.amounts.small', { defaultValue: 'Small' }),
    medium: t('bowel.amounts.medium', { defaultValue: 'Medium' }),
    large: t('bowel.amounts.large', { defaultValue: 'Large' }),
  }[amount];
}

export function colourLabel(colour: BowelColour, t: TFunction): string {
  return {
    brown: t('bowel.colours.brown', { defaultValue: 'Brown' }),
    yellow: t('bowel.colours.yellow', { defaultValue: 'Yellow' }),
    green: t('bowel.colours.green', { defaultValue: 'Green' }),
    black: t('bowel.colours.black', { defaultValue: 'Black' }),
    red: t('bowel.colours.red', { defaultValue: 'Red' }),
    pale: t('bowel.colours.pale', { defaultValue: 'Pale' }),
  }[colour];
}

export function strainingLabel(level: number, t: TFunction): string {
  switch (level) {
    case 0:
      return t('bowel.straining.none', { defaultValue: 'No straining' });
    case 1:
      return t('bowel.straining.mild', { defaultValue: 'Mild straining' });
    default:
      return t('bowel.straining.severe', { defaultValue: 'Severe straining' });
  }
}

export function urgencyLabel(level: number, t: TFunction): string {
  switch (level) {
    case 0:
      return t('bowel.urgency.none', { defaultValue: 'No urgency' });
    case 1:
      return t('bowel.urgency.mild', { defaultValue: 'Mild urgency' });
    case 2:
      return t('bowel.urgency.moderate', { defaultValue: 'Moderate urgency' });
    default:
      return t('bowel.urgency.severe', { defaultValue: 'Severe urgency' });
  }
}

/** The instant of a day and a clock time in the person's zone, for the server. */
export const bowelDateTime = (
  date: string,
  time: string,
  timezone: string
): string => localDateTimeToUtc(`${date}T${time}`, timezone).toISOString();

type TimeFormat = Parameters<typeof formatLocalizedTimeOfDay>[2];

/** When a movement happened, as a clock time in the person's zone. */
export function bowelTime(
  occurredAt: string,
  timezone: string,
  timeFormat: TimeFormat
): string {
  return formatLocalizedTimeOfDay(
    utcToLocalDateTimeInput(occurredAt, timezone).slice(11, 16),
    undefined,
    timeFormat
  );
}

/** The details of a movement on one line, after its time. */
export function bowelDetails(
  entry: BowelMovementResponse,
  t: TFunction
): string[] {
  return [
    entry.amount ? amountLabel(entry.amount, t) : null,
    entry.colour ? colourLabel(entry.colour, t) : null,
    entry.urgency != null ? urgencyLabel(entry.urgency, t) : null,
    entry.pain != null
      ? t('bowel.entry.pain', {
          defaultValue: 'Pain {{pain}}/10',
          pain: formatLocalizedNumber(entry.pain),
        })
      : null,
    entry.duration_seconds != null
      ? t('bowel.entry.duration', {
          defaultValue: 'Took {{time}}',
          time: formatRaceTime(entry.duration_seconds),
        })
      : null,
    entry.straining ? strainingLabel(entry.straining, t) : null,
    entry.incomplete
      ? t('bowel.fields.incomplete', { defaultValue: 'Incomplete' })
      : null,
    entry.blood ? t('bowel.fields.blood', { defaultValue: 'Blood' }) : null,
    entry.mucus ? t('bowel.fields.mucus', { defaultValue: 'Mucus' }) : null,
  ].filter((part): part is string => Boolean(part));
}
