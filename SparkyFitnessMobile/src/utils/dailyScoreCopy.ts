import type { TFunction } from 'i18next';
import {
  dailyScoreStage,
  morningNeedsSevenNightFallback,
  type ReadinessLevel,
  type RecoveryScore,
  type StrainScore,
} from '@workspace/shared';

import type { MorningRecoveryDay } from '../services/api/reportsApi';

export function recoveryTitle(t: TFunction, weekly: boolean) {
  return weekly
    ? t('dailyScores.weeklyRecovery', { defaultValue: '7-night recovery' })
    : t('dailyScores.morningRecovery', { defaultValue: 'Morning recovery' });
}

export function morningRecoveryScore(day?: MorningRecoveryDay) {
  if (!day) return null;
  return day.morning.state === 'historical' ? day.score : day.morning.score;
}

/** An incomplete or failed morning request can fall back to an available weekly score. */
export function shouldShowWeeklyRecovery(
  weeklyScore: number | null,
  morningDay: MorningRecoveryDay | undefined,
  query: { isFuture: boolean; isUnsupported: boolean; isError: boolean }
): boolean {
  const morningScore = morningRecoveryScore(morningDay);
  return (
    query.isFuture ||
    query.isUnsupported ||
    (weeklyScore !== null &&
      ((query.isError && morningScore === null) ||
        morningNeedsSevenNightFallback(morningDay, morningScore)))
  );
}

export function morningFallbackReason(t: TFunction, day?: MorningRecoveryDay) {
  if (!day || !morningNeedsSevenNightFallback(day, morningRecoveryScore(day))) {
    return undefined;
  }
  if (day.status === 'learning') {
    return t('dailyScores.morningFallbackLearning', {
      defaultValue: 'Morning recovery is still building your baseline.',
    });
  }
  if (
    !day.source ||
    !day.missing?.some((key) => key === 'hrv' || key === 'rhr')
  ) {
    return undefined;
  }
  return t('dailyScores.morningFallbackMissing', {
    defaultValue: 'Morning recovery needs HRV and resting heart rate.',
  });
}

export function morningRecoverySubLabel(
  t: TFunction,
  day: MorningRecoveryDay | undefined,
  status?: { isLoading: boolean; isError: boolean }
) {
  if (!day && status?.isError) {
    return t('dailyScores.morningLoadFailed', {
      defaultValue: 'Morning recovery unavailable',
    });
  }
  if (!day && status?.isLoading) {
    return t('common.loading', { defaultValue: 'Loading...' });
  }
  const score = morningRecoveryScore(day);
  if (score !== null) return morningRecoveryAssessment(t, score);
  if (day?.status === 'learning') {
    return t('dailyScores.learning', { defaultValue: 'Learning' });
  }
  if (day?.morning.state === 'historical') {
    return t('dailyScores.noData', { defaultValue: 'No data' });
  }
  return t('dailyScores.morningAwaiting', { defaultValue: 'Awaiting data' });
}

export function morningRecoveryHistoryLabel(
  t: TFunction,
  day: MorningRecoveryDay
) {
  if (day.morning.state === 'fixed') {
    return t('dailyScores.morningFixed', { defaultValue: 'Fixed' });
  }
  if (day.morning.state === 'historical') {
    return t('dailyScores.morningRecalculated', {
      defaultValue: 'Recalculated',
    });
  }
  return t('dailyScores.morningProvisional', { defaultValue: 'Provisional' });
}

export type DailyScoreTone = 'recovery' | 'strain' | 'sleep';

// Neutral hues on purpose: none of the three reads as a warning colour.
export const DAILY_SCORE_COLOR_VARS: Record<DailyScoreTone, string> = {
  recovery: '--color-cat-green',
  strain: '--color-daily-score-strain',
  sleep: '--color-cat-violet',
};

export const DAILY_SCORE_HIGHLIGHT_VARS: Record<DailyScoreTone, string> = {
  recovery: '--color-daily-score-recovery-highlight',
  strain: '--color-daily-score-strain-highlight',
  sleep: '--color-daily-score-sleep-highlight',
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
  return (
    weeklyRecoveryLevel(t, recovery.readiness.level) ??
    t('dailyScores.noData', { defaultValue: 'No data' })
  );
};

export function weeklyRecoveryLevel(
  t: TFunction,
  level: ReadinessLevel
): string | undefined {
  switch (level) {
    case 'high':
      return t('exerciseStatistics.fitness.trendLevel.high', {
        defaultValue: 'High 7-night score',
      });
    case 'moderate':
      return t('exerciseStatistics.fitness.trendLevel.moderate', {
        defaultValue: 'Moderate 7-night score',
      });
    case 'low':
      return t('exerciseStatistics.fitness.trendLevel.low', {
        defaultValue: 'Low 7-night score',
      });
    case 'noData':
      return undefined;
  }
}

export function weeklyRecoveryWarning(
  t: TFunction,
  warning: NonNullable<RecoveryScore['readiness']['warnings']>[number]
) {
  return warning === 'respiration'
    ? t('dailyScores.weeklyBreathingContext', {
        defaultValue:
          'Your breathing rate last night was well above your usual. This limits the 7-night score; it is not a diagnosis.',
      })
    : t('dailyScores.weeklyTemperatureContext', {
        defaultValue:
          'Your skin temperature has been well above your usual two nights running. This limits the 7-night score; it is not a diagnosis.',
      });
}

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

export function sleepAssessment(t: TFunction, score: number | null): string {
  if (score === null)
    return t('dailyScores.noData', { defaultValue: 'No data' });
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
