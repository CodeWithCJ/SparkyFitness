import { apiCall } from '@/api/api';
import { DEFAULT_GOALS, PREDEFINED_GOAL_KEYS } from '@/constants/goals';
import type { ExpandedGoals, GoalPreset, WeeklyGoalPlan } from '@/types/goals';

function flattenCustomNutrients<
  T extends { custom_nutrients?: Record<string, number> },
>(data: T): (T & Record<string, number>) | T {
  if (!data) return data;
  const { custom_nutrients, ...rest } = data;
  return { ...rest, ...custom_nutrients } as T & Record<string, number>;
}

function unflattenCustomNutrients<T extends Record<string, unknown>>(
  data: T
): T & { custom_nutrients: Record<string, number> } {
  if (!data) return data as T & { custom_nutrients: Record<string, number> };
  const custom_nutrients: Record<string, number> = {};
  const unflattened: Record<string, unknown> = {};

  Object.keys(data).forEach((key) => {
    if (PREDEFINED_GOAL_KEYS.includes(key)) {
      unflattened[key] = data[key];
    } else if (typeof data[key] === 'number') {
      custom_nutrients[key] = data[key] as number;
    } else {
      unflattened[key] = data[key]; // Preserve other non-numeric keys
    }
  });

  return { ...unflattened, custom_nutrients } as T & {
    custom_nutrients: Record<string, number>;
  };
}

export async function createGoalPreset(
  presetData: GoalPreset
): Promise<GoalPreset> {
  return apiCall('/goal-presets', {
    method: 'POST',
    body: unflattenCustomNutrients(
      presetData as unknown as Record<string, unknown>
    ),
  }).then(flattenCustomNutrients);
}

export async function getGoalPresets(): Promise<GoalPreset[]> {
  const data = await apiCall('/goal-presets', {
    method: 'GET',
  });
  return (data || []).map(flattenCustomNutrients);
}

export async function updateGoalPreset(
  id: string,
  presetData: GoalPreset
): Promise<GoalPreset> {
  return apiCall(`/goal-presets/${id}`, {
    method: 'PUT',
    body: unflattenCustomNutrients(
      presetData as unknown as Record<string, unknown>
    ),
  }).then(flattenCustomNutrients);
}

export async function deleteGoalPreset(id: string): Promise<void> {
  return apiCall(`/goal-presets/${id}`, {
    method: 'DELETE',
  });
}

export async function createWeeklyGoalPlan(
  planData: WeeklyGoalPlan
): Promise<WeeklyGoalPlan> {
  return apiCall('/weekly-goal-plans', {
    method: 'POST',
    body: planData,
  });
}

export async function getWeeklyGoalPlans(): Promise<WeeklyGoalPlan[]> {
  return apiCall('/weekly-goal-plans', {
    method: 'GET',
  });
}

export async function updateWeeklyGoalPlan(
  id: string,
  planData: WeeklyGoalPlan
): Promise<WeeklyGoalPlan> {
  return apiCall(`/weekly-goal-plans/${id}`, {
    method: 'PUT',
    body: planData,
  });
}

export async function deleteWeeklyGoalPlan(id: string): Promise<void> {
  return apiCall(`/weekly-goal-plans/${id}`, {
    method: 'DELETE',
  });
}

export const loadGoals = async (
  selectedDate: string,
  endDate?: string,
  adjust?: boolean
): Promise<ExpandedGoals | Record<string, ExpandedGoals>> => {
  const params = new URLSearchParams({ date: selectedDate });
  if (endDate) params.append('end_date', endDate);
  if (adjust) params.append('adjust', 'true');
  const data = await apiCall(`/goals/for-date?${params.toString()}`, {
    method: 'GET',
  });

  if (endDate) {
    return Object.fromEntries(
      Object.entries(data || {}).map(([date, goals]) => [
        date,
        flattenCustomNutrients(goals as ExpandedGoals),
      ])
    );
  }
  return flattenCustomNutrients(data || DEFAULT_GOALS) as ExpandedGoals;
};

export const saveGoals = async (
  selectedDate: string,
  goals: ExpandedGoals,
  cascade: boolean
): Promise<void> => {
  const unflattened = unflattenCustomNutrients(goals);
  const { custom_nutrients } = unflattened;

  await apiCall('/goals/manage-timeline', {
    method: 'POST',
    body: {
      p_start_date: selectedDate,
      p_cascade: cascade,
      p_calories: goals.calories,
      p_protein: goals.protein,
      p_carbs: goals.carbs,
      p_fat: goals.fat,
      p_water_goal_ml: goals.water_goal_ml,
      p_saturated_fat: goals.saturated_fat,
      p_polyunsaturated_fat: goals.polyunsaturated_fat,
      p_monounsaturated_fat: goals.monounsaturated_fat,
      p_trans_fat: goals.trans_fat,
      p_cholesterol: goals.cholesterol,
      p_sodium: goals.sodium,
      p_potassium: goals.potassium,
      p_dietary_fiber: goals.dietary_fiber,
      p_sugars: goals.sugars,
      p_vitamin_a: goals.vitamin_a,
      p_vitamin_c: goals.vitamin_c,
      p_calcium: goals.calcium,
      p_iron: goals.iron,
      p_caffeine_mg: goals.caffeine_mg,
      p_alcohol_g: goals.alcohol_g,
      p_added_sugars: goals.added_sugars,
      p_target_exercise_calories_burned: goals.target_exercise_calories_burned,
      p_target_exercise_duration_minutes:
        goals.target_exercise_duration_minutes,
      p_target_steps: goals.target_steps,
      p_protein_percentage: goals.protein_percentage,
      p_carbs_percentage: goals.carbs_percentage,
      p_fat_percentage: goals.fat_percentage,
      p_protein_g_per_kg: goals.protein_g_per_kg ?? null,
      p_carbs_g_per_kg: goals.carbs_g_per_kg ?? null,
      p_fat_g_per_kg: goals.fat_g_per_kg ?? null,
      p_macro_reference_weight_kg: goals.macro_reference_weight_kg ?? null,
      p_breakfast_percentage: goals.breakfast_percentage,
      p_lunch_percentage: goals.lunch_percentage,
      p_dinner_percentage: goals.dinner_percentage,
      p_snacks_percentage: goals.snacks_percentage,
      custom_meal_percentages: goals.custom_meal_percentages,
      custom_nutrients,
    },
  });
};
