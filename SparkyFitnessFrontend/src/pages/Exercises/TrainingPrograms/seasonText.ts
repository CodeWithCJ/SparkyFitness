import type { TFunction } from 'i18next';
import type {
  RaceDistance,
  RaceLevel,
  StartSeasonBlockBody,
} from '@workspace/shared';
import { weekdayLabel } from '@/utils/runPrograms';

export function raceDistanceLabel(t: TFunction, distance: RaceDistance) {
  switch (distance) {
    case '5k':
      return t('trainingPrograms.season.distance.5k', '5K');
    case '10k':
      return t('trainingPrograms.season.distance.10k', '10K');
    case 'half':
      return t('trainingPrograms.season.distance.half', 'Half marathon');
    default:
      return t('trainingPrograms.season.distance.marathon', 'Marathon');
  }
}

export function raceLevelLabel(t: TFunction, level: RaceLevel) {
  switch (level) {
    case 'new':
      return t('trainingPrograms.season.level.new', 'New to running');
    case 'some':
      return t(
        'trainingPrograms.season.level.some',
        'A little: 30 minutes at a time'
      );
    case 'regular':
      return t(
        'trainingPrograms.season.level.regular',
        'Regularly: every week, up to 10K'
      );
    default:
      return t(
        'trainingPrograms.season.level.experienced',
        'A lot: longer distances too'
      );
  }
}

/** "Mon, Wed, Sun". */
export const dayList = (days: readonly number[], locale: string): string =>
  days.map((day) => weekdayLabel(day, locale)).join(', ');

/** What the race block's plan and workouts are called. */
export const racePlanTitles = (
  t: TFunction,
  distance: RaceDistance
): NonNullable<StartSeasonBlockBody['titles']> => {
  const label = raceDistanceLabel(t, distance);
  return {
    plan: t('trainingPrograms.season.titles.plan', '{{label}} race plan', {
      label,
    }).slice(0, 60),
    easy: t('trainingPrograms.season.titles.easy', 'Easy run'),
    long: t('trainingPrograms.season.titles.long', 'Long run'),
    tempo: t('trainingPrograms.season.titles.tempo', 'Tempo run'),
    intervals: t('trainingPrograms.season.titles.intervals', 'Intervals'),
    shakeout: t('trainingPrograms.season.titles.shakeout', 'Shake-out run'),
    race: t('trainingPrograms.season.titles.race', 'Race day: {{label}}', {
      label,
    }).slice(0, 40),
  };
};
