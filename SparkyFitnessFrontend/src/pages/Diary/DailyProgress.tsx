import { useTranslation } from 'react-i18next';
import { WeeklyCalorieBudgetSummary } from './WeeklyCalorieBudgetSummary';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import {
  Target,
  Zap,
  Utensils,
  Flame,
  Flag,
  Activity,
  Info,
  AlertCircle,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

import { usePreferences } from '@/contexts/PreferencesContext';
import { debug } from '@/utils/logging';

import {
  useDailyExerciseStats,
  useDailySteps,
  useAdaptiveTdee,
  useDailySummary,
} from '@/hooks/Diary/useDailyProgress';
import { DailyProgressSkeleton } from './DailyProgressSkeleton';
import { getEnergyUnitString } from '@/utils/nutritionCalculations';
import { formatWeight } from '@/utils/numberFormatting';
import { EnergyCircle } from './EnergyProgressCircle';
import { DayInProgressBreakdown } from './DayInProgressBreakdown';
import { MaintenanceLine } from './MaintenanceLine';
import {
  ACTIVITY_MULTIPLIERS,
  computeCalorieTarget,
  isAdaptiveTdeeMature,
  ADAPTIVE_TDEE_GOAL_MIN_DAYS,
  calculateBmr,
  computeExerciseCredited,
  computeCalorieProgress,
  normalizeCalorieGoalAdjustmentMode,
  resolveCalorieSafetyFloor,
  DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  isAdaptiveActivitySeparated,
  withCalorieRuleDefaults,
} from '@workspace/shared';
import { CalorieTargetBreakdown } from '@/components/CalorieTargetBreakdown';
import { getTargetFallbackNotice } from '@/components/CalorieTargetBreakdown/targetFallbackNotice';
import { getAdaptiveTdeeForGoal } from '@/utils/adaptiveTdee';
import { useNutrientGoalPreferences } from '@/hooks/Settings/useNutrientGoalPreferences';
import { useHiddenWebTabs } from '@/hooks/Settings/useHiddenWebTabs';
import { getCalorieBudget } from '@/utils/calorieBudget';

const DailyProgress = ({ selectedDate }: { selectedDate: string }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    loggingLevel,
    energyUnit,
    convertEnergy,
    weightUnit,
    bodyFatAlgorithm,
  } = usePreferences();

  const { data: goalTypePreferences } = useNutrientGoalPreferences();
  const { hidden: hiddenWebTabs } = useHiddenWebTabs();

  const { data: adaptiveTdeeData, isLoading: loadingAdaptiveTdee } =
    useAdaptiveTdee(selectedDate);

  const { data: exerciseData, isLoading: loadingExercise } =
    useDailyExerciseStats(selectedDate);
  const { data: stepsData, isLoading: loadingSteps } =
    useDailySteps(selectedDate);
  const {
    data: summaryData,
    isLoading: loadingSummary,
    isError: summaryError,
  } = useDailySummary(selectedDate);

  // The calorie settings and measurements this day was worked out from
  // (#1795), so a past day is not explained with today's settings or weight.
  const {
    bmr_algorithm: bmrAlgorithm,
    goal_mode: goalMode,
    goal_mode_calculation_method: goalModeCalculationMethod,
    adaptive_activity_separate: adaptiveActivitySeparate,
    goal_mode_custom_percentage: goalModeCustomPercentage,
    goal_mode_weekly_change_kg: goalModeWeeklyChangeKg,
    calorie_safety_floor_mode: calorieSafetyFloorMode,
    calorie_safety_floor_value: calorieSafetyFloorValue,
    activity_level: activityLevel,
    calorie_goal_adjustment_mode: dayCalorieGoalAdjustmentMode,
  } = withCalorieRuleDefaults(summaryData?.calorieInputs?.rules);

  // `smart` computes identically to `tdee` server-side and arrives with a populated
  // `tdeeProjection`, but it has no UI of its own — so the untranslated value fell
  // through the `=== 'tdee'` check below and hid the Daily Burn panel entirely.
  const calorieGoalAdjustmentMode = normalizeCalorieGoalAdjustmentMode(
    dayCalorieGoalAdjustmentMode
  );

  const isLeanMassBmr =
    bmrAlgorithm === 'Katch-McArdle' || bmrAlgorithm === 'Cunningham';

  const isLoading =
    loadingExercise ||
    loadingSteps ||
    loadingSummary ||
    (calorieGoalAdjustmentMode === 'adaptive' && loadingAdaptiveTdee);

  if (isLoading) {
    return <DailyProgressSkeleton />;
  }

  // An older server sends no calorieInputs; show the summary error rather
  // than crash on it.
  if (
    summaryError ||
    !summaryData?.calorieBalance ||
    !summaryData.calorieInputs
  ) {
    return (
      <Card className="h-full">
        <CardContent className="pt-6 pb-4">
          <Alert variant="destructive" className="bg-red-50 border-red-200">
            <AlertCircle className="h-4 w-4 text-red-600" />
            <AlertTitle className="text-red-800 font-bold mb-1">
              {t(
                'exercise.dailyProgress.summaryUnavailableTitle',
                'Daily summary unavailable'
              )}
            </AlertTitle>
            <AlertDescription className="text-red-700 text-xs leading-relaxed">
              {t(
                'exercise.dailyProgress.summaryUnavailableDesc',
                'Could not load your daily energy summary. Try refreshing the page.'
              )}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  // Server-computed totals are the source of truth for the headline numbers
  // (goal, remaining, eaten, burned, net, progress, bmr). This keeps web in
  // sync with the mobile app and the daily-summary API, which scope BMR
  // inputs to the selected date and use timezone-aware age.
  const calorieBalance = summaryData.calorieBalance;
  const bmr = calorieBalance.bmr;
  const bmrSource = calorieBalance.bmrSource ?? 'formula';
  const exerciseSource = calorieBalance.exerciseSource;
  const tdeeProjection = calorieBalance.tdeeProjection;

  const goalCalories = calorieBalance.goal;
  const eatenCalories = calorieBalance.eaten;

  const otherExerciseCalories = exerciseData?.otherCalories || 0;
  const activeCaloriesFromExercise = exerciseData?.activeCalories || 0;
  const dailySteps = stepsData?.steps || 0;
  const activitySteps = exerciseData?.activitySteps || 0;
  const backgroundSteps = Math.max(0, dailySteps - activitySteps);
  const stepCalories = summaryData.stepCalories || 0;

  const totalCaloriesBurned = calorieBalance.burned;
  const netCalories = calorieBalance.net;
  const fatLossEstimate = calorieBalance.fatLossEstimate;

  const projectedBurn = tdeeProjection?.projectedBurn ?? 0;
  const projectedTarget = tdeeProjection?.targetCalories ?? goalCalories;

  const caloriesRemaining = calorieBalance.remaining;
  const calorieProgress = calorieBalance.progress;
  const exerciseCredited = computeExerciseCredited(
    caloriesRemaining,
    goalCalories,
    eatenCalories
  );

  // --- Display Conversion (to kJ or kcal) ---
  const display = {
    remaining: Math.round(convertEnergy(caloriesRemaining, 'kcal', energyUnit)),
    eaten: Math.round(convertEnergy(eatenCalories, 'kcal', energyUnit)),
    burnedTotal: Math.round(
      convertEnergy(totalCaloriesBurned, 'kcal', energyUnit)
    ),
    goal: Math.round(convertEnergy(goalCalories, 'kcal', energyUnit)),
    exerciseOther: Math.round(
      convertEnergy(otherExerciseCalories, 'kcal', energyUnit)
    ),
    exerciseActive: Math.round(
      convertEnergy(activeCaloriesFromExercise, 'kcal', energyUnit)
    ),
    steps: Math.round(convertEnergy(stepCalories, 'kcal', energyUnit)),
    bmr: bmr ? Math.round(convertEnergy(bmr, 'kcal', energyUnit)) : 0,
    net: Math.round(convertEnergy(netCalories, 'kcal', energyUnit)),
    exerciseCredited: Math.round(
      convertEnergy(exerciseCredited, 'kcal', energyUnit)
    ),
    projectedBurn: Math.round(convertEnergy(projectedBurn, 'kcal', energyUnit)),
    projectedTarget: Math.round(
      convertEnergy(projectedTarget, 'kcal', energyUnit)
    ),
  };

  // #2752: when burned calories are earned back (Dynamic Goal, Percentage
  // earn-back; BMR too when it counts in net), the goal shown is the day's
  // effective one, so "remaining" and "eaten" add up to it; the base goal and
  // the burned part sit beneath.
  // Mobile shows the same since #3137.
  // With nothing burned, a credit of a calorie or so is only the server's
  // rounding of eaten and remaining, not energy earned back.
  const showEffectiveGoal =
    display.exerciseCredited > 0 && totalCaloriesBurned > 0;

  const calorieGoalPref = goalTypePreferences?.['calories'];
  const isTargetBand =
    calorieGoalPref?.goalType === 'target' &&
    calorieGoalPref.targetMin !== undefined &&
    calorieGoalPref.targetMin !== null &&
    calorieGoalPref.targetMax !== undefined &&
    calorieGoalPref.targetMax !== null;

  const targetMinConverted =
    isTargetBand && calorieGoalPref?.targetMin != null
      ? Math.round(convertEnergy(calorieGoalPref.targetMin, 'kcal', energyUnit))
      : undefined;

  const targetMaxConverted =
    isTargetBand && calorieGoalPref?.targetMax != null
      ? Math.round(convertEnergy(calorieGoalPref.targetMax, 'kcal', energyUnit))
      : undefined;

  const calorieBudget = getCalorieBudget(calorieBalance, calorieGoalPref);
  const targetRemaining = calorieBudget - eatenCalories;
  const effectiveRemaining = isTargetBand
    ? Math.round(convertEnergy(targetRemaining, 'kcal', energyUnit))
    : display.remaining;
  const effectiveProgress = isTargetBand
    ? computeCalorieProgress(eatenCalories, targetRemaining)
    : calorieProgress;

  const calorieInputs = summaryData.calorieInputs;
  const displayWeight = calorieInputs.weightKg;
  const displayHeight = calorieInputs.heightCm;
  const displayBodyFat = calorieInputs.bodyFatPercentage ?? 0;
  const displayWaist = calorieInputs.waistCm;
  const displayNeck = calorieInputs.neckCm;
  const displayHips = calorieInputs.hipsCm;
  const displayGender = calorieInputs.gender as 'male' | 'female';
  const displayAge = calorieInputs.age;

  const activityMultiplier = ACTIVITY_MULTIPLIERS[activityLevel] || 1.2;

  const rawManualGoal = summaryData?.goals?.calories || 2000;

  // Offset uses user's actual activity multiplier to match goalService server calculations
  const baselineMaintenance =
    bmr > 0 ? Math.round(bmr * activityMultiplier) : 0;
  const calorieGoalOffset = bmr > 0 ? rawManualGoal - baselineMaintenance : 0;

  let adjustedManualGoal = rawManualGoal;
  if (calorieGoalAdjustmentMode === 'adaptive' && adaptiveTdeeData && bmr > 0) {
    // Mirrors goalService: hold the estimated baseline until the measured estimate
    // is settled, so the diary matches the goal the server actually saves.
    const adaptiveBaseline = isAdaptiveTdeeMature(
      adaptiveTdeeData.tdee,
      adaptiveTdeeData.isFallback,
      adaptiveTdeeData.daysOfData
    )
      ? adaptiveTdeeData.tdee
      : Math.round(bmr * activityMultiplier);
    const adaptiveGoal = Math.round(adaptiveBaseline + calorieGoalOffset);
    const adaptiveGoalFloor = resolveCalorieSafetyFloor(
      calorieSafetyFloorMode,
      calorieSafetyFloorValue,
      DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR
    );
    adjustedManualGoal =
      adaptiveGoalFloor === null
        ? adaptiveGoal
        : Math.max(adaptiveGoalFloor, adaptiveGoal);
  }

  const activitySeparated = isAdaptiveActivitySeparated(
    calorieGoalAdjustmentMode,
    goalModeCalculationMethod,
    adaptiveActivitySeparate
  );
  const previewResult = computeCalorieTarget({
    goalMode,
    calculationMethod: goalModeCalculationMethod,
    customPercentage: goalModeCustomPercentage,
    weeklyChangeKg: goalModeWeeklyChangeKg,
    bmr,
    activityLevelMultiplier: activityMultiplier,
    adaptiveTdee: getAdaptiveTdeeForGoal(adaptiveTdeeData, activitySeparated),
    adaptiveTdeeFallback: adaptiveTdeeData ? adaptiveTdeeData.isFallback : true,
    adaptiveTdeeDaysOfData: adaptiveTdeeData
      ? (adaptiveTdeeData.daysOfData ?? 0)
      : 0,
    weightKg: displayWeight || 70,
    heightCm: displayHeight || 170,
    age: displayAge,
    gender: displayGender,
    bodyFatPercentage: displayBodyFat,
    bmrAlgorithm,
    currentGoalCalories: adjustedManualGoal,
    calculateBmrFn: calculateBmr,
    calorieSafetyFloorMode,
    calorieSafetyFloorValue,
    measuredBmr: bmrSource === 'measured' ? bmr : undefined,
  });

  debug(loggingLevel, 'DailyProgress: Calculated values', {
    date: selectedDate,
    raw: { eatenCalories, totalCaloriesBurned, netCalories },
    display,
  });

  const daysOfCalorieLogs = adaptiveTdeeData?.daysOfData ?? 0;

  // "High day +250" / "Low day −180" when calorie cycling moved this day (#2327).
  const cycling = summaryData?.calorieCycling;
  const cyclingAmount =
    cycling?.status === 'active' && cycling.delta !== 0
      ? Math.round(convertEnergy(Math.abs(cycling.delta), 'kcal', energyUnit))
      : 0;
  const cyclingLabel = !cyclingAmount
    ? null
    : cycling?.dayType === 'high'
      ? t('diary.calorieCycling.highDay', 'High day +{{amount}}', {
          amount: cyclingAmount,
        })
      : t('diary.calorieCycling.lowDay', 'Low day −{{amount}}', {
          amount: cyclingAmount,
        });

  // "+222 kcal from your workouts" when Workout refuel raised this day's goal.
  const workoutRefuel = summaryData?.workoutRefuel;
  const refuelLabel = workoutRefuel
    ? t(
        'diary.workoutRefuel.added',
        '+{{amount}} {{unit}} from your workouts',
        {
          amount: Math.round(
            convertEnergy(workoutRefuel.addedKcal, 'kcal', energyUnit)
          ),
          unit: getEnergyUnitString(energyUnit),
        }
      )
    : null;

  // "+500 kcal breastfeeding" when the day has the extra (#1929).
  const breastfeeding = summaryData?.breastfeeding;
  const breastfeedingLabel =
    breastfeeding?.status === 'added' && breastfeeding.addedKcal > 0
      ? t('diary.breastfeeding.added', '+{{amount}} {{unit}} breastfeeding', {
          amount: Math.round(
            convertEnergy(breastfeeding.addedKcal, 'kcal', energyUnit)
          ),
          unit: getEnergyUnitString(energyUnit),
        })
      : breastfeeding?.status === 'included_in_measured'
        ? t(
            'diary.breastfeeding.included',
            'Breastfeeding: included in measured expenditure'
          )
        : null;

  const targetFallbackNotice = getTargetFallbackNotice(t, {
    adaptiveTdeeData,
    fallbackVal: Math.round(
      convertEnergy(bmr * activityMultiplier, 'kcal', energyUnit)
    ),
    unitStr: getEnergyUnitString(energyUnit),
    daysOfCalorieLogs,
  });

  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center space-x-2 text-base">
            <Target className="w-4 h-4 text-green-500" />
            <span className="dark:text-slate-300">
              {t('exercise.dailyProgress.dailyEnergyGoal', 'Daily Energy Goal')}
            </span>
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent className="pb-4">
        <div className="space-y-4">
          {/* Energy Circle */}
          <EnergyCircle
            remaining={effectiveRemaining}
            progress={effectiveProgress}
            unit={energyUnit}
            targetBand={
              goalTypePreferences?.['calories']?.goalType === 'target' &&
              goalTypePreferences['calories'].targetMin !== undefined &&
              goalTypePreferences['calories'].targetMax !== undefined
                ? {
                    min: Math.round(
                      convertEnergy(
                        goalTypePreferences['calories'].targetMin,
                        'kcal',
                        energyUnit
                      )
                    ),
                    max: Math.round(
                      convertEnergy(
                        goalTypePreferences['calories'].targetMax,
                        'kcal',
                        energyUnit
                      )
                    ),
                    eaten: display.eaten,
                  }
                : undefined
            }
          />
          {calorieBalance.maintenance && (
            <MaintenanceLine maintenance={calorieBalance.maintenance} />
          )}
          {/* Energy Breakdown */}
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            {/* Eaten */}
            <div className="space-y-1 min-w-0">
              <div className="flex items-center justify-center text-lg font-bold text-green-600 whitespace-nowrap">
                <Utensils className="w-4 h-4 mr-1 shrink-0" />
                <span>{display.eaten}</span>
              </div>
              <div className="text-xs text-gray-500 whitespace-nowrap">
                {t(
                  'exercise.dailyProgress.eaten2',
                  '{{energyUnitString}} eaten',
                  { energyUnitString: getEnergyUnitString(energyUnit) }
                )}
              </div>
            </div>

            {/* Burned (with Tooltip) */}
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="space-y-1 cursor-help min-w-0">
                    <div className="flex items-center justify-center text-lg font-bold text-orange-600 whitespace-nowrap">
                      <Flame className="w-4 h-4 mr-1 shrink-0" />
                      <span>{display.burnedTotal}</span>
                    </div>
                    <div className="text-xs text-gray-500 whitespace-nowrap">
                      {t(
                        'exercise.dailyProgress.burned2',
                        '{{energyUnitString}} burned',
                        { energyUnitString: getEnergyUnitString(energyUnit) }
                      )}
                    </div>
                  </div>
                </TooltipTrigger>
                <TooltipContent className="bg-black text-white text-xs p-2 rounded-md">
                  <p>
                    {t(
                      'exercise.dailyProgress.burnedEnergyBreakdown',
                      'Burned Energy Breakdown:'
                    )}
                  </p>

                  {exerciseSource === 'logged' && (
                    <p>
                      {t(
                        'exercise.dailyProgress.otherExerciseCalories',
                        'Other Exercise: {{exerciseCalories}} {{energyUnit}}',
                        {
                          exerciseCalories: display.exerciseOther,
                          energyUnit: getEnergyUnitString(energyUnit),
                        }
                      )}
                    </p>
                  )}

                  {exerciseSource === 'active' && (
                    <p>
                      {t(
                        'exercise.dailyProgress.activeCalories',
                        'Active Calories: {{activeCaloriesFromExercise}} {{energyUnit}}',
                        {
                          activeCaloriesFromExercise: display.exerciseActive,
                          energyUnit: getEnergyUnitString(energyUnit),
                        }
                      )}
                    </p>
                  )}

                  {exerciseSource === 'steps' && (
                    <p>
                      {t(
                        'exercise.dailyProgress.stepsCalories',
                        'Steps: {{dailySteps}} = {{stepsCalories}} {{energyUnit}}',
                        {
                          dailySteps: backgroundSteps.toLocaleString(),
                          stepsCalories: display.steps,
                          energyUnit: getEnergyUnitString(energyUnit),
                        }
                      )}
                    </p>
                  )}

                  {!!bmr && (
                    <p>
                      {t(
                        bmrSource === 'measured'
                          ? 'exercise.dailyProgress.bmrMeasured'
                          : 'exercise.dailyProgress.bmrAlgorithm',
                        bmrSource === 'measured'
                          ? 'BMR: {{bmr}} {{energyUnit}} (Measured)'
                          : 'BMR: {{bmr}} {{energyUnit}} (Algorithm)',
                        {
                          bmr: display.bmr,
                          energyUnit: getEnergyUnitString(energyUnit),
                        }
                      )}
                    </p>
                  )}

                  <p>
                    {t(
                      'exercise.dailyProgress.totalCaloriesBurned',
                      'Total: {{totalCaloriesBurned}} {{energyUnit}}',
                      {
                        totalCaloriesBurned: display.burnedTotal,
                        energyUnit: getEnergyUnitString(energyUnit),
                      }
                    )}
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>

            {/* Goal */}
            <div className="space-y-1 min-w-0">
              <div
                className={`flex items-center justify-center font-bold dark:text-slate-400 text-gray-900 whitespace-nowrap ${
                  isTargetBand ? 'text-[14px] sm:text-[15px]' : 'text-lg'
                }`}
              >
                <Flag className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-0.5 sm:mr-1 shrink-0" />
                <span data-testid="daily-progress-goal">
                  {isTargetBand
                    ? `${targetMinConverted}–${targetMaxConverted}`
                    : showEffectiveGoal
                      ? display.goal + display.exerciseCredited
                      : display.goal}
                </span>
              </div>
              <div className="text-xs dark:text-slate-400 text-gray-500 whitespace-nowrap">
                {t(
                  'exercise.dailyProgress.goal2',
                  '{{energyUnitString}} goal',
                  { energyUnitString: getEnergyUnitString(energyUnit) }
                )}
              </div>
              {!isTargetBand && showEffectiveGoal && (
                <div
                  className="text-[10px] dark:text-slate-500 text-gray-400 whitespace-nowrap"
                  data-testid="daily-progress-goal-breakdown"
                >
                  {t(
                    'exercise.dailyProgress.goalWithBurned',
                    '{{base}} + {{burned}} burned',
                    {
                      base: display.goal,
                      burned: display.exerciseCredited,
                    }
                  )}
                </div>
              )}
              {cyclingLabel && (
                <Badge
                  variant="secondary"
                  className="text-[10px] px-1.5 py-0 whitespace-nowrap"
                  data-testid="calorie-cycling-badge"
                >
                  {cyclingLabel}
                </Badge>
              )}
              {refuelLabel && (
                <div
                  className="text-[10px] dark:text-slate-500 text-gray-400"
                  data-testid="workout-refuel-badge"
                >
                  {refuelLabel}
                </div>
              )}
              {breastfeedingLabel && (
                <div
                  className="text-[10px] dark:text-slate-500 text-gray-400"
                  data-testid="breastfeeding-badge"
                >
                  {breastfeedingLabel}
                </div>
              )}
            </div>
          </div>

          {summaryData?.weeklyCalorieBudget && (
            <WeeklyCalorieBudgetSummary
              budget={summaryData.weeklyCalorieBudget}
              eatenToday={eatenCalories}
            />
          )}

          {/* Detailed Burned Breakdown (Visible if data present) */}
          {!!(exerciseSource !== 'none' || bmr) && (
            <div className="text-center p-2 bg-blue-50 rounded-lg space-y-1">
              <div className="text-sm font-medium text-blue-700">
                {t(
                  'exercise.dailyProgress.energyBurnedBreakdownTitle',
                  'Energy Burned Breakdown'
                )}
              </div>

              {exerciseSource === 'logged' && (
                <div className="text-xs text-blue-600">
                  {t(
                    'exercise.dailyProgress.otherExerciseCalories',
                    'Other Exercise: {{exerciseCalories}} {{energyUnit}}',
                    {
                      exerciseCalories: display.exerciseOther,
                      energyUnit: getEnergyUnitString(energyUnit),
                    }
                  )}
                </div>
              )}

              {exerciseSource === 'active' && (
                <div className="text-xs text-blue-600">
                  {t(
                    'exercise.dailyProgress.activeCalories',
                    'Active Calories: {{activeCaloriesFromExercise}} {{energyUnit}}',
                    {
                      activeCaloriesFromExercise: display.exerciseActive,
                      energyUnit: getEnergyUnitString(energyUnit),
                    }
                  )}
                </div>
              )}

              {exerciseSource === 'steps' && (
                <div className="text-xs text-blue-600 flex items-center justify-center gap-1">
                  <Zap className="w-3 h-3" />
                  {t(
                    'exercise.dailyProgress.stepsCalories',
                    'Steps: {{dailySteps}} = {{stepsCalories}} {{energyUnit}}',
                    {
                      dailySteps: backgroundSteps.toLocaleString(),
                      stepsCalories: display.steps,
                      energyUnit: getEnergyUnitString(energyUnit),
                    }
                  )}
                </div>
              )}

              {!!bmr && (
                <div className="text-xs text-blue-600">
                  {t(
                    bmrSource === 'measured'
                      ? 'exercise.dailyProgress.bmrMeasured'
                      : 'exercise.dailyProgress.bmrAlgorithm',
                    bmrSource === 'measured'
                      ? 'BMR: {{bmr}} {{energyUnit}} (Measured)'
                      : 'BMR: {{bmr}} {{energyUnit}} (Algorithm)',
                    {
                      bmr: display.bmr,
                      energyUnit: getEnergyUnitString(energyUnit),
                    }
                  )}
                </div>
              )}
            </div>
          )}

          {/* Profile Setup Warning Alert (Visible if BMR is 0) */}
          {bmr === 0 && (
            <Alert variant="destructive" className="bg-red-50 border-red-200">
              <AlertCircle className="h-4 w-4 text-red-600" />
              <AlertTitle className="text-red-800 font-bold mb-1">
                {t(
                  'exercise.dailyProgress.profileIncompleteTitle',
                  'Profile Incomplete'
                )}
              </AlertTitle>
              <AlertDescription className="text-red-700 text-xs leading-relaxed flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-y-1 sm:gap-x-1">
                <span>
                  {isLeanMassBmr
                    ? t(
                        'exercise.dailyProgress.katchCunninghamMissingDesc',
                        'Weight and Body Fat Percentage are missing. Calorie goals may be inaccurate.'
                      )
                    : t(
                        'exercise.dailyProgress.profileIncompleteDesc',
                        'Weight, Height, and Age are missing. Calorie goals may be inaccurate.'
                      )}
                </span>
                {/* Check-In is where measurements go; no link once it is hidden. */}
                {!(isLeanMassBmr && hiddenWebTabs.has('checkin')) && (
                  <Button
                    variant="link"
                    size="sm"
                    className="p-0 h-auto text-red-800 font-bold underline decoration-2 underline-offset-2 whitespace-normal text-left justify-start"
                    onClick={() =>
                      isLeanMassBmr
                        ? navigate('/checkin')
                        : navigate('/settings?section=profile-information')
                    }
                  >
                    {isLeanMassBmr
                      ? t(
                          'exercise.dailyProgress.enterMeasurements',
                          'Enter Measurements'
                        )
                      : t(
                          'exercise.dailyProgress.updateProfile',
                          'Update Profile'
                        )}
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* Formula Bar */}
          {calorieGoalAdjustmentMode === 'adaptive' && adaptiveTdeeData && (
            <div className="p-3 bg-green-50 dark:bg-slate-700 rounded-lg space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <Activity className="w-3 h-3 text-green-500 shrink-0" />
                  <span className="text-xs font-medium text-green-700 dark:text-green-400">
                    {t('exercise.dailyProgress.adaptiveTdee', 'Adaptive TDEE')}
                  </span>
                </div>
                <div
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    adaptiveTdeeData.confidence === 'HIGH'
                      ? 'bg-green-200 text-green-800'
                      : adaptiveTdeeData.confidence === 'MEDIUM'
                        ? 'bg-yellow-200 text-yellow-800'
                        : 'bg-red-200 text-red-800'
                  }`}
                >
                  {t(
                    `exercise.dailyProgress.confidence.${adaptiveTdeeData.confidence.toLowerCase()}`,
                    adaptiveTdeeData.confidence
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="flex flex-col">
                  <span className="text-gray-500 dark:text-slate-400">
                    {t('exercise.dailyProgress.weightTrend', 'Weight Trend')}
                  </span>
                  <span className="font-semibold text-gray-800 dark:text-slate-200">
                    {adaptiveTdeeData.weightTrend
                      ? formatWeight(adaptiveTdeeData.weightTrend, weightUnit)
                      : t('common.calculating', 'Calculating...')}
                  </span>
                </div>
                <div className="flex flex-col">
                  <span className="text-gray-500 dark:text-slate-400">
                    {t('exercise.dailyProgress.dataPoints', 'Data Points')}
                  </span>
                  <span className="font-semibold text-gray-800 dark:text-slate-200">
                    {t('exercise.dailyProgress.days2', '{{daysOfData}} days', {
                      daysOfData: adaptiveTdeeData.daysOfData || 0,
                    })}
                  </span>
                </div>
              </div>

              <div className="pt-1 border-t border-green-200 dark:border-slate-600 flex justify-between items-center">
                <span className="text-[10px] text-gray-500 dark:text-slate-400">
                  {t('exercise.dailyProgress.expenditure', 'Expenditure')}
                </span>
                <span className="text-[11px] font-bold text-green-700 dark:text-green-400">
                  {Math.round(
                    convertEnergy(adaptiveTdeeData.tdee, 'kcal', energyUnit)
                  )}{' '}
                  {getEnergyUnitString(energyUnit)}
                </span>
              </div>

              {adaptiveTdeeData.isFallback && (
                <div className="flex items-start gap-1 mt-1 p-1.5 bg-yellow-100 dark:bg-yellow-900/30 rounded border border-yellow-200 dark:border-yellow-800">
                  <Info className="w-3 h-3 text-yellow-600 dark:text-yellow-400 shrink-0 mt-0.5" />
                  <span className="text-[10px] text-yellow-700 dark:text-yellow-300">
                    {t(
                      'exercise.dailyProgress.fallbackReason',
                      'Using estimation: {{reason}}',
                      { reason: adaptiveTdeeData.fallbackReason }
                    )}
                  </span>
                </div>
              )}

              {!adaptiveTdeeData.isFallback &&
                (adaptiveTdeeData.daysOfData ?? 0) <
                  ADAPTIVE_TDEE_GOAL_MIN_DAYS && (
                  <div className="flex items-start gap-1 mt-1 p-1.5 bg-blue-100 dark:bg-blue-900/30 rounded border border-blue-200 dark:border-blue-800">
                    <Info className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                    <span className="text-[10px] text-blue-700 dark:text-blue-300">
                      {targetFallbackNotice}
                    </span>
                  </div>
                )}
            </div>
          )}

          {calorieGoalAdjustmentMode === 'tdee' && tdeeProjection ? (
            /* Device Projection: the projected burn is the TDEE baseline, and
                Goal Mode is applied directly to it. */
            <div className="p-3 bg-orange-50 dark:bg-slate-700 rounded-lg space-y-1">
              <div className="flex items-center gap-1 mb-2">
                <Activity className="w-3 h-3 text-orange-400 shrink-0" />
                <span className="text-xs font-medium text-orange-600 dark:text-orange-400">
                  {t('exercise.dailyProgress.dailyBurn', 'Device Projection')}
                </span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-gray-500 dark:text-slate-400">
                  {t('exercise.dailyProgress.projectedBurn', 'Projected TDEE')}
                </span>
                <span className="font-semibold text-gray-800 dark:text-slate-200">
                  {display.projectedBurn} {getEnergyUnitString(energyUnit)}
                </span>
              </div>
              {tdeeProjection.dayInProgress && (
                <DayInProgressBreakdown burn={tdeeProjection.dayInProgress} />
              )}
              <div className="flex justify-between text-xs">
                <span className="text-gray-500 dark:text-slate-400">
                  {t(
                    'exercise.dailyProgress.goalModeTarget',
                    'Goal Mode Target'
                  )}
                </span>
                <span className="font-semibold text-orange-600">
                  {display.projectedTarget} {getEnergyUnitString(energyUnit)}
                </span>
              </div>
              {/* A day in progress names its sources in the breakdown. */}
              {!tdeeProjection.dayInProgress && (
                <div className="border-t border-orange-200 dark:border-slate-600 pt-1 text-[10px] text-gray-500 dark:text-slate-400">
                  {tdeeProjection.source === 'health_connect_total'
                    ? t(
                        'exercise.dailyProgress.healthConnectProjectionSource',
                        'Device total calories'
                      )
                    : tdeeProjection.source === 'active_plus_bmr'
                      ? t(
                          'exercise.dailyProgress.fallbackProjectionSource',
                          'BMR + active calories fallback'
                        )
                      : t(
                          'exercise.dailyProgress.legacyProjectionSource',
                          'Device projection'
                        )}
                </div>
              )}
            </div>
          ) : (
            /* Dynamic / Fixed / Percentage modes: original Net Energy box */
            <div className="text-center p-2 dark:bg-slate-300 bg-gray-50 rounded-lg">
              <div className="text-sm font-medium dark:text-black text-gray-700">
                {t(
                  'exercise.dailyProgress.netEnergy',
                  'Net Energy: {{netCalories}}',
                  {
                    netCalories: display.net,
                    energyUnit: getEnergyUnitString(energyUnit),
                  }
                )}
              </div>
              <div className="text-xs dark:text-black text-gray-600">
                {t(
                  'exercise.dailyProgress.netEnergyBreakdown',
                  '{{dailyIntakeCalories}} eaten - {{finalTotalCaloriesBurned}} burned',
                  {
                    dailyIntakeCalories: display.eaten,
                    finalTotalCaloriesBurned: display.burnedTotal,
                    energyUnit: getEnergyUnitString(energyUnit),
                  }
                )}
              </div>
            </div>
          )}

          {/* Rough daily fat-loss estimate (#1992) */}
          {fatLossEstimate && (
            <div
              className="text-center p-2 bg-emerald-50 dark:bg-slate-700 rounded-lg space-y-0.5"
              data-testid="daily-fat-loss-estimate"
            >
              <div className="flex items-center justify-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                <span>
                  {fatLossEstimate.deficitKcal >= 0
                    ? t(
                        'exercise.dailyProgress.deficitEstimate',
                        'Estimated deficit: {{deficit}} {{energyUnit}} · ≈ {{grams}} g body fat',
                        {
                          deficit: Math.round(
                            convertEnergy(
                              fatLossEstimate.deficitKcal,
                              'kcal',
                              energyUnit
                            )
                          ),
                          energyUnit: getEnergyUnitString(energyUnit),
                          grams: fatLossEstimate.fatChangeGrams,
                        }
                      )
                    : t(
                        'exercise.dailyProgress.surplusEstimate',
                        'Estimated surplus: {{surplus}} {{energyUnit}}',
                        {
                          surplus: Math.round(
                            convertEnergy(
                              Math.abs(fatLossEstimate.deficitKcal),
                              'kcal',
                              energyUnit
                            )
                          ),
                          energyUnit: getEnergyUnitString(energyUnit),
                        }
                      )}
                </span>
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center cursor-help"
                      aria-label={t(
                        'exercise.dailyProgress.deficitEstimateInfoLabel',
                        'About this estimate'
                      )}
                      data-testid="daily-fat-loss-estimate-info"
                    >
                      <Info className="w-3.5 h-3.5" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-64 text-xs leading-relaxed">
                    {fatLossEstimate.isPartialDay
                      ? t(
                          'exercise.dailyProgress.deficitEstimateTodayNote',
                          'Includes resting burn. Full-day estimate if you eat nothing more today. Rough estimate using {{kcalPerKg}} kcal per kg. Not medical advice.',
                          {
                            kcalPerKg:
                              fatLossEstimate.kcalPerKg.toLocaleString(),
                          }
                        )
                      : t(
                          'exercise.dailyProgress.deficitEstimateNote',
                          'Includes resting burn. Rough estimate using {{kcalPerKg}} kcal per kg. Not medical advice.',
                          {
                            kcalPerKg:
                              fatLossEstimate.kcalPerKg.toLocaleString(),
                          }
                        )}
                  </PopoverContent>
                </Popover>
              </div>
            </div>
          )}

          {/* Progress Bar */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span>
                {t('exercise.dailyProgress.dailyProgress', 'Daily Progress')}
              </span>
              <span>{Math.round(effectiveProgress)}%</span>
            </div>
            <Progress value={effectiveProgress} className="h-2" />
          </div>

          {/* Calorie Math Breakdown Dropdown */}
          <div className="pt-3 border-t border-border/40 space-y-2.5">
            <CalorieTargetBreakdown
              adaptiveActivitySeparate={adaptiveActivitySeparate}
              asDialog
              previewResult={previewResult}
              adaptiveTdeeData={adaptiveTdeeData}
              bmrAlgorithm={bmrAlgorithm}
              bodyFatAlgorithm={bodyFatAlgorithm}
              displayWeight={displayWeight}
              displayHeight={displayHeight}
              displayAge={displayAge}
              displayGender={displayGender}
              displayBodyFat={displayBodyFat}
              displayWaist={displayWaist ?? undefined}
              displayNeck={displayNeck ?? undefined}
              displayHips={displayHips ?? undefined}
              goalMode={goalMode}
              goalModeCalculationMethod={goalModeCalculationMethod}
              goalModeCustomPercentage={goalModeCustomPercentage}
              goalModeWeeklyChangeKg={goalModeWeeklyChangeKg}
              calorieGoalAdjustmentMode={calorieGoalAdjustmentMode}
              rawManualGoal={rawManualGoal}
              adjustedManualGoal={adjustedManualGoal}
              activityMultiplier={activityMultiplier}
              bmrSource={bmrSource}
              calorieCycling={summaryData?.calorieCycling}
              weeklyBudget={summaryData?.weeklyCalorieBudget}
              breastfeeding={summaryData?.breastfeeding}
              workoutRefuel={workoutRefuel}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

export default DailyProgress;
