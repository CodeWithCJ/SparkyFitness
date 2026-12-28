import type { TFunction } from 'i18next';
import { sleepScoreSourceOf, sourceDisplayName } from '@workspace/shared';

/**
 * The caption over a night's sleep score, saying whose number it is: the
 * source's own ("Score · Oura") or Sparky's ("Score · Sparky"). The one rule
 * for which number is shown is `sleepScoreOf`.
 */
export function sleepScoreCaption(
  entry: {
    source?: string | null;
    sleep_score?: number | string | null;
    sparky_sleep_score?: number | string | null;
  },
  t: TFunction
): string {
  if (sleepScoreSourceOf(entry) === 'device' && entry.source) {
    return t('sleep.scoreFrom', {
      defaultValue: 'Score · {{source}}',
      source: sourceDisplayName(entry.source),
    });
  }
  return t('sleep.scoreSparky', { defaultValue: 'Score · Sparky' });
}
