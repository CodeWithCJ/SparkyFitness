import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import MiniNutritionTrends from './MiniNutritionTrends';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTranslation } from 'react-i18next';
import {
  getNutrientMetadata,
  formatNutrientValue,
  getNetCarbsValue,
} from '@/utils/nutrientUtils';
import { useNutrientGoalPreferences } from '@/hooks/Settings/useNutrientGoalPreferences';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import {
  NUTRIENT_DISPLAY_MODES,
  SALT_NUTRIENT_KEY,
  sodiumMgToSaltGrams,
  toDisplayCarbs,
} from '@workspace/shared';
import type { UserCustomNutrient } from '@/types/customNutrient';
import EditGoalsForToday from '@/pages/Goals/EditGoalsForToday';
import { useMemo, useState } from 'react';
import { DEFAULT_GOALS } from '@/constants/goals';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ClipboardCopy, History, CheckCircle2, ListFilter } from 'lucide-react';
import type { FoodEntry } from '@/types/food';
import {
  useCopyAllFoodEntriesMutation,
  useCopyAllFoodEntriesFromYesterdayMutation,
} from '@/hooks/Diary/useFoodEntries';
import CopyFoodEntryDialog from './CopyFoodEntryDialog';
import { ExpandedGoals } from '@/types/goals';

export interface DayTotals {
  calories: number; // Stored internally as kcal
  protein: number;
  carbs: number;
  fat: number;
  dietary_fiber: number;
  sugars?: number;
  sodium?: number;
  cholesterol?: number;
  saturated_fat?: number;
  monounsaturated_fat?: number;
  polyunsaturated_fat?: number;
  trans_fat?: number;
  potassium?: number;
  vitamin_a?: number;
  vitamin_c?: number;
  iron?: number;
  calcium?: number;
  caffeine_mg?: number;
  alcohol_g?: number;
  added_sugars?: number | null;
  custom_nutrients?: Record<string, number>;
}

interface NutritionSummaryCardProps {
  selectedDate: string;
  dayTotals?: DayTotals;
  goals: ExpandedGoals;
  calorieBudget?: number;
  energyUnit: 'kcal' | 'kJ';
  convertEnergy: (
    value: number,
    fromUnit: 'kcal' | 'kJ',
    toUnit: 'kcal' | 'kJ'
  ) => number;
  customNutrients?: UserCustomNutrient[];
  foodEntries?: FoodEntry[];
  /** Grams of each macro goal that came from exercise (#1955). */
  exerciseMacroAdded?: { protein: number; carbs: number; fat: number };
}

const BREAKDOWN_NUTRIENTS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'dietary_fiber',
  'sugars',
  'added_sugars',
  'saturated_fat',
  'monounsaturated_fat',
  'polyunsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'calcium',
  'iron',
  'vitamin_a',
  'vitamin_c',
  'caffeine_mg',
  'alcohol_g',
] as const;

