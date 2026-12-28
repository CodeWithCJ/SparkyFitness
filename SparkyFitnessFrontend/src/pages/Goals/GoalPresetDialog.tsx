import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NumericInput } from '@/components/NumericInput';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import MealPercentageManager from '@/components/MealPercentageManager';
import { Separator } from '@/components/ui/separator';

import { DEFAULT_GOALS, NUTRIENT_CONFIG } from '@/constants/goals';
import { WaterAndExerciseFields } from './WaterAndExerciseFields';
import { NutrientInput } from './NutrientInput';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import {
  useCreatePresetMutation,
  useUpdatePresetMutation,
} from '@/hooks/Goals/useGoals';
import { useMemo, useState } from 'react';
import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import { GoalPreset } from '@/types/goals';
import {
  getMealPercentage,
  buildGoalsPayload,
  finalizeMacrosForSave,
  isMacroDistributionValid,
} from '@/utils/goals';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';
import { useNutrientAutoCalculate } from '@/hooks/Goals/useNutrientAutoCalculate';
import { NutrientAutoCalculate } from './NutrientAutoCalculate';
import { AutoCalculateToolbar } from './AutoCalculateToolbar';
import { MacroTargetsSection } from './MacroTargetsSection';
import { useMostRecentWeightQuery } from '@/hooks/Diary/useDailyProgress';

interface GoalPresetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preset: GoalPreset | null;
  visibleNutrients: string[];
}

