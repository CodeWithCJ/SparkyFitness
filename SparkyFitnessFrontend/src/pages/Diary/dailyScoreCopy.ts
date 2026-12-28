import type { TFunction } from 'i18next';
import { dailyScoreStage } from '@workspace/shared';
import type { RecoveryScore, StrainScore } from '@workspace/shared';

/** The three scores, with the colours each is drawn in. Neutral hues: none reads as a warning. */
export type ScoreTone = 'recovery' | 'strain' | 'sleep';

export const SCORE_TONES: Record<
  ScoreTone,
  {
    ring: string;
    highlight: string;
    hero: string;
    accent: string;
    bar: string;
    chip: string;
  }
> = {
  recovery: {
    ring: '#168060',
    highlight: '#229974',
    hero: 'border-emerald-200/70 bg-gradient-to-br from-emerald-100/75 to-card dark:border-emerald-900/70 dark:from-emerald-900/40',
    accent: 'text-emerald-800 dark:text-emerald-300',
    bar: 'bg-emerald-600',
    chip: 'border-emerald-300 text-emerald-800 dark:border-emerald-800 dark:text-emerald-300',
  },
  strain: {
    ring: '#b95025',
    highlight: '#cb6b28',
    hero: 'border-orange-200/70 bg-gradient-to-br from-orange-100/75 to-card dark:border-orange-900/70 dark:from-orange-900/40',
    accent: 'text-orange-800 dark:text-orange-300',
    bar: 'bg-orange-600',
    chip: 'border-orange-300 text-orange-800 dark:border-orange-800 dark:text-orange-300',
  },
  sleep: {
    ring: '#6552b7',
    highlight: '#8872d1',
    hero: 'border-indigo-200/70 bg-gradient-to-br from-indigo-100/75 to-card dark:border-indigo-900/70 dark:from-indigo-900/40',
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
        label: t('dailyScores.weeklyRecovery.level.high', 'High'),
        tagline: t(
          'dailyScores.recoveryWords.highTagline',
          'A strong foundation for your day.'
        ),
      };
    case 'moderate':
      return {
        chip: t('dailyScores.chip.steady', 'Steady'),
        label: t('dailyScores.weeklyRecovery.level.moderate', 'Moderate'),
        tagline: t(
          'dailyScores.recoveryWords.moderateTagline',
          'Fine for a normal day, not your hardest.'
        ),
      };
    default:
      return {
        chip: t('dailyScores.chip.easy', 'Take it easy'),
        label: t('dailyScores.weeklyRecovery.level.low', 'Low'),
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

export function sleepAssessment(t: TFunction, score: number | null): string {
  if (score === null) return t('dailyScores.noData', 'No data');
  switch (dailyScoreStage(score, 'sleep')) {
    case 1:
      return t('dailyScores.scoreStages.sleep.stage1', {
        defaultValue: 'Very poor',
      });
    case 2:
      return t('dailyScores.scoreStages.sleep.stage2', {
        defaultValue: 'Poor',
      });
    case 3:
      return t('dailyScores.scoreStages.sleep.stage3', {
        defaultValue: 'Fair',
      });
    case 4:
      return t('dailyScores.scoreStages.sleep.stage4', {
        defaultValue: 'Solid night',
      });
    default:
      return t('dailyScores.scoreStages.sleep.stage5', {
        defaultValue: 'Restorative',
      });
  }
}

export function morningRecoveryAssessment(t: TFunction, score: number): string {
  switch (dailyScoreStage(score, 'recovery')) {
    case 1:
      return t('dailyScores.scoreStages.recovery.stage1', {
        defaultValue: 'Rest up',
      });
    case 2:
      return t('dailyScores.scoreStages.recovery.stage2', {
        defaultValue: 'Take it easy',
      });
    case 3:
      return t('dailyScores.scoreStages.recovery.stage3', {
        defaultValue: 'Steady',
      });
    case 4:
      return t('dailyScores.scoreStages.recovery.stage4', {
        defaultValue: 'Well recovered',
      });
    default:
      return t('dailyScores.scoreStages.recovery.stage5', {
        defaultValue: 'Ready to go',
      });
  }
}
