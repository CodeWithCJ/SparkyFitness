import {
  formatWorkoutAsText,
  type PresetSessionResponse,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import { getAppLocale } from '../localization';
import { formatDate } from './dateUtils';
import { formatDurationSeconds } from './workoutSession';

/** #3693: a workout as plain text, in the person's units. */
export function workoutShareText(
  t: TFunction,
  session: PresetSessionResponse,
  units: { weightUnit: 'kg' | 'lbs'; distanceUnit: 'km' | 'miles' }
): string {
  const { weightUnit, distanceUnit } = units;
  return formatWorkoutAsText(session, {
    subtitle: session.entry_date
      ? formatDate(session.entry_date, getAppLocale())
      : undefined,
    weightUnit,
    distanceUnit,
    locale: getAppLocale(),
    labels: {
      set: (number) =>
        t('workoutDetail.share.set', {
          defaultValue: 'Set {{number}}',
          number,
        }),
      warmup: t('workoutDetail.share.warmup', { defaultValue: 'Warm-up' }),
      reps: (count) =>
        t('workoutDetail.share.reps', {
          defaultValue: '{{count}} reps',
          count,
        }),
      weightUnit,
      distanceUnit: distanceUnit === 'miles' ? 'mi' : 'km',
    },
    formatDurationSeconds,
  });
}
