import type { DailyScoresResponse } from '@workspace/shared';
import type { RecoveryMeasurements } from '@/hooks/Reports/useRecoveryV4';
import type { ScoreTone } from './dailyScoreCopy';

/**
 * The scores worth showing: one with nothing behind it is left out instead of
 * drawn as an empty ring. Recovery that is still learning its usual range is
 * kept, since it tells the person something is on the way.
 */
export function visibleScores(
  data: DailyScoresResponse | undefined
): ScoreTone[] {
  if (!data) return [];
  const tones: ScoreTone[] = [];
  if (data.recovery.score !== null || data.recovery.status === 'learning') {
    tones.push('recovery');
  }
  if (data.strain.score !== null) tones.push('strain');
  if (data.sleep.score !== null) tones.push('sleep');
  return tones;
}

export const hasVisibleScores = (data: DailyScoresResponse | undefined) =>
  visibleScores(data).length > 0;

export function hasRecoveryReadings(inputs: RecoveryMeasurements | undefined) {
  return (
    [inputs?.hrv, inputs?.rhr, inputs?.wrist, inputs?.resp, inputs?.spo2].some(
      (value) => value != null
    ) ||
    inputs?.dailyFallback?.resp != null ||
    inputs?.dailyFallback?.spo2 != null
  );
}