const NutritionSummaryCard = ({
  selectedDate,
  dayTotals = { calories: 0, protein: 0, carbs: 0, fat: 0, dietary_fiber: 0 },
  goals,
  calorieBudget,
  energyUnit,
  convertEnergy,
  customNutrients = [],
  foodEntries = [],
  exerciseMacroAdded,
}: NutritionSummaryCardProps) => {
  const { nutrientDisplayPreferences, showNetCarbs } = usePreferences();
  const { nutrientDisplayMode, setNutrientDisplayMode, carbDisplayBasis } =
    useFoodLoggingPreferences();
  const effectiveNetCarbs =
    showNetCarbs || carbDisplayBasis === 'excluding_fiber';
  // Eaten -> left -> both -> eaten (#2792), saved on the account.
  const cycleDisplayMode = () => {
    const next =
      NUTRIENT_DISPLAY_MODES[
        (NUTRIENT_DISPLAY_MODES.indexOf(nutrientDisplayMode) + 1) %
          NUTRIENT_DISPLAY_MODES.length
      ];
    if (next) setNutrientDisplayMode(next);
  };
  const { data: goalTypePreferences = {} } = useNutrientGoalPreferences();
  const isMobile = useIsMobile();
  const platform = isMobile ? 'mobile' : 'desktop';
  const { t } = useTranslation();

  const [isCopyDialogOpen, setIsCopyDialogOpen] = useState(false);
  const [isBreakdownOpen, setIsBreakdownOpen] = useState(false);
  const [selectedBreakdownNutrient, setSelectedBreakdownNutrient] = useState<
    string | null
  >(null);

  const {
    mutate: copyAllFromYesterday,
    dialog: yesterdayPrompt,
    isPending: copyingYesterday,
  } = useCopyAllFoodEntriesFromYesterdayMutation();
  const {
    mutate: copyAllToDate,
    dialog: datePrompt,
    isPending: copyingDate,
  } = useCopyAllFoodEntriesMutation();

  const handleCopyAllFromYesterday = () => {
    copyAllFromYesterday({ targetDate: selectedDate });
  };

  const handleCopyAllToDate = (targetDate: string, _targetMealType: string) => {
    copyAllToDate(
      {
        sourceDate: selectedDate,
        targetDate,
      },
      {
        onSuccess: (result) => {
          if (result) setIsCopyDialogOpen(false);
        },
      }
    );
  };

  const getEnergyUnitString = (unit: 'kcal' | 'kJ'): string => {
    return unit === 'kcal'
      ? t('common.kcalUnit', 'kcal')
      : t('common.kJUnit', 'kJ');
  };

  const summaryPreferences = nutrientDisplayPreferences.find(
    (p) => p.view_group === 'summary' && p.platform === platform
  );

  const visibleNutrients = useMemo(() => {
    return summaryPreferences
      ? summaryPreferences.visible_nutrients
      : Object.keys(DEFAULT_GOALS);
  }, [summaryPreferences]);

  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-lg dark:text-slate-300">
            {t('diary.nutritionSummary', 'Nutrition Summary')}
          </CardTitle>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsBreakdownOpen(true)}
              title={t('diary.nutrientBreakdown', 'Nutrient Breakdown')}
            >
              <ListFilter className="h-4 w-4 mr-1" />
              <span className="hidden sm:inline">
                {t('diary.details', 'Details')}
              </span>
            </Button>
            <Button
              onClick={() => setIsCopyDialogOpen(true)}
              title={t('diary.copyAllToDate', 'Copy entire day to date')}
            >
              <ClipboardCopy className="h-4 w-4" />
            </Button>
            <Button
              disabled={copyingYesterday}
              onClick={handleCopyAllFromYesterday}
              title={t('diary.copyAllFromYesterday', 'Copy all from yesterday')}
            >
              <History className="h-4 w-4" />
            </Button>
            <EditGoalsForToday selectedDate={selectedDate} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="pb-4">
        <div
          className="grid gap-x-4 gap-y-6"
          style={{
            gridTemplateColumns: `repeat(auto-fit, minmax(${isMobile ? '80px' : '120px'}, 1fr))`,
          }}
        >
          {visibleNutrients.map((nutrient) => {
            const metadata = getNutrientMetadata(
              nutrient,
              customNutrients,
              goalTypePreferences
            );
            const isSalt = nutrient === SALT_NUTRIENT_KEY;
            const total = isSalt
              ? (sodiumMgToSaltGrams(dayTotals.sodium) ?? 0)
              : ((dayTotals[nutrient as keyof DayTotals] as number) ??
                dayTotals.custom_nutrients?.[nutrient] ??
                0);
            const displayNutrient =
              nutrient === 'carbs' && effectiveNetCarbs
                ? 'net_carbs'
                : nutrient;
            const comparisonTotal =
              nutrient === 'carbs' && effectiveNetCarbs
                ? getNetCarbsValue(dayTotals.carbs, dayTotals.dietary_fiber)
                : total;
            const rawGoal =
              nutrient === 'calories' && calorieBudget !== undefined
                ? calorieBudget
                : isSalt
                  ? sodiumMgToSaltGrams(goals.sodium)
                  : goals[nutrient as keyof ExpandedGoals];
            const baseGoal =
              typeof rawGoal === 'number'
                ? rawGoal
                : (goals.custom_nutrients?.[nutrient] ?? 0);
            const goal =
              nutrient === 'carbs' && effectiveNetCarbs
                ? toDisplayCarbs(
                    baseGoal,
                    goals.dietary_fiber ?? 0,
                    'excluding_fiber'
                  )
                : baseGoal;

            const displayTotal =
              nutrient === 'calories'
                ? Math.round(
                    convertEnergy(comparisonTotal, 'kcal', energyUnit)
                  ).toString()
                : formatNutrientValue(
                    nutrient,
                    comparisonTotal,
                    customNutrients
                  );

            const displayGoal =
              nutrient === 'calories'
                ? Math.round(convertEnergy(goal, 'kcal', energyUnit)).toString()
                : formatNutrientValue(nutrient, goal, customNutrients);

            const unit =
              nutrient === 'calories'
                ? getEnergyUnitString(energyUnit)
                : metadata.unit;

            const label =
              displayNutrient === 'net_carbs'
                ? t('nutrition.netCarbs', 'Net Carbs')
                : t(metadata.label, metadata.defaultLabel);

            const goalType = metadata.goalType;
            const isOverLimit =
              goalType === 'maximum' && goal > 0 && comparisonTotal > goal;
            const inTargetRange =
              goalType === 'target' &&
              metadata.targetMin !== undefined &&
              metadata.targetMax !== undefined &&
              comparisonTotal >= metadata.targetMin &&
              comparisonTotal <= metadata.targetMax;
            const isTargetType =
              goalType === 'target' &&
              metadata.targetMin !== undefined &&
              metadata.targetMax !== undefined;

            const colorClass = isOverLimit
              ? 'text-red-600'
              : isTargetType && !inTargetRange
                ? 'text-amber-600'
                : metadata.color;

            const barColor = isOverLimit
              ? '#ef4444' // red-500
              : isTargetType && !inTargetRange
                ? '#f59e0b' // amber-500
                : metadata.chartColor;

            const targetMinVal =
              nutrient === 'calories' && metadata.targetMin !== undefined
                ? Math.round(
                    convertEnergy(metadata.targetMin, 'kcal', energyUnit)
                  )
                : metadata.targetMin;

            const targetMaxVal =
              nutrient === 'calories' && metadata.targetMax !== undefined
                ? Math.round(
                    convertEnergy(metadata.targetMax, 'kcal', energyUnit)
                  )
                : metadata.targetMax;

            const percentage =
              goal > 0 ? Math.min((comparisonTotal / goal) * 100, 100) : 0;

            const subLine = isTargetType
              ? `${formatNutrientValue(nutrient, targetMinVal, customNutrients)}–${formatNutrientValue(nutrient, targetMaxVal, customNutrients)}${unit}`
              : goalType === 'maximum' && isOverLimit
                ? `${formatNutrientValue(nutrient, comparisonTotal - goal, customNutrients)}${unit} ${t('diary.over', 'over')}`
                : `${t('diary.of', 'of')} ${displayGoal}${unit}`;

            const showCheck =
              (goalType === 'maximum' && goal > 0 && !isOverLimit) ||
              (isTargetType && inTargetRange);

            // Eaten, left, or both (#2792). Range goals and nutrients with no
            // goal have nothing to subtract from, so they stay as eaten.
            const formatAmount = (amount: number) =>
              nutrient === 'calories'
                ? Math.round(
                    convertEnergy(amount, 'kcal', energyUnit)
                  ).toString()
                : formatNutrientValue(nutrient, amount, customNutrients);
            const canShowRemaining = goal > 0 && !isTargetType;
            const remaining = goal - comparisonTotal;
            const showLeft =
              canShowRemaining && nutrientDisplayMode === 'remaining';
            const headline = showLeft
              ? formatAmount(Math.abs(remaining))
              : displayTotal;
            const tileSubLine =
              canShowRemaining && nutrientDisplayMode === 'remaining'
                ? remaining >= 0
                  ? `${t('diary.left', 'left')} ${t('diary.of', 'of')} ${displayGoal}${unit}`
                  : t(
                      'diary.overTheGoal',
                      'over the goal of {{goal}}{{unit}}',
                      {
                        goal: displayGoal,
                        unit,
                      }
                    )
                : canShowRemaining && nutrientDisplayMode === 'both'
                  ? remaining >= 0
                    ? `${formatAmount(remaining)}${unit} ${t('diary.left', 'left')} ${t('diary.of', 'of')} ${displayGoal}${unit}`
                    : `${formatAmount(-remaining)}${unit} ${t('diary.over', 'over')}`
                  : subLine;

            const fromExercise =
              nutrient === 'protein' ||
              nutrient === 'carbs' ||
              nutrient === 'fat'
                ? Math.round(exerciseMacroAdded?.[nutrient] ?? 0)
                : 0;

            return (
              <div
                key={nutrient}
                className={`text-center ${canShowRemaining ? 'cursor-pointer' : ''}`}
                role={canShowRemaining ? 'button' : undefined}
                tabIndex={canShowRemaining ? 0 : undefined}
                title={
                  canShowRemaining
                    ? t(
                        'diary.tapToChangeView',
                        'Tap to switch between eaten, left and both'
                      )
                    : undefined
                }
                onClick={canShowRemaining ? cycleDisplayMode : undefined}
                onKeyDown={
                  canShowRemaining
                    ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          cycleDisplayMode();
                        }
                      }
                    : undefined
                }
              >
                <div
                  className={`text-lg sm:text-xl font-bold ${colorClass} flex items-center justify-center gap-1`}
                >
                  {headline}
                  {unit}
                  {showCheck && (
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                  )}
                </div>
                <div className="text-xs text-gray-500 leading-tight">
                  {tileSubLine}
                </div>
                {fromExercise > 0 && (
                  <div className="text-[10px] text-gray-400 leading-tight">
                    {t('diary.fromExercise', '+{{grams}} g from exercise', {
                      grams: fromExercise,
                    })}
                  </div>
                )}
                <div
                  className="text-xs text-gray-500 truncate w-full"
                  title={label}
                >
                  {label}
                </div>
                <div className="w-full bg-gray-200 rounded-full h-1.5 mt-1">
                  <div
                    className="h-1.5 rounded-full"
                    style={{
                      width: `${percentage}%`,
                      backgroundColor: barColor,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <MiniNutritionTrends
          selectedDate={selectedDate}
          customNutrients={customNutrients}
        />
      </CardContent>

      {yesterdayPrompt}
      {datePrompt}
      <CopyFoodEntryDialog
        isOpen={isCopyDialogOpen}
        onClose={() => setIsCopyDialogOpen(false)}
        onCopy={handleCopyAllToDate}
        wholeDay
        sourceDate={selectedDate}
        isPending={copyingDate}
      />

      <Dialog open={isBreakdownOpen} onOpenChange={setIsBreakdownOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t('diary.nutrientBreakdown', 'Daily Nutrient Breakdown')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'diary.nutrientBreakdownDescription',
                'Progress across all macros and micronutrients for {{date}}. Click any nutrient to see contributing foods.',
                { date: selectedDate }
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {[
              ...BREAKDOWN_NUTRIENTS,
              ...customNutrients.map((cn) => cn.name),
            ].map((nutrient) => {
              const metadata = getNutrientMetadata(
                nutrient,
                customNutrients,
                goalTypePreferences
              );
              const rawTotal =
                (dayTotals[nutrient as keyof DayTotals] as number) ??
                dayTotals.custom_nutrients?.[nutrient] ??
                0;
              const comparisonTotal =
                nutrient === 'carbs' && effectiveNetCarbs
                  ? getNetCarbsValue(dayTotals.carbs, dayTotals.dietary_fiber)
                  : rawTotal;
              const rawGoal =
                nutrient === 'calories' && calorieBudget !== undefined
                  ? calorieBudget
                  : goals[nutrient as keyof ExpandedGoals];
              const baseGoal =
                typeof rawGoal === 'number'
                  ? rawGoal
                  : (goals.custom_nutrients?.[nutrient] ?? 0);
              const goal =
                nutrient === 'carbs' && effectiveNetCarbs
                  ? toDisplayCarbs(
                      baseGoal,
                      goals.dietary_fiber ?? 0,
                      'excluding_fiber'
                    )
                  : baseGoal;
              const unit =
                nutrient === 'calories'
                  ? getEnergyUnitString(energyUnit)
                  : metadata.unit;
              const totalUnknown =
                nutrient === 'added_sugars' && dayTotals.added_sugars == null;
              const displayTotal = totalUnknown
                ? '–'
                : nutrient === 'calories'
                  ? Math.round(
                      convertEnergy(comparisonTotal, 'kcal', energyUnit)
                    ).toString()
                  : formatNutrientValue(
                      nutrient,
                      comparisonTotal,
                      customNutrients
                    );
              const displayGoal =
                nutrient === 'calories'
                  ? Math.round(
                      convertEnergy(goal, 'kcal', energyUnit)
                    ).toString()
                  : formatNutrientValue(nutrient, goal, customNutrients);
              const percentage =
                goal > 0 ? Math.min((comparisonTotal / goal) * 100, 100) : 0;
              const label =
                nutrient === 'carbs' && effectiveNetCarbs
                  ? t('nutrition.netCarbs', 'Net Carbs')
                  : t(metadata.label, metadata.defaultLabel);
              const isExpanded = selectedBreakdownNutrient === nutrient;

              const contributors = isExpanded
                ? foodEntries
                    .map((entry) => {
                      const scale =
                        entry.serving_size && entry.serving_size > 0
                          ? entry.quantity / entry.serving_size
                          : 1;
                      const perServing =
                        (entry[nutrient as keyof FoodEntry] as
                          number | undefined) ??
                        (
                          entry.custom_nutrients as
                            Record<string, number> | undefined
                        )?.[nutrient] ??
                        0;
                      const amount = perServing * scale;
                      return {
                        id: entry.id,
                        name: entry.food_name || '',
                        amount,
                      };
                    })
                    .filter((item) => item.amount > 0)
                    .sort((a, b) => b.amount - a.amount)
                : [];

              return (
                <div key={nutrient} className="rounded-md border p-2.5">
                  <button
                    type="button"
                    className="w-full text-left space-y-1.5"
                    onClick={() =>
                      setSelectedBreakdownNutrient(isExpanded ? null : nutrient)
                    }
                  >
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium">{label}</span>
                      <span className="text-muted-foreground">
                        {displayTotal}
                        {totalUnknown ? '' : unit}
                        {goal > 0 ? ` / ${displayGoal}${unit}` : ''}
                      </span>
                    </div>
                    <div className="w-full bg-gray-200 dark:bg-gray-800 rounded-full h-2">
                      <div
                        className="h-2 rounded-full transition-all"
                        style={{
                          width: `${percentage}%`,
                          backgroundColor: metadata.chartColor,
                        }}
                      />
                    </div>
                  </button>
                  {isExpanded && (
                    <div className="mt-2 pt-2 border-t space-y-1 text-xs">
                      {contributors.length === 0 ? (
                        <p className="text-muted-foreground">
                          {t(
                            'diary.noContributingFoods',
                            'No logged foods contributed to this nutrient today.'
                          )}
                        </p>
                      ) : (
                        contributors.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between"
                          >
                            <span className="truncate pr-2">{item.name}</span>
                            <span className="font-medium shrink-0">
                              {nutrient === 'calories'
                                ? Math.round(
                                    convertEnergy(
                                      item.amount,
                                      'kcal',
                                      energyUnit
                                    )
                                  )
                                : formatNutrientValue(
                                    nutrient,
                                    item.amount,
                                    customNutrients
                                  )}
                              {unit}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default NutritionSummaryCard;
