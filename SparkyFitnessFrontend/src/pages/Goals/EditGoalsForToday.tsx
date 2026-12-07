import { useState, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NumericInput } from '@/components/NumericInput';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from '@/components/ui/dialog';
import { Settings } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ExpandedGoals } from '@/types/goals';
import { NON_GOAL_NUTRIENT_KEYS } from '@workspace/shared';
import MealPercentageManager from '@/components/MealPercentageManager';
import { Separator } from '@/components/ui/separator';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useDailyGoals,
  useGoalPresets,
  useSaveGoalsMutation,
} from '@/hooks/Goals/useGoals';
import { DEFAULT_GOALS, NUTRIENT_CONFIG } from '@/constants/goals';
import { NutrientInput } from '@/pages/Goals/NutrientInput';
import { WaterAndExerciseFields } from '@/pages/Goals/WaterAndExerciseFields';
import { useIsMobile } from '@/hooks/use-mobile';
import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import type { UserCustomNutrient } from '@/types/customNutrient';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';
import {
  buildGoalsPayload,
  finalizeMacrosForSave,
  getMealPercentage,
  isMacroDistributionValid,
} from '@/utils/goals';
import { useNutrientAutoCalculate } from '@/hooks/Goals/useNutrientAutoCalculate';
import { NutrientAutoCalculate } from '@/pages/Goals/NutrientAutoCalculate';
import { AutoCalculateToolbar } from '@/pages/Goals/AutoCalculateToolbar';
import { MacroTargetsSection } from '@/pages/Goals/MacroTargetsSection';
import { useMostRecentWeightQuery } from '@/hooks/Diary/useDailyProgress';
import { useTranslation } from 'react-i18next';
import { CalorieCyclingGoalHint } from '@/components/CalorieCyclingGoalHint';
import { useCalorieCyclingForDay } from '@/hooks/Goals/useCalorieCyclingActive';

interface EditGoalsProps {
  selectedDate: string;
}

/**
 * Internal form component to handle local state management.
 * Using a separate component allows us to initialize state directly from props,
 * avoiding the "setState in useEffect" ESLint error.
 */
