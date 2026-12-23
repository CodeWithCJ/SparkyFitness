import { useToday } from './useDeviceClock';
import { useNutritionWindow } from './useNutritionWindow';
import type { NutritionTrendPoint } from '../services/api/reportsApi';
import { trendRangeBounds, type TrendRange } from '../utils/trendRange';

export const emptyNutritionPoint = {
  calories: 0,
  protein: 0,
  carbs: 0,
  fat: 0,
  saturated_fat: 0,
  polyunsaturated_fat: 0,
  monounsaturated_fat: 0,
  trans_fat: 0,
  cholesterol: 0,
  sodium: 0,
  potassium: 0,
  dietary_fiber: 0,
  sugars: 0,
  vitamin_a: 0,
  vitamin_c: 0,
  calcium: 0,
  iron: 0,
  caffeine_mg: 0,
  water_ml: 0,
  alcohol_g: 0,
  added_sugars: 0,
};

interface UseNutritionTrendsOptions {
  range: TrendRange;
  enabled?: boolean;
}

export function useNutritionTrends({
  range,
  enabled = true,
}: UseNutritionTrendsOptions) {
  const today = useToday();
  const { startDate } = trendRangeBounds(range, today);

  const { rows, available, isLoading, isError, refetch } = useNutritionWindow(
    startDate,
    today,
    enabled
  );
  const empty: NutritionTrendPoint = { date: '', ...emptyNutritionPoint };
  for (const { point } of rows) {
    for (const key of Object.keys(point ?? {})) {
      if (!(key in empty)) empty[key] = 0;
    }
  }
  return {
    data: available
      ? rows.map((row) => row.point ?? { ...empty, date: row.date })
      : [],
    includedDays: rows.map((row) => row.reason === 'included'),
    today,
    isLoading,
    isError,
    refetch,
  };
}
