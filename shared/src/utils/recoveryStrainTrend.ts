import type { DailyScoresDayPoint } from '../schemas/api/DailyScores.api.zod.ts';

/** Use the Recovery window's calendar days, including days without a score. */
export function recoveryStrainTrend(
  recovery: readonly { day: string; score: number | null }[],
  strain: readonly {
    date: string;
    strain: Pick<DailyScoresDayPoint['strain'], 'score'>;
  }[]
) {
  const byDay = new Map(strain.map(({ date, strain }) => [date, strain.score]));
  return recovery.map(({ day, score }) => ({
    day,
    recovery: score,
    strain: byDay.get(day) ?? null,
  }));
}
