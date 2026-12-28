import habitRepository from '../models/habitRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import heartRateZoneService from './heartRateZoneService.js';
import { loadMetricDays } from './compareService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  addDays,
  COMPARE_METRICS,
  COMPARE_GROUP_FEATURES,
  compareWindow,
  daysInRange,
  findInsights,
  hiddenFeatureCustomCategories,
  INSIGHT_MAX_ROUTINES,
  INSIGHT_METRIC_THINGS,
  INSIGHT_OUTCOMES,
  isFeatureEnabled,
  isRoutineDueOn,
  todayInZone,
  FEATURE_PLATFORMS,
  type DaySeries,
  type FeatureKey,
  type FeaturePlatform,
  type FeatureSources,
  type InsightsInput,
  type InsightsResponse,
} from '@workspace/shared';

// "What affects me": computed on read from the person's own logs, nothing stored.
// Owner-only (the route enforces it).

/** As Compare loads it, so an opened finding gives the same answer: 14 days for the own normal and a margin. */
const HISTORY_DAYS = 22;

/**
 * Loads each metric once, one after another, and runs the shared analysis on the
 * same 90-day window Compare uses, never counting today.
 */
export async function getInsights(
  userId: string,
  platform?: FeaturePlatform
): Promise<InsightsResponse> {
  const tz = await loadUserTimezone(userId);
  const today = todayInZone(tz);
  const { startDate, endDate } = compareWindow('90d', 'day', today);
  const from = addDays(startDate, -HISTORY_DAYS);
  const through = addDays(today, -1);

  const sources: FeatureSources = {
    choices: await preferenceRepository.getFeatureChoices(userId, userId),
    cycleEnabled: null,
  };
  const platforms = platform ? [platform] : FEATURE_PLATFORMS;
  const isOn = (feature: FeatureKey | undefined) =>
    feature === undefined ||
    platforms.some((p) => isFeatureEnabled(feature, p, sources));

  const ctx = {
    tz,
    zoneFloors: (await heartRateZoneService.resolveZonesForUser(userId)).floors,
  };
  const load = (key: Parameters<typeof loadMetricDays>[1]) =>
    loadMetricDays(userId, key, from, through, ctx);

  const things: InsightsInput['things'][number][] = isOn('routines')
    ? await loadRoutineThings(userId, from, through, startDate, (name) =>
        platforms.every((p) =>
          hiddenFeatureCustomCategories(p, sources).has(name)
        )
      )
    : [];
  for (const key of INSIGHT_METRIC_THINGS) {
    if (!isOn(COMPARE_GROUP_FEATURES[COMPARE_METRICS[key].group])) continue;
    things.push({ thing: { kind: 'metric', key }, values: await load(key) });
  }

  const outcomes: InsightsInput['outcomes'] = {};
  for (const key of INSIGHT_OUTCOMES) outcomes[key] = await load(key);

  return {
    through,
    ...findInsights({ things, outcomes, start: startDate, end: endDate }),
  };
}

/**
 * The person's most logged routines as yes/no days. Only due days count: yes when
 * ticked, no when answered no or when any routine was logged that day, else
 * unknown. A day before a routine's first answer is never a "no".
 */
async function loadRoutineThings(
  userId: string,
  from: string,
  to: string,
  start: string,
  isHidden: (categoryName: string) => boolean
): Promise<InsightsInput['things'][number][]> {
  const { routines, answers } = await habitRepository.getRoutineAnswers(
    userId,
    from,
    to
  );
  const loggedDays = new Set<string>();
  const byRoutine = new Map<string, Map<string, boolean>>();
  for (const answer of answers) {
    loggedDays.add(answer.entry_date);
    let days = byRoutine.get(answer.category_id);
    if (!days) {
      days = new Map();
      byRoutine.set(answer.category_id, days);
    }
    // A day can hold several rows; any yes makes it a yes.
    days.set(
      answer.entry_date,
      days.get(answer.entry_date) === true || String(answer.value) === 'true'
    );
  }

  return routines
    .filter((routine) => !isHidden(routine.name))
    .map((routine) => ({
      routine,
      days: byRoutine.get(routine.id) ?? new Map<string, boolean>(),
    }))
    .filter(({ days }) => days.size > 0)
    .sort((x, y) => y.days.size - x.days.size)
    .slice(0, INSIGHT_MAX_ROUTINES)
    .map(({ routine, days }) => {
      const values: DaySeries = {};
      const first = routine.first_answer_date;
      for (const day of daysInRange(start, to)) {
        if (!isRoutineDueOn(routine, day)) continue;
        const done = days.get(day);
        if (done === true) values[day] = 1;
        else if (
          done === false ||
          (first !== null && day >= first && loggedDays.has(day))
        ) {
          values[day] = 0;
        }
      }
      return {
        thing: {
          kind: 'routine' as const,
          id: routine.id,
          name: routine.display_name || routine.name,
        },
        values,
      };
    });
}

export default { getInsights };
