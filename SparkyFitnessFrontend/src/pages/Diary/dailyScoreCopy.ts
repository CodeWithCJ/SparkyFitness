import type { TFunction } from 'i18next';
import type {
  RecoveryScore,
  SleepDayScore,
  StrainScore,
} from '@workspace/shared';

/** The three scores, with the colours each is drawn in. Neutral hues: none reads as a warning. */
export type ScoreTone = 'recovery' | 'strain' | 'sleep';

export const SCORE_TONES: Record<
  ScoreTone,
  {
    ring: string;
    hero: string;
    accent: string;
    bar: string;
    chip: string;
  }
> = {
  recovery: {
    ring: '#2f8f5b',
    hero: 'bg-emerald-50 dark:bg-emerald-950/30',
    accent: 'text-emerald-800 dark:text-emerald-300',
    bar: 'bg-emerald-600',
    chip: 'border-emerald-300 text-emerald-800 dark:border-emerald-800 dark:text-emerald-300',
  },
  strain: {
    ring: '#cf6a3a',
    hero: 'bg-orange-50 dark:bg-orange-950/30',
    accent: 'text-orange-800 dark:text-orange-300',
    bar: 'bg-orange-600',
    chip: 'border-orange-300 text-orange-800 dark:border-orange-800 dark:text-orange-300',
  },
  sleep: {
    ring: '#6f63c7',
    hero: 'bg-indigo-50 dark:bg-indigo-950/30',
    accent: 'text-indigo-800 dark:text-indigo-300',
    bar: 'bg-indigo-500',
    chip: 'border-indigo-300 text-indigo-800 dark:border-indigo-800 dark:text-indigo-300',
  },
};

/** The words shown with a score: a chip, a headline and one line under it. */
export interface ScoreWords {
  chip: string;
  label: string;
  tagline: string;
}

export function recoveryWords(t: TFunction, r: RecoveryScore): ScoreWords {
  if (r.score === null) {
    return r.status === 'learning'
      ? {
          chip: t('dailyScores.chip.learning', 'Learning'),
          label: t('dailyScores.recoveryWords.learning', 'Learning your usual'),
          tagline: t(
            'dailyScores.recoveryWords.learningTagline',
            'A score appears after 14 nights of watch or ring data.'
          ),
        }
      : {
          chip: t('dailyScores.chip.noData', 'No data'),
          label: t('dailyScores.needsWatch', 'Needs a watch or ring'),
          tagline: t(
            'dailyScores.recoveryWords.noDataTagline',
            'Overnight HRV or resting heart rate is needed.'
          ),
        };
  }
  switch (r.readiness.level) {
    case 'high':
      return {
        chip: t('dailyScores.chip.ready', 'Ready'),
        label: t('dailyScores.recoveryWords.high', 'Ready to go'),
        tagline: t(
          'dailyScores.recoveryWords.highTagline',
          'A strong foundation for your day.'
        ),
      };
    case 'moderate':
      return {
        chip: t('dailyScores.chip.steady', 'Steady'),
        label: t('dailyScores.recoveryWords.moderate', 'Steady'),
        tagline: t(
          'dailyScores.recoveryWords.moderateTagline',
          'Fine for a normal day, not your hardest.'
        ),
      };
    default:
      return {
        chip: t('dailyScores.chip.easy', 'Take it easy'),
        label: t('dailyScores.recoveryWords.low', 'Take it easy'),
        tagline: t(
          'dailyScores.recoveryWords.lowTagline',
          'A lighter day looks like the better call.'
        ),
      };
  }
}

export function strainWords(t: TFunction, s: StrainScore): ScoreWords {
  switch (s.level) {
    case 'rest':
      return {
        chip: t('dailyScores.chip.rest', 'Rest'),
        label: t('dailyScores.strainWords.rest', 'Rest day'),
        tagline: t(
          'dailyScores.strainWords.restTagline',
          'Very little load so far today.'
        ),
      };
    case 'light':
      return {
        chip: t('dailyScores.chip.light', 'Light'),
        label: t('dailyScores.strainWords.light', 'Light effort'),
        tagline: t(
          'dailyScores.strainWords.lightTagline',
          'An easy day so far. Lots in reserve.'
        ),
      };
    case 'moderate':
      return {
        chip: t('dailyScores.chip.moderate', 'Moderate'),
        label: t('dailyScores.strainWords.moderate', 'Moderate effort'),
        tagline: t(
          'dailyScores.strainWords.moderateTagline',
          'A little effort. Plenty in reserve.'
        ),
      };
    case 'hard':
      return {
        chip: t('dailyScores.chip.hard', 'Hard'),
        label: t('dailyScores.strainWords.hard', 'Hard effort'),
        tagline: t(
          'dailyScores.strainWords.hardTagline',
          'A big day compared with your usual.'
        ),
      };
    case 'veryHard':
      return {
        chip: t('dailyScores.chip.veryHard', 'Very hard'),
        label: t('dailyScores.strainWords.veryHard', 'Very hard effort'),
        tagline: t(
          'dailyScores.strainWords.veryHardTagline',
          'Among your biggest days.'
        ),
      };
    default:
      return {
        chip: t('dailyScores.chip.noData', 'No data'),
        label: t('dailyScores.noData', 'No data'),
        tagline: t(
          'dailyScores.strainWords.noDataTagline',
          'No workouts or heart rate recorded yet.'
        ),
      };
  }
}

/** `sourceName` is the friendly name of the device or provider that reported the score. */
export function sleepWords(
  t: TFunction,
  s: SleepDayScore,
  sourceName: string | null
): ScoreWords {
  const chip =
    s.scoreSource === 'device' && sourceName
      ? sourceName
      : t('dailyScores.chip.sparky', 'Sparky');
  if (s.score === null) {
    return {
      chip: t('dailyScores.chip.noData', 'No data'),
      label: t('dailyScores.noData', 'No data'),
      tagline: t(
        'dailyScores.sleepWords.noDataTagline',
        'No sleep recorded for last night.'
      ),
    };
  }
  if (s.score >= 80) {
    return {
      chip,
      label: t('dailyScores.sleepWords.good', 'Well rested'),
      tagline: t(
        'dailyScores.sleepWords.goodTagline',
        'A good night, a brighter morning.'
      ),
    };
  }
  if (s.score >= 60) {
    return {
      chip,
      label: t('dailyScores.sleepWords.fair', 'Fair night'),
      tagline: t(
        'dailyScores.sleepWords.fairTagline',
        'A decent night, though not your best.'
      ),
    };
  }
  return {
    chip,
    label: t('dailyScores.sleepWords.short', 'Short on sleep'),
    tagline: t(
      'dailyScores.sleepWords.shortTagline',
      'A rough night. Go easy if you can.'
    ),
  };
}
