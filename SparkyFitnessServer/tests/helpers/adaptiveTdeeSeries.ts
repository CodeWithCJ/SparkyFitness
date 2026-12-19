import { addDays } from '@workspace/shared';
import { mulberry32 } from './seededRandom.js';

/**
 * A reproducible multi-year history for the adaptive TDEE tests and benchmark: a slow
 * weight loss with scale noise, a weigh-in most days (about one in five skipped), and
 * logged food with day-to-day variation. Same seed, same series.
 */
export function buildAdaptiveSeries(options: {
  endDay: string;
  days: number;
  seed?: number;
  startWeightKg?: number;
  /** kg lost per day, on average. */
  lossPerDayKg?: number;
}) {
  const { endDay, days } = options;
  const rand = mulberry32(options.seed ?? 7);
  const startWeight = options.startWeightKg ?? 92;
  const loss = options.lossPerDayKg ?? 0.03;
  const checkInMeasurements: {
    entry_date: string;
    weight: number | null;
    height: number;
    body_fat_percentage: number | null;
  }[] = [];
  const nutritionData: { date: string; calories: number }[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(endDay, -(days - 1 - i));
    if (rand() > 0.2) {
      checkInMeasurements.push({
        entry_date: day,
        weight: Number(
          (startWeight - loss * i + (rand() - 0.5) * 1.2).toFixed(1)
        ),
        height: 180,
        body_fat_percentage: null,
      });
    }
    nutritionData.push({
      date: day,
      calories: Math.round(2300 + (rand() - 0.5) * 700),
    });
  }
  return { checkInMeasurements, nutritionData };
}