const EditGoalsForm = ({
  initialData,
  selectedDate,
  onSave,
  isSaving,
  customNutrients,
}: {
  initialData: ExpandedGoals;
  selectedDate: string;
  onSave: (
    goals: ExpandedGoals,
    clear?: boolean,
    initialCalories?: number
  ) => Promise<void>;
  isSaving: boolean;
  customNutrients: UserCustomNutrient[];
}) => {
  const {
    energyUnit,
    convertEnergy,
    getEnergyUnitString,
    nutrientDisplayPreferences,
  } = usePreferences();
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const platform = isMobile ? 'mobile' : 'desktop';

  const [goals, setGoals] = useState<ExpandedGoals>({
    ...DEFAULT_GOALS,
    ...initialData,
  });
  // Baseline captured at mount; initialData can change on refetch while open.
  const [initialCalories] = useState(goals.calories);
  const calorieCycling = useCalorieCyclingForDay(
    selectedDate,
    goals.calories !== initialCalories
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
  });

  const { data: weightData } = useMostRecentWeightQuery();
  const latestWeightKg = weightData?.weight ? Number(weightData.weight) : null;
  const isMacroValid = useMemo(
    () => isMacroDistributionValid(goals, latestWeightKg),
    [goals, latestWeightKg]
  );
  const [selectedPresetId, setSelectedPresetId] = useState<string | undefined>(
    undefined
  );

  const { data: goalPresets = [] } = useGoalPresets();
  const { data: mealTypes = [] } = useMealTypes();

  const goalPreferences = nutrientDisplayPreferences.find(
    (p) => p.view_group === 'goal' && p.platform === platform
  );

  const visibleNutrients = useMemo(() => {
    const base = goalPreferences
      ? goalPreferences.visible_nutrients
      : Object.keys(DEFAULT_GOALS);

    // In the goal editor, we should ensure the newly fixed fats are always visible
    // if they are in DEFAULT_GOALS, even if the user hasn't toggled them yet.
    const mustInclude = [
      'saturated_fat',
      'polyunsaturated_fat',
      'monounsaturated_fat',
      'trans_fat',
    ];
    const merged = Array.from(new Set([...base, ...mustInclude])).filter(
      (k) => !(NON_GOAL_NUTRIENT_KEYS as readonly string[]).includes(k)
    );

    // Also include custom nutrients in the visibility list so they aren't filtered out by NutrientInput
    return [...merged, ...customNutrients.map((cn) => cn.name)];
  }, [goalPreferences, customNutrients]);

  const handleApplySelected = () => {
    applySelected((updates) => setGoals((prev) => ({ ...prev, ...updates })));
  };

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

  const isTotalPercentageValid = useMemo(() => {
    const total = visibleMeals.reduce(
      (sum, meal) => sum + getMealPercentage(meal.name, goals),
      0
    );
    return Math.round(total) === 100;
  }, [goals, visibleMeals]);
  const handleApplyPreset = (presetId: string) => {
    const preset = goalPresets.find((p) => p.id === presetId);
    if (preset) {
      setGoals((prev) => ({ ...prev, ...preset }));
    }
  };

  return (
    <div className="space-y-6 py-4">
      <div className="flex flex-col sm:flex-row gap-4 items-end bg-muted/30 p-4 rounded-lg">
        <div className="flex-1 space-y-1.5 w-full">
          <Label>{t('goals.goalsSettings.applyPreset', 'Apply Preset')}</Label>
          <Select
            value={selectedPresetId}
            onValueChange={(v) => {
              setSelectedPresetId(v);
              handleApplyPreset(v);
            }}
          >
            <SelectTrigger>
              <SelectValue
                placeholder={t(
                  'goals.goalsSettings.selectGoalPreset',
                  'Select a goal preset to apply'
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {goalPresets.map((p) => (
                <SelectItem key={p.id} value={p.id!}>
                  {p.preset_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          variant="ghost"
          onClick={() => onSave(DEFAULT_GOALS, true)}
          className="text-destructive"
        >
          {t('nutrientGoalDirection.resetToDefault', 'Reset to default')}
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-end">
        <div className="space-y-1.5">
          <Label>
            {calorieCycling.typedIsBase
              ? t(
                  'goals.calorieCycling.baseCalories',
                  'Base calories ({{energyUnitString}})',
                  { energyUnitString: getEnergyUnitString(energyUnit) }
                )
              : t(
                  'goals.goalsSettings.calories2',
                  'Calories ({{energyUnitString}})',
                  { energyUnitString: getEnergyUnitString(energyUnit) }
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
            day={selectedDate}
            cycling={calorieCycling}
          />
        </div>
      </div>

      <MacroTargetsSection
        goals={goals}
        onUpdate={setGoals}
        latestWeightKg={latestWeightKg}
        idPrefix="edit-today"
      />

      <AutoCalculateToolbar
        eligibleCount={eligibleAutoCalcIds.length}
        selectedCount={selectedForAutoCalc.size}
        onSelectAll={selectAllForAutoCalc}
        onSelectNone={selectNoneForAutoCalc}
        onApplySelected={handleApplySelected}
        disabled={!autoCalculateUserData}
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-muted/10 p-4 rounded-xl">
        {NUTRIENT_CONFIG.filter(
          (f) => !['protein', 'carbs', 'fat'].includes(f.id)
        ).map((f) => (
          <div key={f.id}>
            <NutrientInput
              nutrientId={f.id}
              state={goals}
              setState={(val) => setGoals(val)}
              visibleNutrients={visibleNutrients}
              customNutrients={customNutrients}
            />
            <NutrientAutoCalculate
              nutrientId={f.id}
              userData={autoCalculateUserData}
              algorithms={algorithms}
              selected={selectedForAutoCalc.has(f.id)}
              onToggleSelected={(checked) => toggleSelected(f.id, checked)}
              onApply={(value) =>
                setGoals((prev) => ({ ...prev, [f.id]: value }))
              }
            />
          </div>
        ))}

        {/* Custom Nutrients */}
        {customNutrients?.map((cn) => {
          const goalType = goalTypePreferences[cn.name]?.goalType ?? 'minimum';
          return (
            <div key={cn.id}>
              <NutrientInput
                nutrientId={cn.name}
                state={goals}
                setState={(val) => setGoals(val)}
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
                onToggleSelected={(checked) => toggleSelected(cn.name, checked)}
                onApply={(value) =>
                  setGoals((prev) => ({ ...prev, [cn.name]: value }))
                }
              />
            </div>
          );
        })}
      </div>

      <Separator />
      <WaterAndExerciseFields state={goals} setState={(val) => setGoals(val)} />
      <Separator />

      <div className="space-y-4">
        <h3 className="text-sm font-semibold">
          {t('goals.mealDistribution.title', 'Meal Calorie Distribution')}
        </h3>
        <MealPercentageManager
          initialPercentages={memoizedGoalsPercentages}
          totalCalories={goals.calories}
          onPercentagesChange={(p) =>
            setGoals((prev) => ({
              ...prev,
              ...buildGoalsPayload(p, prev),
            }))
          }
        />
      </div>

      <DialogFooter>
        <Button
          onClick={() => {
            const finalGoals = finalizeMacrosForSave(goals, latestWeightKg);
            onSave(finalGoals, false, initialCalories);
          }}
          disabled={isSaving || !isMacroValid || !isTotalPercentageValid}
          className="w-full"
        >
          {isSaving
            ? t('common.saving', 'Saving...')
            : t('goals.goalsSettings.saveForDate', 'Save for this Date')}
        </Button>
      </DialogFooter>
    </div>
  );
};

const EditGoalsForToday = ({ selectedDate }: EditGoalsProps) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const {
    formatDate,
    goalMode,
    goalModeCalculationMethod,
    saveAllPreferences,
  } = usePreferences();
  const [open, setOpen] = useState(false);

  const { data: serverGoals, isLoading } = useDailyGoals(selectedDate);
  const { mutateAsync: saveGoals, isPending: saving } = useSaveGoalsMutation();
  const { data: customNutrients = [] } = useCustomNutrients();

  const handleSave = async (
    goalsToSave: ExpandedGoals,
    clear = false,
    initialCalories?: number
  ) => {
    if (!user) return;

    const finalGoals = clear
      ? { ...goalsToSave }
      : finalizeMacrosForSave(goalsToSave);

    // Only a manual calorie edit overrides the adaptive/goal-mode setup;
    // changing macros alone must leave it intact. Compare against the value
    // the form started with, since serverGoals can refetch while it is open.
    const caloriesEdited = clear || finalGoals.calories !== initialCalories;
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

    try {
      await saveGoals({
        date: selectedDate,
        goals: finalGoals,
        cascade: false,
      });
      setOpen(false);
    } catch (error) {
      console.error('Error saving goals:', error);
    }
  };

  if (!user) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="dark:text-slate-300">
          <Settings className="w-4 h-4 mr-2" />
          {t('goals.goalsSettings.editGoals', 'Edit Goals')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('goals.goalsSettings.editGoalsFor', {
              defaultValue: 'Edit Goals for {{date}}',
              date: formatDate(selectedDate),
            })}
          </DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <div className="py-10 text-center text-muted-foreground animate-pulse">
            {t(
              'goals.goalsSettings.loadingDailyGoals',
              'Loading daily goals...'
            )}
          </div>
        ) : (
          serverGoals && (
            <EditGoalsForm
              // The key forces the form to re-mount and reset its internal state
              // whenever the date or the dialog status changes.
              key={`${selectedDate}-${open}`}
              initialData={serverGoals}
              selectedDate={selectedDate}
              onSave={handleSave}
              isSaving={saving}
              customNutrients={customNutrients}
            />
          )
        )}
      </DialogContent>
    </Dialog>
  );
};

export default EditGoalsForToday;
