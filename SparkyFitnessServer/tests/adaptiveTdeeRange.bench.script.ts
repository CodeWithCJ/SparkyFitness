// Utility script, not a test suite: how long does a cold adaptive TDEE range take?
//   pnpm exec tsx tests/adaptiveTdeeRange.bench.script.ts [days ...]
// Runs the pure per-day computation the way `calculateAdaptiveTdeeRange` does (one fetch,
// then every day), so it needs no database. Numbers are wall-clock on this machine.
import { addDays } from '@workspace/shared';
import { computeAdaptiveTdeeFromData } from '../services/AdaptiveTdeeService.js';
import { buildAdaptiveSeries } from './helpers/adaptiveTdeeSeries.js';

const END_DAY = '2026-11-30';
const sizes = process.argv.slice(2).map(Number).filter(Number.isFinite);
const requested = sizes.length > 0 ? sizes : [30, 90, 366, 1830];

for (const days of requested) {
  // The route fetches 90 days before the first requested day.
  const series = buildAdaptiveSeries({ endDay: END_DAY, days: days + 90 });
  const data = {
    profile: { date_of_birth: '1988-04-12', gender: 'male' },
    preferences: {
      bmr_algorithm: 'Mifflin-St Jeor',
      activity_level: 'moderate',
    },
    latestMeasurement: { weight: 80, height: 180 },
    checkInMeasurements: series.checkInMeasurements,
    nutritionData: series.nutritionData,
  };
  const t0 = performance.now();
  let last = 0;
  for (let i = 0; i < days; i++) {
    last = computeAdaptiveTdeeFromData(
      data,
      addDays(END_DAY, -(days - 1 - i))
    ).tdee;
  }
  const ms = performance.now() - t0;
  console.log(
    `${String(days).padStart(5)} days: ${ms.toFixed(0).padStart(6)} ms  (${(ms / days).toFixed(2)} ms/day)  last tdee=${last}`
  );
}
