import { DEFAULT_GOALS } from '@/constants/goals';
import { calculateAge, calculateAllAdvancedNutrients } from '@workspace/shared';
import { ExpandedGoals } from '@/types/goals';
import {
  FatBreakdownAlgorithm,
  MineralCalculationAlgorithm,
  VitaminCalculationAlgorithm,
  SugarCalculationAlgorithm,
  AddedSugarAlgorithm,
} from '@workspace/shared';
import { calculateBasePlan } from './nutritionCalculations';
import { EnergyUnit } from '@/contexts/PreferencesContext';
import { OnboardingData } from '@/types/onboarding';
import type { CalorieSafetyFloorMode } from '@workspace/shared';

export const createInitialPlan = (
  formData: OnboardingData,
  localEnergyUnit: 'kcal' | 'kJ',
  localSelectedDiet: string,
  customPercentages: { carbs: number; protein: number; fat: number },
  localFatBreakdownAlgorithm: FatBreakdownAlgorithm,
  localMineralAlgorithm: MineralCalculationAlgorithm,
  localVitaminAlgorithm: VitaminCalculationAlgorithm,
  localSugarAlgorithm: SugarCalculationAlgorithm,
  convertEnergy: (
    value: number,
    fromUnit: EnergyUnit,
    toUnit: EnergyUnit
  ) => number,
  safetyFloor: {
    calorieSafetyFloorMode: CalorieSafetyFloorMode;
    calorieSafetyFloorValue: number;
  }
): ExpandedGoals | null => {
  // 1. Basis Plan berechnen
  // formData is already in Metric (kg/cm) from UnitInput
  const plan = calculateBasePlan(
    formData,
    localSelectedDiet,
    customPercentages,
    safetyFloor
  );

  if (!plan) return null;

  // 2. Erweitere Daten berechnen
  const weightKg = Number(formData.currentWeight) || 0;

  const waterGoalMl = Math.round(weightKg * 35);
  // The same age as calculateBasePlan uses.
  const age = formData.birthDate ? calculateAge(formData.birthDate) : 30;

  if (!formData.sex || !formData.activityLevel) {
    return null;
  }

  const userData = {
    age,
    sex: formData.sex as 'male' | 'female',
    weightKg,
    calories: plan.finalDailyCalories,
    totalFatGrams: plan.macros.fat,
    activityLevel: formData.activityLevel || undefined,
  };

  const advancedNutrients = calculateAllAdvancedNutrients(userData, {
    fatBreakdown: localFatBreakdownAlgorithm,
    minerals: localMineralAlgorithm,
    vitamins: localVitaminAlgorithm,
    sugar: localSugarAlgorithm,
    // Onboarding doesn't collect an Added Sugars preference (no custom
    // nutrient exists yet at this point) — calculateAllAdvancedNutrients
    // never reads this field, it's only required for AlgorithmBundle's shape.
    addedSugar: AddedSugarAlgorithm.WHO_IDEAL,
  });

  return {
    ...DEFAULT_GOALS,
    calories: Math.round(
      convertEnergy(plan.finalDailyCalories, 'kcal', localEnergyUnit)
    ),
    protein: plan.macros.protein,
    carbs: plan.macros.carbs,
    fat: plan.macros.fat,
    dietary_fiber: plan.macros.fiber,
    water_goal_ml: waterGoalMl,
    ...advancedNutrients,
    protein_percentage: null,
    carbs_percentage: null,
    fat_percentage: null,
  };
};
