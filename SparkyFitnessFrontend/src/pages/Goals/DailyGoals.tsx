import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NumericInput } from '@/components/NumericInput';
import MealPercentageManager from '@/components/MealPercentageManager';
import { Separator } from '@/components/ui/separator';

import { NUTRIENT_CONFIG } from '@/constants/goals';
import {
  NON_GOAL_NUTRIENT_KEYS,
  macroCalorieMismatch,
} from '@workspace/shared';
import { NutrientInput } from './NutrientInput';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useTranslation } from 'react-i18next';
import { useSaveGoalsMutation } from '@/hooks/Goals/useGoals';
import { useAuth } from '@/hooks/useAuth';
import { useCallback, useMemo, useState } from 'react';
import { ExpandedGoals } from '@/types/goals';
import { WaterAndExerciseFields } from './WaterAndExerciseFields';
import { GarminStepGoalSetting } from './GarminStepGoalSetting';
import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';
import {
  buildGoalsPayload,
  finalizeMacrosForSave,
  getMealPercentage,
  isMacroDistributionValid,
} from '@/utils/goals';
import { useNutrientAutoCalculate } from '@/hooks/Goals/useNutrientAutoCalculate';
import { NutrientAutoCalculate } from './NutrientAutoCalculate';
import { AutoCalculateToolbar } from './AutoCalculateToolbar';
import { MacroTargetsSection } from './MacroTargetsSection';
import { useMostRecentWeightQuery } from '@/hooks/Diary/useDailyProgress';
import { CalorieCyclingGoalHint } from '@/components/CalorieCyclingGoalHint';
import { useCalorieCyclingForDay } from '@/hooks/Goals/useCalorieCyclingActive';

interface DailyGoalsProps {
  goals: ExpandedGoals;
  setGoals: React.Dispatch<React.SetStateAction<ExpandedGoals>>;
  visibleNutrients: string[];
  today: string;
}

