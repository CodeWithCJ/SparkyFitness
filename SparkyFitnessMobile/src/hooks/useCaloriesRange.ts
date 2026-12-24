import { useToday } from './useDeviceClock';
import { useNutritionWindow } from './useNutritionWindow';
import { addDays } from '../utils/dateUtils';
import { average } from '../utils/mathUtils';
import { RANGE_DAYS, type HealthTrendDateRange } from '../types/healthTrends';

export function useCaloriesRange({
  range,
  enabled = true,
}: {
  range: HealthTrendDateRange;
  enabled?: boolean;
}) {
  const today = useToday();
  const startDate = addDays(today, 1 - RANGE_DAYS[range]);
  const { rows, available, isLoading, isError, refetch } = useNutritionWindow(
    startDate,
    today,
    enabled
  );
  const caloriesData = available
    ? rows.map(({ date, point }) => ({
        day: date,
        calories: point?.calories ?? 0,
        protein: point?.protein ?? 0,
        carbs: point?.carbs ?? 0,
        fat: point?.fat ?? 0,
      }))
    : [];
  const includedDays = rows.map((row) => row.reason === 'included');
  return {
    caloriesData,
    includedDays,
    averageCalories: isLoading
      ? null
      : average(
          caloriesData
            .filter((_, index) => includedDays[index])
            .map((point) => point.calories)
        ),
    calorieGoals: isLoading ? [] : rows.map((row) => row.goal),
    isLoading,
    isError,
    refetch,
  };
}