export const GoalPresetDialog = ({
  open,
  onOpenChange,
  preset,
  visibleNutrients,
}: GoalPresetDialogProps) => {
  const { energyUnit, convertEnergy, getEnergyUnitString } = usePreferences();
  const { t } = useTranslation();
  const { user } = useAuth();
  const { data: customNutrients } = useCustomNutrients();
  const { data: mealTypes = [] } = useMealTypes();

  const { data: weightData } = useMostRecentWeightQuery();
  const latestWeightKg = weightData?.weight ? Number(weightData.weight) : null;
  const [formData, setFormData] = useState<GoalPreset | null>(() => {
    if (!preset) {
      return { ...DEFAULT_GOALS, preset_name: '', id: undefined } as GoalPreset;
    }
    return { ...preset };
  });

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
    calories: formData?.calories ?? 0,
    totalFatGrams: formData?.fat ?? 0,
    customNutrients,
  });

  const handleApplySelected = () => {
    applySelected((updates) =>
      setFormData((prev) => (prev ? { ...prev, ...updates } : prev))
    );
  };

  const { mutateAsync: createPreset, isPending: createSaving } =
    useCreatePresetMutation();
  const { mutateAsync: updatePreset, isPending: updateSaving } =
    useUpdatePresetMutation();

  const presetSaving = createSaving || updateSaving;

  const visibleMeals = useMemo(
    () => mealTypes.filter((m) => m.is_visible),
    [mealTypes]
  );

  const mealPercentages = useMemo(() => {
    if (!formData) return {};
    const percentages: Record<string, number> = {};
    visibleMeals.forEach((meal) => {
      percentages[meal.name.toLowerCase()] = getMealPercentage(
        meal.name,
        formData
      );
    });
    return percentages;
  }, [formData, visibleMeals]);

  const handleSave = async () => {
    if (!formData || !user) return;

    const toSave = finalizeMacrosForSave(formData, latestWeightKg);

    try {
      if (toSave.id) {
        await updatePreset({ id: toSave.id, data: toSave });
      } else {
        await createPreset(toSave);
      }
      onOpenChange(false);
    } catch (error) {
      console.error('Failed to save preset', error);
    }
  };

  const isMacroValid = useMemo(
    () =>
      formData ? isMacroDistributionValid(formData, latestWeightKg) : false,
    [formData, latestWeightKg]
  );

  const isTotalPercentageValid = useMemo(() => {
    if (!formData) return false;
    const total = visibleMeals.reduce(
      (sum, meal) => sum + getMealPercentage(meal.name, formData),
      0
    );
    return Math.round(total) === 100;
  }, [formData, visibleMeals]);

  if (!formData) return null;
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl max-h-[95vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {formData?.id
                ? t('goals.goalsSettings.editGoalPreset')
                : t('goals.goalsSettings.createNewGoalPreset')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-8 py-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-end">
              <div className="space-y-1.5">
                <Label>{t('goals.goalsSettings.presetName')}</Label>
                <Input
                  value={formData.preset_name}
                  onChange={(e) =>
                    setFormData({ ...formData, preset_name: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">
                {t('nutrition.calories')} ({getEnergyUnitString(energyUnit)})
              </Label>
              <NumericInput
                step={1}
                value={Math.round(
                  convertEnergy(formData.calories, 'kcal', energyUnit)
                )}
                onValueChange={(val) =>
                  setFormData({
                    ...formData,
                    calories: convertEnergy(val ?? 0, energyUnit, 'kcal'),
                  })
                }
              />
            </div>

            <MacroTargetsSection
              goals={formData}
              onUpdate={(updater) =>
                setFormData((prev) => (prev ? updater(prev) : prev))
              }
              latestWeightKg={latestWeightKg}
              idPrefix="preset-dialog"
            />
            <AutoCalculateToolbar
              eligibleCount={eligibleAutoCalcIds.length}
              selectedCount={selectedForAutoCalc.size}
              onSelectAll={selectAllForAutoCalc}
              onSelectNone={selectNoneForAutoCalc}
              onApplySelected={handleApplySelected}
              disabled={!autoCalculateUserData}
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-muted/20 p-4 rounded-xl">
              {NUTRIENT_CONFIG.filter(
                (f) => !['protein', 'carbs', 'fat'].includes(f.id)
              ).map((f) => (
                <div key={f.id}>
                  <NutrientInput<GoalPreset>
                    nutrientId={f.id}
                    state={formData}
                    setState={(val) => setFormData(val)}
                    visibleNutrients={visibleNutrients}
                    customNutrients={customNutrients}
                  />
                  <NutrientAutoCalculate
                    nutrientId={f.id}
                    userData={autoCalculateUserData}
                    algorithms={algorithms}
                    selected={selectedForAutoCalc.has(f.id)}
                    onToggleSelected={(checked) =>
                      toggleSelected(f.id, checked)
                    }
                    onApply={(value) =>
                      setFormData((prev) =>
                        prev ? { ...prev, [f.id]: value } : prev
                      )
                    }
                  />
                </div>
              ))}
              {/* Custom Nutrients */}
              {customNutrients?.map((cn) => {
                const goalType =
                  goalTypePreferences[cn.name]?.goalType ?? 'minimum';
                return (
                  <div key={cn.id}>
                    <NutrientInput<GoalPreset>
                      nutrientId={cn.name}
                      state={formData}
                      setState={(val) => setFormData(val)}
                      visibleNutrients={visibleNutrients}
                      customNutrients={customNutrients}
                    />
                    <NutrientAutoCalculate
                      nutrientId={cn.name}
                      customNutrientAliases={cn.aliases}
                      userData={autoCalculateUserData}
                      goalType={goalType}
                      algorithms={algorithms}
                      selected={selectedForAutoCalc.has(cn.name)}
                      onToggleSelected={(checked) =>
                        toggleSelected(cn.name, checked)
                      }
                      onApply={(value) =>
                        setFormData((prev) =>
                          prev ? { ...prev, [cn.name]: value } : prev
                        )
                      }
                    />
                  </div>
                );
              })}
            </div>
            <Separator />
            <WaterAndExerciseFields
              state={formData}
              setState={(val) => setFormData(val)}
            />
            <Separator />

            <div className="space-y-4">
              <h3 className="text-sm font-semibold">
                {t('goals.goalsSettings.mealCalorieDistribution')}
              </h3>
              <MealPercentageManager
                initialPercentages={mealPercentages}
                totalCalories={formData.calories}
                onPercentagesChange={(p) =>
                  setFormData({
                    ...formData,
                    ...buildGoalsPayload(p, formData),
                  })
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              onClick={handleSave}
              disabled={
                presetSaving || !isMacroValid || !isTotalPercentageValid
              }
              className="w-full sm:w-auto"
            >
              {t('common.saveChanges')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
