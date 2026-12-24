import { addDays } from '../utils/dateUtils';
import { useToday } from './useDeviceClock';
import {
  buildNutritionInsights,
  toCaloriesSeries,
} from '../utils/nutritionReport';
import type { ReportWindow } from '../utils/trendRange';
import { useNutritionWindow } from './useNutritionWindow';
import { emptyNutritionPoint } from './useNutritionTrends';

export function useNutritionReport({ window }: { window: ReportWindow }) {
  const today = useToday();
  const { startDate, endDate, days } = window;
  const current = useNutritionWindow(startDate, endDate);
  const previous = useNutritionWindow(
    addDays(startDate, -days),
    addDays(startDate, -1),
    true,
    true
  );
  const { isLoading, isError } = current;
  if (!current.available || isLoading)
    return { report: null, isLoading, isError };
  const rows = current.rows;
  const eligible = rows.filter((row) => row.reason === 'included');
  const points = eligible.map(
    (row) => row.point ?? { ...emptyNutritionPoint, date: row.date }
  );
  const comparisonUnavailable =
    !previous.isLoading && current.canEdit !== previous.canEdit;
  const previousPoints =
    previous.isLoading || comparisonUnavailable
      ? []
      : previous.rows
          .filter((row) => row.reason === 'included')
          .map(
            (row) => row.point ?? { ...emptyNutritionPoint, date: row.date }
          );
  const dayGoalSets = eligible.map((row) => row.dailyGoals);
  const seriesPoints = rows.map(
    (row) => row.point ?? { ...emptyNutritionPoint, date: row.date }
  );
  return {
    isLoading,
    isError,
    report: {
      rows,
      canEdit: current.canEdit,
      serverConfigId: current.serverConfigId,
      comparisonUnavailable,
      series: toCaloriesSeries(seriesPoints),
      points,
      previousPoints,
      dayGoalSets,
      goals: rows.map((row) => row.goal),
      insights: buildNutritionInsights(
        points,
        previousPoints,
        eligible.map((row) => row.goal),
        {
          protein: dayGoalSets.map((goal) => goal?.protein ?? null),
          carbs: dayGoalSets.map((goal) => goal?.carbs ?? null),
          fat: dayGoalSets.map((goal) => goal?.fat ?? null),
        },
        today,
        seriesPoints
      ),
    },
  };
}