export const DailyGoals = ({
  goals,
  setGoals,
  visibleNutrients,
  today,
}: DailyGoalsProps) => {
  const {
    energyUnit,
    convertEnergy,
    getEnergyUnitString,
    goalMode,
    goalModeCalculationMethod,
    saveAllPreferences,
  } = usePreferences();
  const { t } = useTranslation();
  const { user } = useAuth();
  const { data: customNutrients } = useCustomNutrients();
  const { data: mealTypes = [] } = useMealTypes();
  const { data: weightData } = useMostRecentWeightQuery();
  const latestWeightKg = weightData?.weight ? Number(weightData.weight) : null;

  const autoCalcCandidateKeys = useMemo(
    () =>
      visibleNutrients.filter(
        (key) => !['calories', 'protein', 'carbs', 'fat'].includes(key)
      ),
    [visibleNutrients]
  );
  const {
    algorithms,
    autoCalculateUserData,
    goalTypePreferences,
    eligibleIds: eligibleAutoCalcIds,
    selected: selectedForAutoCalc,
    toggleSelected,
    selectAll: selectAllForAutoCalc,
    selectNone: selectNoneForAutoCalc,
    applySelected,
  } = useNutrientAutoCalculate({
    calories: goals.calories,
    totalFatGrams: goals.fat,
    customNutrients,
    candidateKeys: autoCalcCandidateKeys,
  });

  const [initialCalories] = useState(goals.calories);
  const calorieCycling = useCalorieCyclingForDay(
    today,
    goals.calories !== initialCalories
  );

  const visibleMeals = useMemo(
    () => mealTypes.filter((m) => m.is_visible),
    [mealTypes]
  );

  const memoizedGoalsPercentages = useMemo(() => {
    const percentages: Record<string, number> = {};
    visibleMeals.forEach((meal) => {
      percentages[meal.name.toLowerCase()] = getMealPercentage(
        meal.name,
        goals
      );
    });
    return percentages;
  }, [goals, visibleMeals]);

  const isMacroValid = useMemo(
    () => isMacroDistributionValid(goals, latestWeightKg),
    [goals, latestWeightKg]
  );

  const handleApplySelected = () => {
    applySelected((updates) => setGoals((prev) => ({ ...prev, ...updates })));
  };

  const { mutateAsync: saveGoalsService, isPending: saving } =
    useSaveGoalsMutation();

  const handleSaveGoals = async () => {
    if (!user) return;
    const finalGoals = finalizeMacrosForSave(goals, latestWeightKg);
    // Only a manual calorie edit overrides the adaptive/goal-mode setup;
    // changing macros alone must leave it intact.
    const caloriesEdited = finalGoals.calories !== initialCalories;
    if (
      caloriesEdited &&
      (goalModeCalculationMethod === 'adaptive' || goalMode !== 'maintain')
    ) {
      try {
        await saveAllPreferences({
          goalMode: 'maintain',
          goalModeCalculationMethod: 'manual',
        });
      } catch (err) {
        console.error('Failed to reset goal mode to maintain', err);
        return;
      }
    }
    await saveGoalsService({ date: today, goals: finalGoals, cascade: true });
  };

  const handleGoalsPercentagesChange = useCallback(
    (newPercentages: Record<string, number>) => {
      setGoals((prevGoals) => ({
        ...prevGoals,
        ...buildGoalsPayload(newPercentages, prevGoals),
      }));
    },
    [setGoals]
  );

  const isTotalPercentageValid = useMemo(() => {
    const total = visibleMeals.reduce(
      (sum, meal) => sum + getMealPercentage(meal.name, goals),
      0
    );
    return Math.round(total) === 100;
  }, [goals, visibleMeals]);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center">
            {t(
              'goals.goalsSettings.dailyNutritionGoals',
              'Daily Nutrition Goals'
            )}
            <div className="text-sm font-normal text-gray-600 ml-2">
              {t(
                'goals.goalsSettings.changesCascadeInfo',
                '(Updates your daily goals for the next 6 months or until your next scheduled goal change)'
              )}
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {/* Top section: Calories, Macros By toggle */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mb-6">
            <div className="space-y-1.5">
              <Label htmlFor="calories">
                {calorieCycling.typedIsBase
                  ? t(
                      'goals.calorieCycling.baseCalories',
                      'Base calories ({{energyUnitString}})',
                      { energyUnitString: getEnergyUnitString(energyUnit) }
                    )
                  : t(
                      'nutrition.calories',
                      `Calories (${getEnergyUnitString(energyUnit)})`
                    )}
              </Label>
              <NumericInput
                id="calories"
                step={1}
                value={Math.round(
                  convertEnergy(goals.calories, 'kcal', energyUnit)
                )}
                onValueChange={(val) =>
                  setGoals((prev) => ({
                    ...prev,
                    calories: convertEnergy(val ?? 0, energyUnit, 'kcal'),
                  }))
                }
              />
              <CalorieCyclingGoalHint
                calories={goals.calories}
                day={today}
                cycling={calorieCycling}
              />
              {(() => {
                const resolvedMacros = finalizeMacrosForSave(
                  goals,
                  latestWeightKg
                );
                const mismatch = macroCalorieMismatch({
                  calories: goals.calories,
                  protein: resolvedMacros.protein,
                  carbs: resolvedMacros.carbs,
                  fat: resolvedMacros.fat,
                });
                if (!mismatch) return null;
                return (
                  <p
                    role="status"
                    className="text-xs text-amber-600 dark:text-amber-400"
                  >
                    {t(
                      'goals.goalsSettings.macroCalorieMismatch',
                      'Calories do not match macros (~{{expected}} {{energyUnit}}).',
                      {
                        expected: Math.round(
                          convertEnergy(
                            mismatch.expectedKcal,
                            'kcal',
                            energyUnit
                          )
                        ),
                        energyUnit: getEnergyUnitString(energyUnit),
                      }
                    )}
                  </p>
                );
              })()}
            </div>
          </div>

          {/* Macro Inputs */}
          <MacroTargetsSection
            goals={goals}
            onUpdate={setGoals}
            latestWeightKg={latestWeightKg}
            idPrefix="daily-goals"
          />

          <Separator className="my-5" />

          <AutoCalculateToolbar
            eligibleCount={eligibleAutoCalcIds.length}
            selectedCount={selectedForAutoCalc.size}
            onSelectAll={selectAllForAutoCalc}
            onSelectNone={selectNoneForAutoCalc}
            onApplySelected={handleApplySelected}
            disabled={!autoCalculateUserData}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* Loop directly over the ordered array from settings, excluding calories and macros */}
            {visibleNutrients
              .filter(
                (key) => !['calories', 'protein', 'carbs', 'fat'].includes(key)
              )
              .map((key) => {
                // Validate standard or custom nutrient
                const isStandard =
                  NUTRIENT_CONFIG.some((n) => n.id === key) &&
                  !(NON_GOAL_NUTRIENT_KEYS as readonly string[]).includes(key);
                const isCustom = customNutrients?.some((cn) => cn.name === key);

                if (!isStandard && !isCustom) return null;

                // Render nutrient input
                const goalType = isCustom
                  ? (goalTypePreferences[key]?.goalType ?? 'minimum')
                  : undefined;
                const customAliases = isCustom
                  ? customNutrients?.find((cn) => cn.name === key)?.aliases
                  : undefined;
                return (
                  <div key={key}>
                    <NutrientInput
                      nutrientId={key}
                      state={goals}
                      setState={setGoals}
                      visibleNutrients={visibleNutrients}
                      customNutrients={customNutrients}
                    />
                    <NutrientAutoCalculate
                      nutrientId={key}
                      customNutrientAliases={customAliases}
                      userData={autoCalculateUserData}
                      goalType={goalType}
                      algorithms={algorithms}
                      selected={selectedForAutoCalc.has(key)}
                      onToggleSelected={(checked) =>
                        toggleSelected(key, checked)
                      }
                      onApply={(value) =>
                        setGoals((prev) => ({ ...prev, [key]: value }))
                      }
                    />
                  </div>
                );
              })}
          </div>

          <Separator className="my-5" />
          <WaterAndExerciseFields
            state={goals}
            setState={(val) => setGoals(val)}
          />
          <GarminStepGoalSetting />

          <Separator className="my-6" />

          <h3 className="text-lg font-semibold mb-4">
            {t(
              'goals.goalsSettings.mealCalorieDistribution',
              'Meal Calorie Distribution'
            )}
          </h3>
          <MealPercentageManager
            initialPercentages={memoizedGoalsPercentages}
            totalCalories={goals.calories}
            onPercentagesChange={handleGoalsPercentagesChange}
          />

          <div className="mt-6">
            <Button
              onClick={handleSaveGoals}
              className="w-full"
              disabled={saving || !isTotalPercentageValid || !isMacroValid}
            >
              {saving
                ? t('goals.goalsSettings.saving', 'Saving...')
                : t('goals.goalsSettings.saveGoals', 'Save Goals')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
};
