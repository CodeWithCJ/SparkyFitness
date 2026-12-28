import type { TFunction } from 'i18next';
import type { ReadinessLevel } from '@workspace/shared';

export function readinessGuidance(
  t: TFunction,
  level: ReadinessLevel,
  learning: boolean
): string {
  if (level === 'noData' && learning) {
    return t('exerciseStatistics.fitness.level.learningUsual', {
      defaultValue:
        'Learning your usual range. Keep wearing your watch or ring at night: a score appears after 14 nights, with at least 3 of the last 7.',
    });
  }
  switch (level) {
    case 'high':
      return t('exerciseStatistics.fitness.level.high', {
        defaultValue: 'Ready for a hard session.',
      });
    case 'moderate':
      return t('exerciseStatistics.fitness.level.moderate', {
        defaultValue: 'Fine for a normal session, but not your hardest.',
      });
    case 'low':
      return t('exerciseStatistics.fitness.level.low', {
        defaultValue: 'Not recovered. An easy day or rest is the better call.',
      });
    default:
      return t('exerciseStatistics.fitness.level.noVitals', {
        defaultValue:
          'Recovery needs overnight HRV or resting heart rate from a watch or ring. Sync one to see your score.',
      });
  }
}
