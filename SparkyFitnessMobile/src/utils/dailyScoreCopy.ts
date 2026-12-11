import type { TFunction } from 'i18next';
import {
  sourceDisplayName,
  type RecoveryScore,
  type SleepDayScore,
  type StrainScore,
} from '@workspace/shared';

export type DailyScoreTone = 'recovery' | 'strain' | 'sleep';

// Neutral hues on purpose: none of the three reads as a warning colour.
export const DAILY_SCORE_COLOR_VARS: Record<DailyScoreTone, string> = {
  recovery: '--color-cat-green',
  strain: '--color-cat-blue',
  sleep: '--color-cat-violet',
};

export const recoverySubLabel = (
  t: TFunction,
  recovery: RecoveryScore
): string => {
  if (recovery.score === null) {
    return recovery.status === 'learning'
      ? t('dailyScores.learning', { defaultValue: 'Learning' })
      : t('dailyScores.needsWatch', {
          defaultValue: 'Needs a watch or ring',
        });
  }
  switch (recovery.readiness.level) {
    case 'high':
      return t('dailyScores.recoveryLevel.high', { defaultValue: 'Ready' });
    case 'moderate':
      return t('dailyScores.recoveryLevel.moderate', {
        defaultValue: 'Steady',
      });
    case 'low':
      return t('dailyScores.recoveryLevel.low', {
        defaultValue: 'Take it easy',
      });
    default:
      return t('dailyScores.noData', { defaultValue: 'No data' });
  }
};

export const recoveryHeroLabel = (
  t: TFunction,
  recovery: RecoveryScore
): string => {
  if (recovery.score === null) {
    return recovery.status === 'learning'
      ? t('dailyScores.recoveryWords.learning', {
          defaultValue: 'Learning your usual',
        })
      : t('dailyScores.needsWatch', {
          defaultValue: 'Needs a watch or ring',
        });
  }
  switch (recovery.readiness.level) {
    case 'high':
      return t('dailyScores.recoveryWords.high', {
        defaultValue: 'Ready to go',
      });
    case 'moderate':
      return t('dailyScores.recoveryWords.moderate', {
        defaultValue: 'Steady',
      });
    default:
      return t('dailyScores.recoveryWords.low', {
        defaultValue: 'Take it easy',
      });
  }
};

export const strainSubLabel = (t: TFunction, strain: StrainScore): string => {
  if (strain.score === null) {
    return t('dailyScores.noData', { defaultValue: 'No data' });
  }
  switch (strain.level) {
    case 'rest':
      return t('dailyScores.strainLevel.rest', { defaultValue: 'Rest' });
    case 'light':
      return t('dailyScores.strainLevel.light', { defaultValue: 'Light' });
    case 'moderate':
      return t('dailyScores.strainLevel.moderate', {
        defaultValue: 'Moderate',
      });
    case 'hard':
      return t('dailyScores.strainLevel.hard', { defaultValue: 'Hard' });
    case 'veryHard':
      return t('dailyScores.strainLevel.veryHard', {
        defaultValue: 'Very hard',
      });
    default:
      return t('dailyScores.noData', { defaultValue: 'No data' });
  }
};

export const sleepSubLabel = (t: TFunction, sleep: SleepDayScore): string => {
  if (sleep.score === null) {
    return t('dailyScores.noData', { defaultValue: 'No data' });
  }
  if (sleep.scoreSource === 'device') {
    return sleep.source
      ? sourceDisplayName(sleep.source)
      : t('dailyScores.device', { defaultValue: 'Your device' });
  }
  return t('dailyScores.sparkyScore', { defaultValue: 'Sparky score' });
};
