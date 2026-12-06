import compareRepository from '../models/compareRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import * as repo from '../models/customReportMetricsRepository.js';
import { loadFoodNutrientDays, loadMetricDays } from './compareService.js';
import heartRateZoneService from './heartRateZoneService.js';
import { getAdaptiveTdeeRange } from './adaptiveTdeeRangeService.js';
import {
  addDays,
  COMPARE_METRICS,
  FALLBACK_MAX_HR,
  isMeasuredExpenditure,
  percentMaxFloors,
  type CompareMetricKey,
  type CustomReportDataQuery,
  type CustomReportDataResponse,
  type CustomReportMetricKey,
  type CustomReportExtraMetricKey,
  type DaySeries,
  type FoodVariantNutrientField,
} from '@workspace/shared';

/** A rolling metric reads the 7 days ending on the day, so it needs 6 days before the range to be whole on its first day. */
const ROLLING_LEAD_IN_DAYS = 6;

/** The nutrient column behind each food metric Compare does not have. */
const NUTRIENT_COLUMNS: Partial<
  Record<CustomReportExtraMetricKey, FoodVariantNutrientField>
> = {
  fiber: 'dietary_fiber',
  sugars: 'sugars',
  sodium: 'sodium',
  saturatedFat: 'saturated_fat',
  cholesterol: 'cholesterol',
  potassium: 'potassium',
  calcium: 'calcium',
  iron: 'iron',
};

function isCompareMetric(key: CustomReportMetricKey): key is CompareMetricKey {
  return key in COMPARE_METRICS;
}

/** The person's own scale weights by day, in kg. */
async function loadWeightDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const rows = await compareRepository.getCheckInDays(userId, from, to);
  const out: DaySeries = {};
  for (const row of rows) {
    if (row.weight !== null && Number.isFinite(row.weight)) {
      out[row.day] = row.weight;
    }
  }
  return out;
}

/**
 * The adaptive TDEE estimate by day. Only days that learned something from the
 * person's own weight and food are included: a formula baseline is not a measurement,
 * and a report that mixed it in (or a formula built on it) would read as one.
 */
async function loadExpenditureDays(
  userId: string,
  from: string,
  to: string
): Promise<DaySeries> {
  const { days } = await getAdaptiveTdeeRange(userId, {
    startDate: from,
    endDate: to,
    granularity: 'auto',
  });
  const out: DaySeries = {};
  for (const row of days) {
    if (isMeasuredExpenditure(row)) out[row.date] = row.tdee;
  }
  return out;
}

/**
 * The stored daily values behind a custom report's metrics. Mood is on 10-100, energy is
 * in kcal, weights are in kg; the app converts for display. Owner-only (the route
 * enforces it), and every read goes through the same user-scoped loaders Compare uses.
 */
export async function getCustomReportData(
  userId: string,
  query: CustomReportDataQuery
): Promise<CustomReportDataResponse> {
  const { startDate, endDate, metrics } = query;
  const compareKeys = metrics.filter(isCompareMetric);
  const ctx = compareKeys.length
    ? {
        tz: await loadUserTimezone(userId),
        zoneFloors: compareKeys.includes('trainingLoad')
          ? (await heartRateZoneService.resolveZonesForUser(userId)).floors
          : percentMaxFloors(FALLBACK_MAX_HR),
      }
    : null;

  const entries = await Promise.all(
    metrics.map(async (key): Promise<[CustomReportMetricKey, DaySeries]> => {
      if (key === 'weight') {
        return [key, await loadWeightDays(userId, startDate, endDate)];
      }
      if (key === 'expenditure') {
        return [key, await loadExpenditureDays(userId, startDate, endDate)];
      }
      const nutrient = NUTRIENT_COLUMNS[key as CustomReportExtraMetricKey];
      if (nutrient) {
        // Foods often carry no value for a micronutrient, and a total of 0 on a day with
        // food logged cannot tell "none" from "not recorded". Charting it as 0 would draw
        // a dip that is not real, so such a day is left out instead.
        const days = await loadFoodNutrientDays(
          userId,
          nutrient,
          startDate,
          endDate
        );
        return [
          key,
          Object.fromEntries(Object.entries(days).filter(([, v]) => v > 0)),
        ];
      }
      if (key === 'water') {
        return [key, await repo.getWaterDays(userId, startDate, endDate)];
      }
      if (key === 'bodyFat' || key === 'waist') {
        return [
          key,
          await repo.getBodyMeasurementDays(
            userId,
            key === 'bodyFat' ? 'body_fat_percentage' : 'waist',
            startDate,
            endDate
          ),
        ];
      }
      if (key === 'systolic' || key === 'diastolic') {
        return [
          key,
          await repo.getBloodPressureDays(userId, key, startDate, endDate),
        ];
      }
      if (!ctx) return [key, {}];
      const from = COMPARE_METRICS[key as CompareMetricKey].rolling
        ? addDays(startDate, -ROLLING_LEAD_IN_DAYS)
        : startDate;
      const values = await loadMetricDays(
        userId,
        key as CompareMetricKey,
        from,
        endDate,
        ctx
      );
      // Hand back only the days asked for; the lead-in was for the first days' windows.
      const inRange: DaySeries = {};
      for (const [day, value] of Object.entries(values)) {
        if (day >= startDate) inRange[day] = value;
      }
      return [key, inRange];
    })
  );
  return { metrics: Object.fromEntries(entries) };
}
