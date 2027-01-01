import { useState } from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import { BmrAlgorithm } from '@/services/bmrService';
import { BodyFatAlgorithm } from '@/services/bodyCompositionService';

import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import {
  Save,
  Flame,
  UtensilsCrossed,
  Target,
  Sparkles,
  Percent,
  Brain,
  Activity,
  Lock,
  Watch,
  TrendingDown,
  ShieldAlert,
  Info,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { toast } from '@/hooks/use-toast';
import { usePreferences } from '@/contexts/PreferencesContext';
import type { ActivityLevel } from '@/contexts/PreferencesContext';
import { error as logError } from '@/utils/logging';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import { Trans, useTranslation } from 'react-i18next';
import {
  FatBreakdownAlgorithm,
  MineralCalculationAlgorithm,
  VitaminCalculationAlgorithm,
  SugarCalculationAlgorithm,
  AddedSugarAlgorithm,
  FatBreakdownAlgorithmLabels,
  MineralCalculationAlgorithmLabels,
  VitaminCalculationAlgorithmLabels,
  SugarCalculationAlgorithmLabels,
  AddedSugarAlgorithmLabels,
} from '@workspace/shared';
import {
  useDiaryInvalidation,
  useDailyProgressInvalidation,
} from '@/hooks/useInvalidateKeys';
import { useAuth } from '@/hooks/useAuth';
import { useChildAccounts } from '@/hooks/Account/useAccount';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import {
  useCalculatedBMR,
  useAdaptiveTdee,
  useMostRecentBodyFatQuery,
} from '@/hooks/Diary/useDailyProgress';
import { useDiaryGoals } from '@/hooks/Diary/useFoodEntries';
import { useMostRecentMeasurement } from '@/hooks/CheckIn/useCheckIn';
import { CalorieTargetBreakdown } from '@/components/CalorieTargetBreakdown';
import { AdaptiveEstimateEducation } from '@/components/CalorieTargetBreakdown/AdaptiveEstimateEducation';
import { WeeklyWeightGoalInput } from '@/components/WeeklyWeightGoalInput';
import { getAdaptiveTdeeForGoal } from '@/utils/adaptiveTdee';
import { formatWeeklyGoalRateWithUnit } from '@/utils/weeklyWeightGoal';
import {
  getBmrAlgorithmLabel,
  getBodyFatAlgorithmLabel,
} from '@/utils/calculationLabels';
import {
  computeCalorieTarget,
  isAdaptiveTdeeMature,
  todayInZone,
  ACTIVITY_MULTIPLIERS,
  getGoalModeAdjustment,
  MAX_GOAL_MODE_PERCENTAGE,
  GoalMode,
  GoalModeCalculationMethod,
  calculateBmr,
  calculateAge,
  CalorieGoalAdjustmentMode,
  CalorieSafetyFloorMode,
  MIN_CALORIE_SAFETY_FLOOR,
  MAX_CALORIE_SAFETY_FLOOR,
  resolveCalorieSafetyFloor,
  DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
  shouldShowCalorieSafetyWarning,
  normalizeCalorieGoalAdjustmentMode,
  isAdaptiveEarnBackSuppressed,
  isAdaptiveActivitySeparated,
  ADAPTIVE_TDEE_GOAL_MIN_DAYS,
  ADAPTIVE_TDEE_CLAMP_KCAL,
  ENERGY_DENSITY_KCAL_PER_KG,
  getClinicalCalorieMinimum,
  getRecommendedCalorieSafetyFloor,
  isCalorieCyclingAvailable,
  CALORIE_CYCLING_DEFAULT_OFFSETS,
  calorieCyclingPattern,
  cycleDayTarget,
  cycleWeekTargets,
  weeklyGoalPlanInForce,
  type CalorieCyclingMode,
  addMonths,
  lactationEnergy,
  isMeasuredExpenditureGoal,
  CALORIE_CALCULATION_CONSTANTS,
  isValidExerciseMacroSplit,
  DEFAULT_EXERCISE_MACRO_SPLIT,
  BREASTFEEDING_KCAL_OVERRIDE_MAX,
  type BreastfeedingMode,
  type ExerciseMacroSplitMode,
  type CalorieBurnDedupMode,
  exerciseMacroSplitStatus,
} from '@workspace/shared';
import { ExerciseMacroSplitSettings } from '@/components/ExerciseMacroSplitSettings';
import { BreastfeedingSettings } from '@/components/BreastfeedingSettings';
import { WorkoutRefuelSettings } from './WorkoutRefuelSettings';
import { parseExerciseMacroSplit } from '@/utils/exerciseMacroSplit';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { CalorieCyclingSettings } from '@/components/CalorieCyclingSettings';
import { WeeklyCalorieBudgetSettings } from '@/components/WeeklyCalorieBudgetSettings';
import { isCalorieCyclingPatternUseful } from '@/utils/calorieCycling';
import { useDietPhases, useWeeklyGoalPlans } from '@/hooks/Goals/useGoals';

/** The Daily Calorie Goal Adjustment choices shown as cards. */
const ADJUSTMENT_MODE_CARDS: {
  mode: CalorieGoalAdjustmentMode;
  icon: typeof Brain;
  titleKey: string;
  title: string;
  summaryKey: string;
  summary: string;
}[] = [
  {
    mode: 'adaptive',
    icon: Brain,
    titleKey: 'settings.calorieGoalAdjustment.cardAdaptive',
    title: 'Adaptive',
    summaryKey: 'settings.calorieGoalAdjustment.cardAdaptiveSummary',
    summary: 'Learns from your intake and weight trend',
  },
  {
    mode: 'dynamic',
    icon: Activity,
    titleKey: 'settings.calorieGoalAdjustment.cardDynamic',
    title: 'Dynamic',
    summaryKey: 'settings.calorieGoalAdjustment.cardDynamicSummary',
    summary: 'Adds your daily activity to your goal',
  },
  {
    mode: 'fixed',
    icon: Lock,
    titleKey: 'settings.calorieGoalAdjustment.cardFixed',
    title: 'Fixed',
    summaryKey: 'settings.calorieGoalAdjustment.cardFixedSummary',
    summary: 'The same target whatever you do',
  },
  {
    mode: 'percentage',
    icon: Percent,
    titleKey: 'settings.calorieGoalAdjustment.cardPercentage',
    title: 'Percentage earn-back',
    summaryKey: 'settings.calorieGoalAdjustment.cardPercentageSummary',
    summary: 'Adds back part of your exercise calories',
  },
  {
    mode: 'tdee',
    icon: Watch,
    titleKey: 'settings.calorieGoalAdjustment.cardDevice',
    title: 'Device projection',
    summaryKey: 'settings.calorieGoalAdjustment.cardDeviceSummary',
    summary: "Builds today's burn from your device's figures",
  },
];

/**
 * This screen offers cards for five of the six adjustment modes. `smart` has no
 * item of its own and behaves identically to `tdee` in `computeCaloriesRemaining`, so it
 * is presented as `tdee` rather than leaving no card selected and the
 * explanation falling through to the `fixed` copy. Mirrors the same normalisation mobile
 * already does in CalorieSettingsScreen.
 */
const toSelectableMode = normalizeCalorieGoalAdjustmentMode;

// Sunday first, matching `Date.getDay()` and the stored cycling offsets.
const CYCLING_WEEKDAYS = [
  { key: 'sunday', name: 'Sunday' },
  { key: 'monday', name: 'Monday' },
  { key: 'tuesday', name: 'Tuesday' },
  { key: 'wednesday', name: 'Wednesday' },
  { key: 'thursday', name: 'Thursday' },
  { key: 'friday', name: 'Friday' },
  { key: 'saturday', name: 'Saturday' },
] as const;

const CalculationSettings = () => {
  const { t, i18n } = useTranslation();
  // The server keeps the standard floor for a child account.
  const isChild = useChildAccounts().data?.isChild === true;
  const invalidateDiary = useDiaryInvalidation();
  const {
    energyUnit,
    setEnergyUnit,
    bmrAlgorithm: contextBmrAlgorithm,
    bodyFatAlgorithm: contextBodyFatAlgorithm,
    includeBmrInNetCalories: contextIncludeBmrInNetCalories,
    useExternalBmr: contextUseExternalBmr,
    showNetCarbs: contextShowNetCarbs,
    fatBreakdownAlgorithm: contextFatBreakdownAlgorithm,
    mineralCalculationAlgorithm: contextMineralCalculationAlgorithm,
    vitaminCalculationAlgorithm: contextVitaminCalculationAlgorithm,
    sugarCalculationAlgorithm: contextSugarCalculationAlgorithm,
    addedSugarAlgorithm: contextAddedSugarAlgorithm,
    saveAllPreferences,
    calorieGoalAdjustmentMode: contextCalorieGoalAdjustmentMode,
    exerciseCaloriePercentage: contextExerciseCaloriePercentage,
    tdeeAllowNegativeAdjustment: contextTdeeAllowNegativeAdjustment,
    activityLevel: contextActivityLevel,
    goalMode: contextGoalMode,
    goalModeCalculationMethod: contextGoalModeCalculationMethod,
    adaptiveActivitySeparate: contextAdaptiveActivitySeparate,
    adjustMacrosWithExercise: contextAdjustMacrosWithExercise,
    autoUpdateMacrosWithWeighIn: contextAutoUpdateMacrosWithWeighIn,
    goalModeCustomPercentage: contextGoalModeCustomPercentage,
    goalModeWeeklyChangeKg: contextGoalModeWeeklyChangeKg,
    calorieSafetyFloorMode: contextCalorieSafetyFloorMode,
    calorieSafetyFloorValue: contextCalorieSafetyFloorValue,
    calorieCyclingMode: contextCalorieCyclingMode,
    calorieCyclingOffsets: contextCalorieCyclingOffsets,
    weeklyCalorieBudgetEnabled: contextWeeklyCalorieBudgetEnabled,
    weeklyCalorieBudgetMaxShiftPercent:
      contextWeeklyCalorieBudgetMaxShiftPercent,
    exerciseMacroSplitMode: contextExerciseMacroSplitMode,
    exerciseMacroSplit: contextExerciseMacroSplit,
    calorieBurnDedupMode: contextCalorieBurnDedupMode,
    workoutRefuelPercentage: contextWorkoutRefuelPercentage,
    breastfeedingMode: contextBreastfeedingMode,
    breastfeedingBabyBirthDate: contextBreastfeedingBabyBirthDate,
    breastfeedingKcalOverride: contextBreastfeedingKcalOverride,
    firstDayOfWeek,
    weightUnit,
    timezone,
    convertWeight,
    convertEnergy,
    getEnergyUnitString,
    loggingLevel,
  } = usePreferences();

  const invalidateDailyProgress = useDailyProgressInvalidation();
  const [calorieGoalAdjustmentMode, setCalorieGoalAdjustmentMode] =
    useState<CalorieGoalAdjustmentMode>(
      toSelectableMode(contextCalorieGoalAdjustmentMode)
    );
  const [exerciseCaloriePercentage, setExerciseCaloriePercentage] =
    useState<number>(contextExerciseCaloriePercentage ?? 100);
  const [tdeeAllowNegativeAdjustment, setTdeeAllowNegativeAdjustment] =
    useState<boolean>(contextTdeeAllowNegativeAdjustment ?? false);
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(
    contextActivityLevel || 'not_much'
  );
  const [goalMode, setGoalMode] = useState<GoalMode>(
    contextGoalMode || 'maintain'
  );
  const [goalModeCalculationMethod, setGoalModeCalculationMethod] =
    useState<GoalModeCalculationMethod>(
      contextGoalModeCalculationMethod || 'manual'
    );
  const [adjustMacrosWithExercise, setAdjustMacrosWithExercise] = useState(
    contextAdjustMacrosWithExercise ?? false
  );
  // An older server or a partial preference load may not have these yet.
  const savedSplitMode: ExerciseMacroSplitMode =
    contextExerciseMacroSplitMode ?? 'goal';
  const savedSplit = contextExerciseMacroSplit ?? DEFAULT_EXERCISE_MACRO_SPLIT;
  const [exerciseMacroSplitMode, setExerciseMacroSplitMode] =
    useState(savedSplitMode);
  const savedCalorieBurnDedupMode: CalorieBurnDedupMode =
    contextCalorieBurnDedupMode ?? 'off';
  const [calorieBurnDedupMode, setCalorieBurnDedupMode] =
    useState<CalorieBurnDedupMode>(savedCalorieBurnDedupMode);
  useOnChange([savedCalorieBurnDedupMode], () => {
    setCalorieBurnDedupMode(savedCalorieBurnDedupMode);
  });
  const savedWorkoutRefuel = contextWorkoutRefuelPercentage ?? 0;
  const [workoutRefuelPercentage, setWorkoutRefuelPercentage] =
    useState(savedWorkoutRefuel);
  useOnChange([savedWorkoutRefuel], () => {
    setWorkoutRefuelPercentage(savedWorkoutRefuel);
  });
  const [exerciseSplitInputs, setExerciseSplitInputs] = useState<string[]>(
    savedSplit.map(String)
  );
  useOnChange([savedSplitMode, savedSplit.join()], () => {
    setExerciseMacroSplitMode(savedSplitMode);
    setExerciseSplitInputs(savedSplit.map(String));
  });
  const exerciseSplit = parseExerciseMacroSplit(exerciseSplitInputs);
  const splitBlocksSave =
    adjustMacrosWithExercise &&
    exerciseMacroSplitMode === 'custom' &&
    !isValidExerciseMacroSplit(exerciseSplit);

  const { isActingOnBehalf } = useActiveUser();
  const savedBreastfeedingMode: BreastfeedingMode =
    contextBreastfeedingMode ?? 'off';
  const savedBabyBirthDate = contextBreastfeedingBabyBirthDate ?? '';
  const savedOverrideKcal = contextBreastfeedingKcalOverride ?? null;
  const overrideToText = (kcal: number | null) =>
    kcal === null
      ? ''
      : String(Math.round(convertEnergy(kcal, 'kcal', energyUnit)));
  const [breastfeedingMode, setBreastfeedingMode] = useState(
    savedBreastfeedingMode
  );
  const [babyBirthDate, setBabyBirthDate] = useState(savedBabyBirthDate);
  const [overrideText, setOverrideText] = useState(() =>
    overrideToText(savedOverrideKcal)
  );
  useOnChange(
    [savedBreastfeedingMode, savedBabyBirthDate, savedOverrideKcal, energyUnit],
    () => {
      setBreastfeedingMode(savedBreastfeedingMode);
      setBabyBirthDate(savedBabyBirthDate);
      setOverrideText(overrideToText(savedOverrideKcal));
    }
  );
  // Untouched text keeps the stored kcal, so a unit round trip never changes it.
  const overrideKcal =
    overrideText === overrideToText(savedOverrideKcal)
      ? savedOverrideKcal
      : overrideText.trim() === ''
        ? null
        : Math.round(convertEnergy(Number(overrideText), energyUnit, 'kcal'));
  const overrideInvalid =
    overrideKcal !== null &&
    !(overrideKcal >= 0 && overrideKcal <= BREASTFEEDING_KCAL_OVERRIDE_MAX);
  const todayForBreastfeeding = todayInZone(timezone);
  const birthDateInvalid =
    babyBirthDate !== '' &&
    babyBirthDate !== savedBabyBirthDate &&
    (babyBirthDate > todayForBreastfeeding ||
      babyBirthDate < addMonths(todayForBreastfeeding, -36));
  const breastfeedingBlocksSave =
    breastfeedingMode !== 'off' && (overrideInvalid || birthDateInvalid);
  const [autoUpdateMacrosWithWeighIn, setAutoUpdateMacrosWithWeighIn] =
    useState(contextAutoUpdateMacrosWithWeighIn ?? false);
  const [adaptiveActivitySeparate, setAdaptiveActivitySeparate] = useState(
    contextAdaptiveActivitySeparate ?? false
  );
  const [goalModeCustomPercentage, setGoalModeCustomPercentage] =
    useState<number>(contextGoalModeCustomPercentage ?? 0);
  const [goalModeWeeklyChangeKg, setGoalModeWeeklyChangeKg] = useState<number>(
    contextGoalModeWeeklyChangeKg ?? 0
  );
  const [weeklyRateValid, setWeeklyRateValid] = useState(true);
  // An older server or a partial preference load may not have these yet.
  const savedCalorieCyclingMode: CalorieCyclingMode =
    contextCalorieCyclingMode ?? 'off';
  const savedCalorieCyclingOffsets =
    contextCalorieCyclingOffsets ?? CALORIE_CYCLING_DEFAULT_OFFSETS;
  const [calorieCycling, setCalorieCycling] = useState<{
    mode: CalorieCyclingMode;
    offsets: number[];
  }>({
    mode: savedCalorieCyclingMode,
    offsets: [...savedCalorieCyclingOffsets],
  });
  useOnChange([savedCalorieCyclingMode, savedCalorieCyclingOffsets], () => {
    setCalorieCycling({
      mode: savedCalorieCyclingMode,
      offsets: [...savedCalorieCyclingOffsets],
    });
  });
  const [weeklyBudget, setWeeklyBudget] = useState({
    enabled: contextWeeklyCalorieBudgetEnabled,
    maxShiftPercent: contextWeeklyCalorieBudgetMaxShiftPercent,
  });
  useOnChange(
    [
      contextWeeklyCalorieBudgetEnabled,
      contextWeeklyCalorieBudgetMaxShiftPercent,
    ],
    () => {
      setWeeklyBudget({
        enabled: contextWeeklyCalorieBudgetEnabled,
        maxShiftPercent: contextWeeklyCalorieBudgetMaxShiftPercent,
      });
    }
  );
  // The weekday the cycling chart and the Live Preview show; today until a
  // day is picked on the chart.
  const [pickedCyclingDay, setPickedCyclingDay] = useState<number | null>(null);
  const calorieCyclingValid = isCalorieCyclingPatternUseful(
    calorieCycling.mode,
    calorieCycling.offsets
  );
  const cyclingAvailable = isCalorieCyclingAvailable({
    calorie_goal_adjustment_mode: calorieGoalAdjustmentMode,
    goal_mode_calculation_method: goalModeCalculationMethod,
    adaptive_activity_separate: adaptiveActivitySeparate,
  });
  // A pattern that changes nothing only blocks saving while cycling can
  // apply; when an earn-back mode pauses it, the rest still saves.
  const cyclingBlocksSave = cyclingAvailable && !calorieCyclingValid;
  // Mirrors the input's raw text so a partially typed '-' survives keystrokes.
  const [customPercentageInput, setCustomPercentageInput] = useState<string>(
    String(contextGoalModeCustomPercentage ?? 0)
  );
  const [calorieSafetyFloorMode, setCalorieSafetyFloorMode] =
    useState<CalorieSafetyFloorMode>(
      contextCalorieSafetyFloorMode ?? 'standard'
    );
  const [calorieSafetyFloorValue, setCalorieSafetyFloorValue] =
    useState<number>(
      contextCalorieSafetyFloorValue ?? DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR
    );
  const [calorieSafetyFloorInput, setCalorieSafetyFloorInput] =
    useState<string>(
      String(
        Math.round(
          convertEnergy(
            contextCalorieSafetyFloorValue ??
              DEFAULT_CUSTOM_CALORIE_SAFETY_FLOOR,
            'kcal',
            energyUnit
          )
        )
      )
    );

  const [bmrAlgorithm, setBmrAlgorithm] = useState<BmrAlgorithm>(
    contextBmrAlgorithm || BmrAlgorithm.MIFFLIN_ST_JEOR
  );
  const [bodyFatAlgorithm, setBodyFatAlgorithm] = useState<BodyFatAlgorithm>(
    contextBodyFatAlgorithm || BodyFatAlgorithm.US_NAVY
  );
  const [includeBmrInNetCalories, setIncludeBmrInNetCalories] = useState(
    contextIncludeBmrInNetCalories || false
  );
  const [useExternalBmr, setUseExternalBmr] = useState(contextUseExternalBmr);
  const [showNetCarbs, setShowNetCarbs] = useState(
    contextShowNetCarbs || false
  );
  const [fatBreakdownAlgorithm, setFatBreakdownAlgorithm] =
    useState<FatBreakdownAlgorithm>(
      contextFatBreakdownAlgorithm || FatBreakdownAlgorithm.AHA_GUIDELINES
    );
  const [mineralCalculationAlgorithm, setMineralCalculationAlgorithm] =
    useState<MineralCalculationAlgorithm>(
      contextMineralCalculationAlgorithm ||
        MineralCalculationAlgorithm.RDA_STANDARD
    );
  const [vitaminCalculationAlgorithm, setVitaminCalculationAlgorithm] =
    useState<VitaminCalculationAlgorithm>(
      contextVitaminCalculationAlgorithm ||
        VitaminCalculationAlgorithm.RDA_STANDARD
    );
  const [sugarCalculationAlgorithm, setSugarCalculationAlgorithm] =
    useState<SugarCalculationAlgorithm>(
      contextSugarCalculationAlgorithm ||
        SugarCalculationAlgorithm.WHO_GUIDELINES
    );
  const [addedSugarAlgorithm, setAddedSugarAlgorithm] =
    useState<AddedSugarAlgorithm>(
      contextAddedSugarAlgorithm || AddedSugarAlgorithm.WHO_IDEAL
    );
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  useOnChange(
    [
      contextBmrAlgorithm,
      contextBodyFatAlgorithm,
      contextIncludeBmrInNetCalories,
      contextUseExternalBmr,
      contextShowNetCarbs,
      contextFatBreakdownAlgorithm,
      contextMineralCalculationAlgorithm,
      contextVitaminCalculationAlgorithm,
      contextSugarCalculationAlgorithm,
      contextAddedSugarAlgorithm,
      contextCalorieGoalAdjustmentMode,
      contextExerciseCaloriePercentage,
      contextTdeeAllowNegativeAdjustment,
      contextActivityLevel,
      contextGoalMode,
      contextGoalModeCalculationMethod,
      contextAdaptiveActivitySeparate,
      contextAdjustMacrosWithExercise,
      contextAutoUpdateMacrosWithWeighIn,
      contextGoalModeCustomPercentage,
      contextCalorieSafetyFloorMode,
      contextCalorieSafetyFloorValue,
      convertEnergy,
      energyUnit,
    ],
    () => {
      // When context preferences are loaded, update local state
      if (contextBmrAlgorithm) {
        setBmrAlgorithm(contextBmrAlgorithm);
      }
      if (contextBodyFatAlgorithm) {
        setBodyFatAlgorithm(contextBodyFatAlgorithm);
      }
      if (contextIncludeBmrInNetCalories !== undefined) {
        setIncludeBmrInNetCalories(contextIncludeBmrInNetCalories);
      }
      if (contextUseExternalBmr !== undefined) {
        setUseExternalBmr(contextUseExternalBmr);
      }
      if (contextShowNetCarbs !== undefined) {
        setShowNetCarbs(contextShowNetCarbs);
      }
      if (contextFatBreakdownAlgorithm) {
        setFatBreakdownAlgorithm(contextFatBreakdownAlgorithm);
      }
      if (contextMineralCalculationAlgorithm) {
        setMineralCalculationAlgorithm(contextMineralCalculationAlgorithm);
      }
      if (contextVitaminCalculationAlgorithm) {
        setVitaminCalculationAlgorithm(contextVitaminCalculationAlgorithm);
      }
      if (contextSugarCalculationAlgorithm) {
        setSugarCalculationAlgorithm(contextSugarCalculationAlgorithm);
      }
      if (contextAddedSugarAlgorithm) {
        setAddedSugarAlgorithm(contextAddedSugarAlgorithm);
      }
      if (contextCalorieGoalAdjustmentMode) {
        setCalorieGoalAdjustmentMode(
          toSelectableMode(contextCalorieGoalAdjustmentMode)
        );
      }
      if (contextExerciseCaloriePercentage !== undefined) {
        setExerciseCaloriePercentage(contextExerciseCaloriePercentage);
      }
      if (contextTdeeAllowNegativeAdjustment !== undefined) {
        setTdeeAllowNegativeAdjustment(contextTdeeAllowNegativeAdjustment);
      }
      if (contextActivityLevel) {
        setActivityLevel(contextActivityLevel);
      }
      if (contextGoalMode) {
        setGoalMode(contextGoalMode);
      }
      if (contextGoalModeCalculationMethod) {
        setGoalModeCalculationMethod(contextGoalModeCalculationMethod);
      }
      setAdaptiveActivitySeparate(contextAdaptiveActivitySeparate ?? false);
      setAdjustMacrosWithExercise(contextAdjustMacrosWithExercise ?? false);
      if (contextGoalModeCustomPercentage !== undefined) {
        setGoalModeCustomPercentage(contextGoalModeCustomPercentage);
        setCustomPercentageInput(String(contextGoalModeCustomPercentage));
      }
      if (contextCalorieSafetyFloorMode !== undefined) {
        setCalorieSafetyFloorMode(contextCalorieSafetyFloorMode);
      }
      if (contextCalorieSafetyFloorValue !== undefined) {
        setCalorieSafetyFloorValue(contextCalorieSafetyFloorValue);
        setCalorieSafetyFloorInput(
          String(
            Math.round(
              convertEnergy(contextCalorieSafetyFloorValue, 'kcal', energyUnit)
            )
          )
        );
      }
      // Since preferences are loaded by the PreferencesProvider at a higher level,
      // we can assume they are available by the time this component renders.
      // Set isLoading to false after initial render with context values.
      setIsLoading(false);
    }
  );

  useOnChange([contextAutoUpdateMacrosWithWeighIn], () => {
    setAutoUpdateMacrosWithWeighIn(contextAutoUpdateMacrosWithWeighIn ?? false);
  });

  useOnChange([contextGoalModeWeeklyChangeKg], () => {
    if (contextGoalModeWeeklyChangeKg !== undefined) {
      setGoalModeWeeklyChangeKg(contextGoalModeWeeklyChangeKg);
      setWeeklyRateValid(true);
    }
  });

  const handleSave = async () => {
    if (goalMode === 'weekly' && !weeklyRateValid) return;
    if (cyclingBlocksSave || splitBlocksSave || breastfeedingBlocksSave) return;
    setIsSaving(true);
    try {
      await saveAllPreferences({
        bmrAlgorithm,
        bodyFatAlgorithm,
        includeBmrInNetCalories,
        useExternalBmr,
        showNetCarbs,
        energyUnit, // Ensure energyUnit is included in saving
        fatBreakdownAlgorithm: fatBreakdownAlgorithm,
        mineralCalculationAlgorithm: mineralCalculationAlgorithm,
        vitaminCalculationAlgorithm: vitaminCalculationAlgorithm,
        sugarCalculationAlgorithm: sugarCalculationAlgorithm,
        addedSugarAlgorithm: addedSugarAlgorithm,
        calorieGoalAdjustmentMode: calorieGoalAdjustmentMode,
        exerciseCaloriePercentage: exerciseCaloriePercentage,
        tdeeAllowNegativeAdjustment: tdeeAllowNegativeAdjustment,
        activityLevel: activityLevel,
        goalMode: goalMode,
        goalModeCalculationMethod: goalModeCalculationMethod,
        adaptiveActivitySeparate,
        adjustMacrosWithExercise,
        autoUpdateMacrosWithWeighIn,
        goalModeCustomPercentage: goalModeCustomPercentage,
        goalModeWeeklyChangeKg,
        calorieSafetyFloorMode,
        calorieSafetyFloorValue,
        calorieCyclingMode: calorieCycling.mode,
        calorieCyclingOffsets: calorieCycling.offsets,
        weeklyCalorieBudgetEnabled: weeklyBudget.enabled,
        weeklyCalorieBudgetMaxShiftPercent: weeklyBudget.maxShiftPercent,
        exerciseMacroSplitMode,
        calorieBurnDedupMode,
        workoutRefuelPercentage,
        // An unfinished split is not sent: it cannot apply while it is off.
        ...(isValidExerciseMacroSplit(exerciseSplit)
          ? { exerciseMacroSplit: exerciseSplit }
          : {}),
        ...(!isActingOnBehalf && breastfeedingMode !== savedBreastfeedingMode
          ? { breastfeedingMode }
          : {}),
        ...(!isActingOnBehalf &&
        breastfeedingMode !== 'off' &&
        babyBirthDate !== savedBabyBirthDate
          ? { breastfeedingBabyBirthDate: babyBirthDate || null }
          : {}),
        ...(!isActingOnBehalf &&
        breastfeedingMode !== 'off' &&
        overrideKcal !== savedOverrideKcal
          ? { breastfeedingKcalOverride: overrideKcal }
          : {}),
      });
      invalidateDiary();
      invalidateDailyProgress();
      toast({
        title: t('calculationSettings.saveSuccess', 'Success'),
        description: t(
          'calculationSettings.saveSuccessDesc',
          'Calculation settings saved successfully!'
        ),
      });
    } catch (error) {
      logError(loggingLevel, 'Failed to save user preferences:', error);
      toast({
        title: t('calculationSettings.saveError', 'Error'),
        description: t(
          'calculationSettings.saveErrorDesc',
          'Failed to save calculation settings.'
        ),
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleEnergyUnitChange = async (unit: 'kcal' | 'kJ') => {
    try {
      setEnergyUnit(unit);
      toast({
        title: t('calculationSettings.energyUnitSaveSuccess', 'Success'),
        description: t(
          'calculationSettings.energyUnitSaveSuccessDesc',
          'Energy unit updated successfully.'
        ),
      });
    } catch (error) {
      logError(loggingLevel, 'Failed to update energy unit:', error);
      toast({
        title: t('calculationSettings.energyUnitSaveError', 'Error'),
        description: t(
          'calculationSettings.energyUnitSaveErrorDesc',
          'Failed to update energy unit.'
        ),
        variant: 'destructive',
      });
    }
  };

  // Live Preview Math
  const {
    bmr,
    measuredBmr,
    weight: weightKg,
    height: heightCm,
  } = useCalculatedBMR({ bmrAlgorithm, useExternalBmr });
  const todayStr = todayInZone(timezone || 'UTC');
  const { data: adaptiveTdeeData } = useAdaptiveTdee(todayStr);
  const { data: goalsData } = useDiaryGoals(todayStr, false);
  const { data: weeklyGoalPlans } = useWeeklyGoalPlans();
  const { data: dietPhases } = useDietPhases();

  const { user } = useAuth();
  const { data: userProfile } = useProfileQuery(user?.id);
  const { data: bodyFatData } = useMostRecentBodyFatQuery();
  const { data: waistData } = useMostRecentMeasurement('waist');
  const { data: neckData } = useMostRecentMeasurement('neck');
  const { data: hipsData } = useMostRecentMeasurement('hips');

  const displayWaist = waistData?.waist;
  const displayNeck = neckData?.neck;
  const displayHips = hipsData?.hips;

  const bodyFat = bodyFatData?.body_fat_percentage;
  const gender = (userProfile?.gender || 'male') as 'male' | 'female';
  const age = userProfile?.date_of_birth
    ? calculateAge(userProfile.date_of_birth, timezone)
    : 30;

  const activityMultiplier = ACTIVITY_MULTIPLIERS[activityLevel] || 1.2;
  const hasValidRmr = Boolean(
    (measuredBmr != null && measuredBmr > 0) ||
    (weightKg != null &&
      weightKg > 0 &&
      (bmrAlgorithm === 'Katch-McArdle' || bmrAlgorithm === 'Cunningham'
        ? bodyFat != null && bodyFat > 0
        : bmrAlgorithm === 'Oxford'
          ? true
          : heightCm != null && heightCm > 0))
  );
  const rawManualGoal = goalsData?.calories ?? 2000;
  const staticTdee = Math.round(bmr * activityMultiplier);
  const activitySeparated = isAdaptiveActivitySeparated(
    calorieGoalAdjustmentMode,
    goalModeCalculationMethod,
    adaptiveActivitySeparate
  );
  // Server-derived baselines reflect saved settings until preferences are saved
  // and the adaptive query refreshes. Keep the full-day TDEE for its reference row.
  const savedActivitySeparated = isAdaptiveActivitySeparated(
    contextCalorieGoalAdjustmentMode,
    contextGoalModeCalculationMethod,
    contextAdaptiveActivitySeparate
  );
  const previewActivitySeparated = isAdaptiveActivitySeparated(
    calorieGoalAdjustmentMode,
    goalModeCalculationMethod,
    savedActivitySeparated
  );
  const adaptiveEarnBackSuppressed =
    bmr > 0 &&
    isAdaptiveEarnBackSuppressed(
      calorieGoalAdjustmentMode,
      goalModeCalculationMethod,
      adaptiveActivitySeparate
    );
  // The Dynamic card's subtitle describes what Dynamic would do with the
  // current calculation method, whichever card is selected.
  const dynamicCardAdaptive =
    bmr > 0 &&
    isAdaptiveEarnBackSuppressed(
      'dynamic',
      goalModeCalculationMethod,
      adaptiveActivitySeparate
    );
  const calorieGoalOffset = bmr > 0 ? rawManualGoal - staticTdee : 0;

  let currentGoalBase =
    goalModeCalculationMethod === 'manual'
      ? rawManualGoal
      : Math.round(bmr > 0 ? bmr * activityMultiplier : 2000);

  if (calorieGoalAdjustmentMode === 'adaptive' && adaptiveTdeeData && bmr > 0) {
    // Mirrors goalService: hold the estimated baseline until the measured estimate
    // is settled, so this preview matches the goal the server actually saves.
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
    currentGoalBase =
      adaptiveGoalFloor === null
        ? adaptiveGoal
        : Math.max(adaptiveGoalFloor, adaptiveGoal);
  }

  const previewResult = computeCalorieTarget({
    goalMode,
    calculationMethod: goalModeCalculationMethod,
    customPercentage: goalModeCustomPercentage,
    weeklyChangeKg: goalModeWeeklyChangeKg,
    bmr,
    activityLevelMultiplier: activityMultiplier,
    adaptiveTdee: getAdaptiveTdeeForGoal(
      adaptiveTdeeData,
      previewActivitySeparated
    ),
    adaptiveTdeeFallback: adaptiveTdeeData ? adaptiveTdeeData.isFallback : true,
    adaptiveTdeeDaysOfData: adaptiveTdeeData
      ? (adaptiveTdeeData.daysOfData ?? 0)
      : 0,
    weightKg: weightKg || 70,
    heightCm: heightCm || 170,
    age,
    gender,
    bodyFatPercentage: bodyFat,
    bmrAlgorithm,
    currentGoalCalories: currentGoalBase,
    calculateBmrFn: calculateBmr,
    calorieSafetyFloorMode,
    calorieSafetyFloorValue,
    measuredBmr,
  });

  // The safety floor clamps silently, so a goal mode that cannot be reached at
  // this activity level renders identically to one that can — at None (x1.0) every
  // deficit mode returns the same target. Surface the ceiling in the picker so the
  // choice is informed rather than explained after the override. The current weekly
  // target also exposes a ceiling under manual calculation, but percentage options
  // only use that floor with the adaptive method.
  const deficitCeilingPercent = previewResult.maxFeasibleDeficitPercent;

  // goalService estimates the BMR from default weight and height when the
  // profile has none, so a goal exists there where `bmr` here is 0.
  const goalHasBmr =
    bmr > 0 ||
    (() => {
      try {
        return (
          calculateBmr(
            bmrAlgorithm,
            weightKg || CALORIE_CALCULATION_CONSTANTS.DEFAULT_WEIGHT_KG,
            heightCm || CALORIE_CALCULATION_CONSTANTS.DEFAULT_HEIGHT_CM,
            age,
            gender,
            bodyFat
          ) > 0
        );
      } catch {
        return false;
      }
    })();

  // Extra calories while breastfeeding (#1929), from the values on screen.
  const lactation = lactationEnergy({
    day: todayForBreastfeeding,
    mode: isActingOnBehalf ? 'off' : breastfeedingMode,
    babyBirthDate: babyBirthDate || null,
    overrideKcal: overrideInvalid ? null : overrideKcal,
    // The server works from default weight and height when the profile has
    // none, so it still reads the measured state where the preview's own BMR
    // is 0 (goalService): decide from the same inputs here.
    expenditureMeasured:
      goalHasBmr &&
      isMeasuredExpenditureGoal({
        adjustmentMode: calorieGoalAdjustmentMode,
        calculationMethod: goalModeCalculationMethod,
        tdee: adaptiveTdeeData?.tdee,
        isFallback: adaptiveTdeeData?.isFallback,
        daysOfData: adaptiveTdeeData?.daysOfData,
      }),
  });
  const targetWithoutCycling = previewResult.finalTarget + lactation.addedKcal;

  // Calorie cycling (#2327): the same base and floor the server cycles from,
  // and what today gets with the pattern on screen.
  const cyclingBaseTarget =
    bmr > 0 ? targetWithoutCycling : rawManualGoal + lactation.addedKcal;
  const cyclingFloor =
    previewResult.effectiveSafetyFloor ??
    resolveCalorieSafetyFloor(
      calorieSafetyFloorMode,
      calorieSafetyFloorValue,
      bmr > 0
        ? getRecommendedCalorieSafetyFloor(bmr, gender)
        : getClinicalCalorieMinimum(gender)
    );
  const todayWeekday = new Date(`${todayStr}T12:00:00`).getDay();
  const cyclingDay = pickedCyclingDay ?? todayWeekday;
  const todayCycled =
    cyclingAvailable &&
    calorieCyclingValid &&
    calorieCyclingPattern({
      calorie_cycling_mode: calorieCycling.mode,
      calorie_cycling_offsets: calorieCycling.offsets,
    }) !== null &&
    !weeklyGoalPlanInForce(weeklyGoalPlans ?? [], todayStr)
      ? cycleDayTarget({
          baseTarget: cyclingBaseTarget,
          offsets: calorieCycling.offsets,
          weekday: cyclingDay,
          floor: cyclingFloor,
        })
      : null;
  // Safety callouts judge the lowest day of the week once cycling applies,
  // so a low day under RMR or the absolute floor is still warned about.
  const safetyCheckTarget = todayCycled
    ? Math.min(
        ...cycleWeekTargets({
          baseTarget: cyclingBaseTarget,
          offsets: calorieCycling.offsets,
          floor: cyclingFloor,
        }).map((day) => day.target)
      )
    : targetWithoutCycling;
  // Maintain hides the callouts, but a cycled low day can still fall below
  // RMR or the clinical minimum with a custom or disabled floor.
  const showSafetyCallouts =
    shouldShowCalorieSafetyWarning(goalMode) || todayCycled !== null;
  // Only a day cycling actually moves gets a step in the preview.
  const cyclingToday =
    todayCycled && todayCycled.delta !== 0 ? todayCycled : null;
  // Same `common.<day>` keys as the chart's day selectors.
  const cyclingWeekday = CYCLING_WEEKDAYS[cyclingDay] ?? CYCLING_WEEKDAYS[0];
  const todayWeekdayName = t(
    `common.${cyclingWeekday.key}`,
    cyclingWeekday.name
  );
  const isGoalModeUnreachable = (mode: GoalMode) =>
    goalModeCalculationMethod === 'adaptive' &&
    deficitCeilingPercent != null &&
    getGoalModeAdjustment(mode, goalModeCustomPercentage) * 100 >
      deficitCeilingPercent + 1e-9;

  const deficitPct =
    goalMode === 'weekly'
      ? previewResult.baselineTdee > 0
        ? previewResult.appliedDeficit / previewResult.baselineTdee
        : 0
      : getGoalModeAdjustment(goalMode, goalModeCustomPercentage);

  // Measured adaptive TDEE, shown only when the same sufficiency test used by
  // computeCalorieTarget passes; constant across goal modes and methods.
  const reportedAdaptiveTdee = adaptiveTdeeData?.tdee;
  const measuredAdaptiveTdee = isAdaptiveTdeeMature(
    reportedAdaptiveTdee,
    adaptiveTdeeData?.isFallback,
    adaptiveTdeeData?.daysOfData
  )
    ? reportedAdaptiveTdee
    : null;

  let baselineLabel: string;
  if (previewActivitySeparated) {
    baselineLabel = t(
      'settings.goalMode.baselineActivityExcluded',
      'Adaptive baseline (activity excluded)'
    );
  } else if (goalModeCalculationMethod === 'adaptive') {
    baselineLabel = previewResult.insufficientHistory
      ? t('settings.goalMode.baselineEstimatedTdee', 'Estimated TDEE')
      : t(
          'settings.goalMode.baselineAdaptiveTdee',
          'Adaptive TDEE (Expenditure)'
        );
  } else if (calorieGoalAdjustmentMode === 'adaptive') {
    baselineLabel = t(
      'settings.goalMode.baselineAdaptiveGoal',
      'Baseline (Adaptive Goal)'
    );
  } else {
    baselineLabel = t(
      'settings.goalMode.baselineManualGoal',
      'Baseline (Manual Goal)'
    );
  }

  const getCoachingAdvice = () => {
    if (
      goalMode === 'maintain' ||
      (goalMode === 'weekly' && goalModeWeeklyChangeKg === 0)
    ) {
      return {
        title: t(
          'settings.goalMode.coaching.maintenanceTitle',
          'Maintenance Coaching'
        ),
        style:
          'bg-emerald-50/50 dark:bg-emerald-950/15 border-emerald-100 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300',
        icon: (
          <Target className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
        ),
        text: t(
          'settings.goalMode.coaching.maintenanceText',
          'Maintenance calories are designed to keep body weight relatively stable. Focus on consistent protein intake (1.6–2.2g/kg of body weight), regular resistance training, and monitoring weight trends over time to make minor adjustments.'
        ),
      };
    }

    if (deficitPct <= -0.2) {
      return {
        title: t(
          'settings.goalMode.coaching.aggressiveSurplusTitle',
          'Aggressive Surplus Warning'
        ),
        style:
          'bg-amber-50/50 dark:bg-amber-950/15 border border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300',
        icon: (
          <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
        ),
        text: t(
          'settings.goalMode.coaching.aggressiveSurplusText',
          'A surplus this large will add fat faster than muscle. Muscle gain is capped by your training and recovery, not by how much you eat above maintenance — past roughly 0.5% body weight per week, the extra is mostly fat. Pair this with a hard resistance training program, keep protein at 1.6–2.2g/kg, and reassess your rate every few weeks.'
        ),
      };
    }

    if (deficitPct < 0) {
      return {
        title: t(
          'settings.goalMode.coaching.leanBulkTitle',
          'Lean Bulk Recommendations'
        ),
        style:
          'bg-blue-50/50 dark:bg-blue-950/15 border border-blue-100 dark:border-blue-900/50 text-blue-800 dark:text-blue-300',
        icon: <Target className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
        text: t(
          'settings.goalMode.coaching.leanBulkText',
          'A modest surplus supports muscle growth while limiting fat gain. Progressive resistance training is what drives the gain — the calories only permit it. Aim for 1.6–2.2g of protein per kg of body weight. Target gain rate: ~0.1–0.5% body weight/week, slower the more trained you are.'
        ),
      };
    }

    if (deficitPct > 0.25) {
      return {
        title: t(
          'settings.goalMode.coaching.highlyAggressiveDeficitTitle',
          'Highly Aggressive Deficit Warning'
        ),
        style:
          'bg-amber-50/50 dark:bg-amber-950/15 border border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300',
        icon: (
          <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
        ),
        text: t(
          'settings.goalMode.coaching.highlyAggressiveDeficitText',
          'Highly aggressive deficit. Deficits above 25% significantly increase the risk of muscle loss, training performance decline, intense hunger, and poor recovery. Consider a smaller deficit unless under active professional supervision. If proceeding, prioritize high protein (2.2–2.5g/kg) and sleep.'
        ),
      };
    }

    if (deficitPct >= 0.17) {
      return {
        title: t(
          'settings.goalMode.coaching.aggressiveDeficitTitle',
          'Aggressive Deficit Recommendations'
        ),
        style:
          'bg-emerald-50/50 dark:bg-emerald-950/15 border border-emerald-100 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300',
        icon: (
          <TrendingDown className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
        ),
        text: t(
          'settings.goalMode.coaching.aggressiveDeficitText',
          'Aggressive deficit for fast fat loss. To prevent muscle loss, consume 2.2–2.5g of protein per kg of body weight, prioritize sleep, and consider returning to maintenance every 6–8 weeks. Target loss rate: ~0.75–1.0% body weight/week.'
        ),
      };
    }

    if (deficitPct >= 0.1) {
      return {
        title: t(
          'settings.goalMode.coaching.standardDeficitTitle',
          'Standard Deficit Recommendations'
        ),
        style:
          'bg-emerald-50/50 dark:bg-emerald-950/15 border border-emerald-100 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300',
        icon: (
          <TrendingDown className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
        ),
        text: t(
          'settings.goalMode.coaching.standardDeficitText',
          'Ideal deficit for steady fat loss while preserving lean mass. Focus on a high protein intake (2.0–2.4g/kg of body weight) and monitor energy and recovery levels. Target loss rate: ~0.5–0.75% body weight/week.'
        ),
      };
    }

    // deficitPct < 0.10 (but > 0)
    return {
      title: t(
        'settings.goalMode.coaching.recompositionTitle',
        'Body Recomposition Recommendations'
      ),
      style:
        'bg-emerald-50/50 dark:bg-emerald-950/15 border border-emerald-100 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300',
      icon: (
        <TrendingDown className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
      ),
      text: t(
        'settings.goalMode.coaching.recompositionText',
        'Suitable for body recomposition or a slow cut. The modest calorie deficit helps preserve performance and muscle while gradually reducing body fat. Aim for 1.6–2.2g of protein per kg of body weight daily, and keep a consistent resistance training program. Target loss rate: ~0.25–0.5% body weight/week.'
      ),
    };
  };

  const coachingAdvice = getCoachingAdvice();

  const formatProjectedLoss = (kgVal: number) => {
    if (weightUnit === 'lbs') {
      const lbsVal = convertWeight(kgVal, 'kg', 'lbs');
      return `${lbsVal.toFixed(1)} lbs`;
    }
    if (weightUnit === 'st_lbs') {
      const lbsVal = convertWeight(kgVal, 'kg', 'lbs');
      const stones = Math.floor(lbsVal / 14);
      const lbs = (lbsVal % 14).toFixed(1);
      return stones > 0 ? `${stones} st ${lbs} lbs` : `${lbs} lbs`;
    }
    return `${kgVal.toFixed(2)} kg`;
  };

  if (isLoading) {
    return <div>{t('common.loading', 'Loading...')}</div>;
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="bmr-algorithm">
            {t('calculationSettings.bmrAlgorithm', 'BMR Algorithm')}
          </Label>
          <Select
            value={bmrAlgorithm}
            onValueChange={(value: BmrAlgorithm) => setBmrAlgorithm(value)}
          >
            <SelectTrigger>
              <SelectValue
                placeholder={t(
                  'calculationSettings.selectBmrAlgorithm',
                  'Select BMR Algorithm'
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {Object.values(BmrAlgorithm).map((alg) => (
                <SelectItem key={alg} value={alg}>
                  {getBmrAlgorithmLabel(t, alg)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground mt-1">
            {t(
              'calculationSettings.bmrAlgorithmHint',
              'Select the formula used to calculate your Basal Metabolic Rate.'
            )}
          </p>
        </div>

        <div>
          <Label htmlFor="bodyfat-algorithm">
            {t('calculationSettings.bodyFatAlgorithm', 'Body Fat Algorithm')}
          </Label>
          <Select
            value={bodyFatAlgorithm}
            onValueChange={(value: BodyFatAlgorithm) =>
              setBodyFatAlgorithm(value)
            }
          >
            <SelectTrigger>
              <SelectValue
                placeholder={t(
                  'calculationSettings.selectBodyFatAlgorithm',
                  'Select Body Fat Algorithm'
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {Object.values(BodyFatAlgorithm).map((alg) => (
                <SelectItem key={alg} value={alg}>
                  {getBodyFatAlgorithmLabel(t, alg)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground mt-1">
            {t(
              'calculationSettings.bodyFatAlgorithmHint',
              'Select the formula used to estimate body fat percentage from measurements.'
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center space-x-2">
        <Checkbox
          id="include-bmr"
          checked={includeBmrInNetCalories}
          onCheckedChange={(checked) =>
            setIncludeBmrInNetCalories(Boolean(checked))
          }
        />
        <div className="grid gap-1.5 leading-none">
          <Label
            htmlFor="include-bmr"
            className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
          >
            {t(
              'calculationSettings.includeBmrInNetCalories',
              'Include BMR in Net Calories'
            )}
          </Label>
          <p className="text-sm text-muted-foreground">
            {t(
              'calculationSettings.includeBmrInNetCaloriesHint',
              'When enabled, your BMR will be subtracted from your daily net calorie total.'
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center space-x-2">
        <Checkbox
          id="use-external-bmr"
          checked={useExternalBmr}
          onCheckedChange={(checked) => setUseExternalBmr(Boolean(checked))}
        />
        <div className="grid gap-1.5 leading-none">
          <Label
            htmlFor="use-external-bmr"
            className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
          >
            {t(
              'calculationSettings.useExternalBmr',
              'Use measured BMR from check-ins and synced devices'
            )}
          </Label>
          <p className="text-sm text-muted-foreground">
            {t(
              'calculationSettings.useExternalBmrHint',
              'Off by default — your chosen formula is always used until you turn this on. When enabled, a BMR recorded on a check-in or synced from a smart scale or health provider replaces the formula for that day, provided it is physiologically plausible for you. Some devices report BMR as a running daily total rather than a rate, which is why this is opt-in.'
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center space-x-2">
        <Checkbox
          id="show-net-carbs"
          checked={showNetCarbs}
          onCheckedChange={(checked) => setShowNetCarbs(Boolean(checked))}
        />
        <div className="grid gap-1.5 leading-none">
          <Label
            htmlFor="show-net-carbs"
            className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
          >
            {t(
              'calculationSettings.showNetCarbs',
              'Show net carbs (carbs minus fiber)'
            )}
          </Label>
          <p className="text-sm text-muted-foreground">
            {t(
              'calculationSettings.showNetCarbsHint',
              'When enabled, carbohydrate summaries display total carbs minus dietary fiber.'
            )}
          </p>
        </div>
      </div>

      {/* Energy Unit Toggle */}
      <div className="grid gap-2">
        <Label htmlFor="energy-unit">
          {t('calculationSettings.energyUnitLabel', 'Energy Unit')}
        </Label>
        <Select value={energyUnit} onValueChange={handleEnergyUnitChange}>
          <SelectTrigger className="w-[180px]">
            <SelectValue
              placeholder={t(
                'calculationSettings.selectEnergyUnitPlaceholder',
                'Select energy unit'
              )}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="kcal">
              {t('settings.goalMode.kcalCalories', 'kcal (Calories)')}
            </SelectItem>
            <SelectItem value="kJ">
              {t('settings.goalMode.kJJoules', 'kJ (Joules)')}
            </SelectItem>
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">
          {t(
            'calculationSettings.energyUnitHint',
            'Choose your preferred unit for displaying energy values (e.g., calories, kilojoules).'
          )}
        </p>
      </div>

      {/* Calorie Goal Adjustment mode */}
      <div id="calorie-goal-adjustment" className="pt-4 border-t">
        <Label className="text-base font-semibold mb-2 block">
          {t(
            'settings.calorieGoalAdjustment.title',
            'Daily Calorie Goal Adjustment'
          )}
        </Label>
        {/* Radix radios: arrow keys move the choice, one tab stop. */}
        <RadioGroupPrimitive.Root
          value={calorieGoalAdjustmentMode}
          onValueChange={(value) => {
            const card = ADJUSTMENT_MODE_CARDS.find((c) => c.mode === value);
            if (card) setCalorieGoalAdjustmentMode(card.mode);
          }}
          aria-label={t(
            'settings.calorieGoalAdjustment.title',
            'Daily Calorie Goal Adjustment'
          )}
          className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
        >
          {ADJUSTMENT_MODE_CARDS.map((card) => {
            const CardIcon = card.icon;
            const checked = calorieGoalAdjustmentMode === card.mode;
            return (
              <RadioGroupPrimitive.Item
                key={card.mode}
                value={card.mode}
                className={cn(
                  'flex items-start gap-3 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  checked
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border hover:bg-muted/50'
                )}
              >
                <CardIcon
                  className={cn(
                    'mt-0.5 h-4 w-4 shrink-0',
                    checked ? 'text-primary' : 'text-muted-foreground'
                  )}
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">
                    {t(card.titleKey, card.title)}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {card.mode === 'dynamic' && dynamicCardAdaptive
                      ? t(
                          'settings.calorieGoalAdjustment.cardDynamicAdaptiveSummary',
                          'Activity is already in your Adaptive target'
                        )
                      : t(card.summaryKey, card.summary)}
                  </span>
                </span>
              </RadioGroupPrimitive.Item>
            );
          })}
        </RadioGroupPrimitive.Root>
        <p
          className="mt-3 text-sm text-muted-foreground"
          data-testid="adjustment-mode-description"
        >
          {calorieGoalAdjustmentMode === 'adaptive' ? (
            <Trans
              i18nKey="settings.goalMode.adaptiveGoalMatchedEvidence"
              defaults={
                '<span>Adaptive Goal:</span> Estimates expenditure from food logs and measured weights over matching observation periods. New evidence is introduced gradually; earlier uncertain or capped evidence can still affect the result. Missing food logs and scale-weight fluctuations add uncertainty.'
              }
              components={{ span: <span className="font-medium" /> }}
            />
          ) : calorieGoalAdjustmentMode === 'dynamic' &&
            adaptiveEarnBackSuppressed ? (
            <Trans
              i18nKey="settings.goalMode.dynamicGoalAdaptiveMethod"
              defaults={
                '<span>Dynamic Goal:</span> With the Adaptive calculation method, your target is learned from your food logs and weight trend, so it already includes your usual activity, and Remaining is Target minus Eaten. Turn on <span>Count activity calories separately</span> below to add each day’s steps and workouts to a baseline that leaves them out.'
              }
              components={{ span: <span className="font-medium" /> }}
            />
          ) : calorieGoalAdjustmentMode === 'dynamic' ? (
            <Trans
              i18nKey="settings.goalMode.dynamicGoalYourCalorieGoal"
              defaults={
                '<span>Dynamic Goal:</span> Your calorie goal will dynamically adjust based on your daily activity level (e.g., exercise, steps). This is ideal for active individuals or those whose activity levels vary daily.'
              }
              components={{ span: <span className="font-medium" /> }}
            />
          ) : calorieGoalAdjustmentMode === 'fixed' ? (
            <Trans
              i18nKey="settings.goalMode.fixedGoalYourCalorieGoal"
              defaults={
                '<span>Fixed Goal:</span> Your calorie goal will remain fixed, regardless of your daily activity. This is suitable for individuals with consistent activity levels or those who prefer a stable target.'
              }
              components={{ span: <span className="font-medium" /> }}
            />
          ) : calorieGoalAdjustmentMode === 'percentage' ? (
            <Trans
              i18nKey="settings.goalMode.percentageEarnBackOnlyEarn"
              defaults={
                '<span>Percentage Earn-Back:</span> Only earn back a set percentage of your exercise calories. For example, 50% creates a safety buffer to avoid overeating from over-estimated burns.'
              }
              components={{ span: <span className="font-medium" /> }}
            />
          ) : calorieGoalAdjustmentMode === 'tdee' ? (
            <Trans
              i18nKey="settings.goalMode.deviceProjectionUsesHealthConnect"
              defaults={
                "<span>Device Projection:</span> Uses device total calories (Health Connect, Garmin or Polar) when available. Today counts your resting burn for the whole day, your workouts so far, and your everyday activity so far or your usual amount, whichever is more. Goal Mode is applied directly to that TDEE. Your BMR stands in for resting burn when the device doesn't report it with its total."
              }
              components={{ span: <span className="font-medium" /> }}
            />
          ) : null}
        </p>
        {calorieGoalAdjustmentMode === 'adaptive' && (
          <div className="mt-3" data-testid="adaptive-calculation-limitations">
            <AdaptiveEstimateEducation />
          </div>
        )}
        <div className="mt-3 mb-4 space-y-3">
          {calorieGoalAdjustmentMode === 'percentage' &&
            !adaptiveEarnBackSuppressed && (
              <div className="flex items-center gap-3">
                <Percent className="w-4 h-4 text-muted-foreground" />
                <Label
                  htmlFor="exercise-calorie-percentage"
                  className="text-sm whitespace-nowrap"
                >
                  {t(
                    'settings.calorieGoalAdjustment.percentageLabel',
                    'Earn-back percentage:'
                  )}
                </Label>
                <Input
                  id="exercise-calorie-percentage"
                  type="number"
                  min={0}
                  max={100}
                  value={exerciseCaloriePercentage}
                  onChange={(e) => {
                    const val = Math.min(
                      100,
                      Math.max(0, Number(e.target.value))
                    );
                    setExerciseCaloriePercentage(val);
                  }}
                  className="w-20"
                />
                <span className="text-sm text-muted-foreground">%</span>
              </div>
            )}
          {(calorieGoalAdjustmentMode === 'tdee' ||
            calorieGoalAdjustmentMode === 'adaptive' ||
            goalModeCalculationMethod === 'adaptive') && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <Label
                  htmlFor="activity-level"
                  className="text-sm whitespace-nowrap"
                >
                  {t(
                    'settings.calorieGoalAdjustment.activityLevel',
                    'Activity level:'
                  )}
                </Label>
                <Select
                  value={activityLevel}
                  onValueChange={(value: ActivityLevel) =>
                    setActivityLevel(value)
                  }
                >
                  <SelectTrigger id="activity-level" className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      {t(
                        'settings.calorieGoalAdjustment.activityNone',
                        'None (×1.0)'
                      )}
                    </SelectItem>
                    <SelectItem value="not_much">
                      {t(
                        'settings.calorieGoalAdjustment.activityNotMuch',
                        'Sedentary (×1.2)'
                      )}
                    </SelectItem>
                    <SelectItem value="light">
                      {t(
                        'settings.calorieGoalAdjustment.activityLight',
                        'Lightly active (×1.375)'
                      )}
                    </SelectItem>
                    <SelectItem value="moderate">
                      {t(
                        'settings.calorieGoalAdjustment.activityModerate',
                        'Moderately active (×1.55)'
                      )}
                    </SelectItem>
                    <SelectItem value="heavy">
                      {t(
                        'settings.calorieGoalAdjustment.activityHeavy',
                        'Very active (×1.725)'
                      )}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {calorieGoalAdjustmentMode === 'adaptive' && (
                <p className="text-sm text-muted-foreground italic mt-[-4px]">
                  {t(
                    'settings.goalMode.adaptivePlausibilityBandHint',
                    '💡 In Adaptive mode this sets the formula baseline and the ±{{band}} {{unit}} plausibility band for each complete estimate. The displayed estimate changes gradually and returns toward the formula baseline when evidence ages, so an understated activity level can hold it down.',
                    {
                      band: Math.round(
                        convertEnergy(
                          ADAPTIVE_TDEE_CLAMP_KCAL,
                          'kcal',
                          energyUnit
                        )
                      ),
                      unit: getEnergyUnitString(energyUnit),
                    }
                  )}
                </p>
              )}
              {calorieGoalAdjustmentMode !== 'adaptive' &&
                calorieGoalAdjustmentMode !== 'tdee' && (
                  <p className="text-sm text-muted-foreground italic mt-[-4px]">
                    {activitySeparated
                      ? t(
                          'settings.goalMode.adaptiveFallbackActivitySeparated',
                          'Until Adaptive has {{days}} days of food logs, your baseline is BMR × this level, before Goal Mode is applied. Describe your activity outside the steps and workouts that are counted separately.',
                          { days: ADAPTIVE_TDEE_GOAL_MIN_DAYS }
                        )
                      : t(
                          'settings.goalMode.adaptiveFallbackActivityLevel',
                          'Until Adaptive has {{days}} days of food logs, your baseline is BMR × this level, before Goal Mode is applied, and your workouts are not added on top. Pick a level that includes your workouts.',
                          { days: ADAPTIVE_TDEE_GOAL_MIN_DAYS }
                        )}
                  </p>
                )}
              {calorieGoalAdjustmentMode === 'tdee' && (
                <>
                  <p className="text-sm text-muted-foreground italic mt-[-4px]">
                    {t(
                      'settings.calorieGoalAdjustment.tdeeActivityHint',
                      "Activity level sets the everyday activity expected today until there's a week of your own, and the BMR + active calories fallback when a device total is unavailable."
                    )}
                  </p>
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="tdee-allow-negative"
                      checked={tdeeAllowNegativeAdjustment}
                      onCheckedChange={(checked) =>
                        setTdeeAllowNegativeAdjustment(Boolean(checked))
                      }
                    />
                    <Label
                      htmlFor="tdee-allow-negative"
                      className="text-sm cursor-pointer"
                    >
                      {t(
                        'settings.calorieGoalAdjustment.allowNegativeAdjustment',
                        'Allow the fallback projection to lower the target'
                      )}
                    </Label>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Dynamic Calculation Explanation Box */}
        <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800 rounded-xl space-y-4">
          <div className="flex items-center gap-2 text-blue-800 dark:text-blue-200 font-semibold">
            <Sparkles className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <span>
              {t(
                'settings.calculationExplanation.title',
                'How your calories will be calculated'
              )}
            </span>
          </div>

          <div className="grid gap-3 text-sm">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 p-1.5 bg-orange-100 dark:bg-orange-900/40 rounded-lg">
                <Flame className="w-4 h-4 text-orange-600 dark:text-orange-400" />
              </div>
              <div>
                <p className="font-medium text-gray-900 dark:text-gray-100">
                  {t(
                    'settings.calculationExplanation.burnedTitle',
                    'Burned Calories'
                  )}
                </p>
                <p className="text-gray-600 dark:text-gray-400">
                  {adaptiveEarnBackSuppressed
                    ? t(
                        'settings.calculationExplanation.burnedAdaptive',
                        'Shown for reference. Your Adaptive target already includes your activity.'
                      )
                    : calorieGoalAdjustmentMode === 'tdee'
                      ? t(
                          'settings.calculationExplanation.burnedTdee',
                          'Device total calories (BMR + active calories fallback)'
                        )
                      : includeBmrInNetCalories
                        ? t(
                            'settings.calculationExplanation.burnedBmr',
                            'Activity + BMR (Your base metabolism)'
                          )
                        : t(
                            'settings.calculationExplanation.burnedActivity',
                            'Activity (Exercise & Steps only)'
                          )}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="mt-0.5 p-1.5 bg-green-100 dark:bg-green-900/40 rounded-lg">
                <UtensilsCrossed className="w-4 h-4 text-green-600 dark:text-green-400" />
              </div>
              <div>
                <p className="font-medium text-gray-900 dark:text-gray-100">
                  {t('settings.calculationExplanation.netTitle', 'Net Energy')}
                </p>
                <p className="text-gray-600 dark:text-gray-400">
                  {adaptiveEarnBackSuppressed &&
                  calorieGoalAdjustmentMode === 'percentage'
                    ? t(
                        'settings.calculationExplanation.netAdaptivePercentage',
                        'Not used for Remaining. To credit today’s activity, choose Dynamic and turn on "Count activity calories separately".'
                      )
                    : adaptiveEarnBackSuppressed
                      ? t(
                          'settings.calculationExplanation.netAdaptive',
                          'Not used for Remaining. Turn on "Count activity calories separately" below to credit today’s activity.'
                        )
                      : t(
                          'settings.calculationExplanation.netFormula',
                          'Eaten - Total Burned'
                        )}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="mt-0.5 p-1.5 bg-blue-100 dark:bg-blue-900/40 rounded-lg">
                <Target className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <p className="font-medium text-gray-900 dark:text-gray-100">
                  {t(
                    'settings.calculationExplanation.remainingTitle',
                    'Remaining Calories'
                  )}
                </p>
                <p className="text-gray-600 dark:text-gray-400">
                  {activitySeparated
                    ? t(
                        'settings.calculationExplanation.remainingActivitySeparated',
                        'Daily Goal - Eaten + Activity (Steps and workouts, without BMR)'
                      )
                    : adaptiveEarnBackSuppressed
                      ? t(
                          'settings.calculationExplanation.remainingAdaptive',
                          'Daily Goal - Eaten (Goal is your adjusted Adaptive TDEE)'
                        )
                      : calorieGoalAdjustmentMode === 'dynamic'
                        ? t(
                            'settings.calculationExplanation.remainingDynamic',
                            'Daily Goal - Net Energy (Your goal grows as you move)'
                          )
                        : calorieGoalAdjustmentMode === 'percentage'
                          ? t(
                              'settings.calculationExplanation.remainingPercentage',
                              'Daily Goal - (Eaten - {{pct}}% of Exercise Burned)',
                              { pct: exerciseCaloriePercentage }
                            )
                          : calorieGoalAdjustmentMode === 'tdee'
                            ? goalMode === 'weekly'
                              ? t(
                                  'settings.calculationExplanation.remainingTdeeWeekly',
                                  'Projected TDEE + Weekly adjustment − Eaten'
                                )
                              : t(
                                  'settings.calculationExplanation.remainingTdee',
                                  'Projected TDEE × Goal Mode − Eaten'
                                )
                            : calorieGoalAdjustmentMode === 'adaptive'
                              ? t(
                                  'settings.calculationExplanation.remainingAdaptive',
                                  'Daily Goal - Eaten (Goal is your adjusted Adaptive TDEE)'
                                )
                              : t(
                                  'settings.calculationExplanation.remainingFixed',
                                  'Daily Goal - Eaten (Activity does not change your budget)'
                                )}
                </p>
              </div>
            </div>
          </div>

          <div className="pt-2 text-sm text-blue-700/70 dark:text-blue-300/60 italic border-t border-blue-100 dark:border-blue-800">
            {activitySeparated
              ? t(
                  'settings.calculationExplanation.activitySeparatedFootnote',
                  'After saving, the adaptive baseline excludes historical activity; today’s steps and workouts are credited once without BMR. Server-derived preview values use your saved settings.'
                )
              : adaptiveEarnBackSuppressed
                ? t(
                    'settings.calorieGoalAdjustment.adaptiveEarnBack',
                    'Adaptive targets already include activity. Remaining calories are Target minus Eaten. Exercise earn-back applies only to Manual targets.'
                  )
                : calorieGoalAdjustmentMode === 'dynamic'
                  ? t(
                      'settings.calculationExplanation.dynamicFootnote',
                      '* Ideal for fueling workouts and active recovery.'
                    )
                  : calorieGoalAdjustmentMode === 'percentage'
                    ? t(
                        'settings.calculationExplanation.percentageFootnote',
                        '* Creates a safety buffer to avoid overeating from over-estimated calorie burns.'
                      )
                    : calorieGoalAdjustmentMode === 'tdee'
                      ? t(
                          'settings.calculationExplanation.tdeeFootnote',
                          '* Sync total calories from Health Connect, Garmin or Polar. The projection converges with the device total at midnight; BMR plus active calories is used as a fallback.'
                        )
                      : calorieGoalAdjustmentMode === 'adaptive'
                        ? t(
                            'settings.calculationExplanation.adaptiveEstimateFootnote',
                            '* Gradually adjusts your Daily Goal using estimates from food and weight records. Weight fluctuations and incomplete logs add uncertainty.'
                          )
                        : t(
                            'settings.calculationExplanation.fixedFootnote',
                            '* Ideal for strict caloric deficits and weight management.'
                          )}
          </div>
        </div>
      </div>

      {/* Goal Mode Selection Section */}
      <div className="pt-4 border-t">
        <Label className="text-base font-semibold mb-1 block">
          {t('settings.goalMode.title', 'Goal Mode')}
        </Label>
        <p className="text-sm text-muted-foreground mb-4">
          {t(
            'settings.goalMode.subtitle',
            'Adjust your daily calorie target based on your body composition goal.'
          )}
          {dietPhases?.status.current && (
            <span className="block mt-1 font-medium text-foreground">
              {t(
                'settings.goalMode.dietPhaseActive',
                "A diet phase sets your Goal Mode today, so today's target in the Diary uses the phase's weekly change. The setting and preview here apply on days outside your phases (Goals → Diet Phases)."
              )}
            </span>
          )}
          {calorieGoalAdjustmentMode === 'tdee' && (
            <span className="block mt-1">
              {t(
                'settings.goalMode.deviceProjectionHint',
                'In Device Projection mode, this adjustment is applied directly to the projected device TDEE.'
              )}
            </span>
          )}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <div>
            <Label htmlFor="goal-mode-select">
              {t('settings.goalMode.goalModeLabel', 'Goal Mode')}
            </Label>
            <Select
              value={goalMode}
              onValueChange={(value: GoalMode) => {
                setGoalMode(value);
                setWeeklyRateValid(true);
              }}
            >
              <SelectTrigger id="goal-mode-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="weekly">
                  {t('settings.goalMode.weekly', 'Weekly weight change')}
                </SelectItem>
                <SelectItem value="maintain">
                  {t('settings.goalMode.modeMaintain', 'Maintain (0%)')}
                </SelectItem>
                <SelectItem value="recomp">
                  {t(
                    isGoalModeUnreachable('recomp')
                      ? 'settings.goalMode.bodyRecomposition10Unreachable'
                      : 'settings.goalMode.bodyRecomposition10',
                    isGoalModeUnreachable('recomp')
                      ? 'Body Recomposition (-10%) — not reachable'
                      : 'Body Recomposition (-10%)'
                  )}
                </SelectItem>
                <SelectItem value="cut">
                  {t(
                    isGoalModeUnreachable('cut')
                      ? 'settings.goalMode.cut15Unreachable'
                      : 'settings.goalMode.cut15',
                    isGoalModeUnreachable('cut')
                      ? 'Cut (-15%) — not reachable'
                      : 'Cut (-15%)'
                  )}
                </SelectItem>
                <SelectItem value="high_cut">
                  {t(
                    isGoalModeUnreachable('high_cut')
                      ? 'settings.goalMode.highCut20Unreachable'
                      : 'settings.goalMode.highCut20',
                    isGoalModeUnreachable('high_cut')
                      ? 'High Cut (-20%) — not reachable'
                      : 'High Cut (-20%)'
                  )}
                </SelectItem>
                <SelectItem value="lean_bulk">
                  {t('settings.goalMode.modeLeanBulk', 'Lean Bulk (+10%)')}
                </SelectItem>
                <SelectItem value="bulk">
                  {t('settings.goalMode.modeBulk', 'Bulk (+20%)')}
                </SelectItem>
                <SelectItem value="manual">
                  {t('settings.goalMode.modeManual', 'Manual (Custom %)')}
                </SelectItem>
              </SelectContent>
            </Select>
            {deficitCeilingPercent != null && (
              <p className="text-xs text-muted-foreground mt-1.5">
                {/* Name the baseline the goal uses. Activity level also sets the
                    formula inputs and plausibility band of the gradual estimate. */}
                {goalMode === 'weekly'
                  ? t('settings.goalMode.weeklyCeilingHintWithUnit', {
                      defaultValue:
                        'At this baseline and safety floor, the largest projected loss is about {{rate}} per week. Larger requests are limited by the safety floor.',
                      rate: formatWeeklyGoalRateWithUnit(
                        (previewResult.baselineTdee *
                          deficitCeilingPercent *
                          7) /
                          (100 * ENERGY_DENSITY_KCAL_PER_KG),
                        weightUnit,
                        i18n.resolvedLanguage ?? i18n.language
                      ),
                    })
                  : previewResult.insufficientHistory
                    ? t(
                        'settings.goalMode.deficitCeilingHintEstimated',
                        'At your current activity level the deepest reachable deficit is about {{percent}}%. Deeper modes are raised to your safety floor.',
                        { percent: deficitCeilingPercent.toFixed(0) }
                      )
                    : t(
                        'settings.goalMode.deficitCeilingHintMeasured',
                        'Based on your estimated TDEE, the deepest reachable deficit is about {{percent}}%. Deeper modes are raised to your safety floor.',
                        { percent: deficitCeilingPercent.toFixed(0) }
                      )}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="calculation-method-select">
              {t(
                'settings.goalMode.calculationMethodLabel',
                'Calculation Method'
              )}
            </Label>
            <Select
              value={goalModeCalculationMethod}
              onValueChange={(value: GoalModeCalculationMethod) =>
                setGoalModeCalculationMethod(value)
              }
            >
              <SelectTrigger id="calculation-method-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="adaptive">
                  {t('settings.goalMode.methodAdaptive', 'Adaptive')}
                </SelectItem>
                <SelectItem value="manual">
                  {t('settings.goalMode.methodManual', 'Manual')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {goalMode === 'weekly' && (
          <WeeklyWeightGoalInput
            key={contextGoalModeWeeklyChangeKg ?? 0}
            value={goalModeWeeklyChangeKg}
            weightUnit={weightUnit}
            onChange={setGoalModeWeeklyChangeKg}
            onValidityChange={setWeeklyRateValid}
            disabled={isSaving}
          />
        )}

        <WorkoutRefuelSettings
          rules={{
            calorie_goal_adjustment_mode: calorieGoalAdjustmentMode,
            goal_mode_calculation_method: goalModeCalculationMethod,
            adaptive_activity_separate: adaptiveActivitySeparate,
            calorie_cycling_mode: calorieCycling.mode,
            calorie_cycling_offsets: calorieCycling.offsets,
          }}
          percentage={workoutRefuelPercentage}
          onChange={setWorkoutRefuelPercentage}
          weightUnit={weightUnit}
          formatEnergy={(kcal) =>
            `${Math.round(convertEnergy(kcal, 'kcal', energyUnit))} ${getEnergyUnitString(energyUnit)}`
          }
        />

        <div className="mb-4 rounded-lg border p-3 space-y-2">
          <Label htmlFor="calorie-burn-dedup-mode">
            {t(
              'calculationSettings.calorieBurnDedupMode',
              'Calorie burn deduplication'
            )}
          </Label>
          <Select
            value={calorieBurnDedupMode}
            onValueChange={(value: CalorieBurnDedupMode) =>
              setCalorieBurnDedupMode(value)
            }
          >
            <SelectTrigger id="calorie-burn-dedup-mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">
                {t('calculationSettings.calorieBurnDedupModeOff', 'Off')}
              </SelectItem>
              <SelectItem value="prefer_wearable">
                {t(
                  'calculationSettings.calorieBurnDedupModePreferWearable',
                  'Prefer wearable / synced workouts'
                )}
              </SelectItem>
              <SelectItem value="prefer_sparky">
                {t(
                  'calculationSettings.calorieBurnDedupModePreferSparky',
                  'Prefer SparkyFitness logged workouts'
                )}
              </SelectItem>
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">
            {t(
              'calculationSettings.calorieBurnDedupModeHint',
              'When the same workout is logged here and synced from a watch or health app, count only the chosen source. Off adds both.'
            )}
          </p>
        </div>

        <div className="mb-4 rounded-lg border p-3 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="adjust-macros-with-exercise">
              {t(
                'calculationSettings.adjustMacrosWithExercise',
                'Adjust macro goals with exercise calories'
              )}
            </Label>
            <Switch
              id="adjust-macros-with-exercise"
              checked={adjustMacrosWithExercise}
              onCheckedChange={setAdjustMacrosWithExercise}
              aria-describedby="adjust-macros-with-exercise-hint"
            />
          </div>
          <p
            id="adjust-macros-with-exercise-hint"
            className="text-sm text-muted-foreground"
          >
            {t(
              'calculationSettings.adjustMacrosWithExerciseHint',
              'Raise your macro targets when exercise adds calories to your day. Follows your exercise earn-back setting. Changes apply from today; earlier days keep their setting.'
            )}
          </p>
          {adjustMacrosWithExercise && (
            <ExerciseMacroSplitSettings
              status={exerciseMacroSplitStatus({
                calorie_goal_adjustment_mode: calorieGoalAdjustmentMode,
                exercise_calorie_percentage: exerciseCaloriePercentage,
                goal_mode_calculation_method: goalModeCalculationMethod,
                adaptive_activity_separate: adaptiveActivitySeparate,
              })}
              mode={exerciseMacroSplitMode}
              onModeChange={setExerciseMacroSplitMode}
              inputs={exerciseSplitInputs}
              onInputsChange={setExerciseSplitInputs}
            />
          )}
        </div>

        <div className="mb-4 rounded-lg border p-3 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="auto-update-macros-with-weigh-in">
              {t(
                'calculationSettings.autoUpdateMacrosWithWeighIn',
                'Auto-update g/kg macro goals after weigh-ins'
              )}
            </Label>
            <Switch
              id="auto-update-macros-with-weigh-in"
              checked={autoUpdateMacrosWithWeighIn}
              onCheckedChange={setAutoUpdateMacrosWithWeighIn}
              aria-describedby="auto-update-macros-with-weigh-in-hint"
            />
          </div>
          <p
            id="auto-update-macros-with-weigh-in-hint"
            className="text-sm text-muted-foreground"
          >
            {t(
              'calculationSettings.autoUpdateMacrosWithWeighInHint',
              'Automatically recalculate body-weight (g/kg) macro targets when a new weigh-in is logged or synced. Gram and percentage goals stay unchanged. Changes apply from today; earlier days keep their setting.'
            )}
          </p>
        </div>

        {/* Custom Percentage Input (visible only for Manual mode) */}
        {calorieGoalAdjustmentMode === 'dynamic' &&
          goalModeCalculationMethod === 'adaptive' && (
            <div className="mb-4 rounded-lg border p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="adaptive-activity-separate">
                  {t(
                    'settings.goalMode.adaptiveActivitySeparate',
                    'Count activity calories separately'
                  )}
                </Label>
                <Switch
                  id="adaptive-activity-separate"
                  checked={adaptiveActivitySeparate}
                  onCheckedChange={setAdaptiveActivitySeparate}
                  aria-describedby="adaptive-activity-separate-hint"
                />
              </div>
              <p
                id="adaptive-activity-separate-hint"
                className="text-sm text-muted-foreground"
              >
                {t(
                  'settings.goalMode.adaptiveActivitySeparateHint',
                  'After saving, learn a baseline excluding historical activity and credit today’s steps and workouts once, without adding BMR again. This needs consistent food, weight, step and workout history. Until enough history is available, use BMR × your non-workout activity multiplier.'
                )}
              </p>
            </div>
          )}
        {goalMode === 'manual' && (
          <div className="mb-4 flex items-center gap-3">
            <Percent className="w-4 h-4 text-muted-foreground" />
            <Label
              htmlFor="goal-mode-custom-percentage"
              className="text-sm whitespace-nowrap"
            >
              {t(
                'settings.goalMode.customPercentageLabel',
                'Custom percentage:'
              )}
            </Label>
            {/* Bounded wrapper: a number Input renders inside its own w-full div
                (for the stepper arrows), which would otherwise stretch the row
                and push the trailing '%' and hint to the far edge. */}
            <div className="w-20 shrink-0">
              <Input
                id="goal-mode-custom-percentage"
                type="number"
                step="1"
                min={-MAX_GOAL_MODE_PERCENTAGE}
                max={MAX_GOAL_MODE_PERCENTAGE}
                value={customPercentageInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  // Keep the raw string so partial entries stay typable: '-' and
                  // '' are both NaN, and clamping them would eat the minus sign
                  // before the user can finish typing a negative value.
                  setCustomPercentageInput(raw);
                  if (raw === '' || raw === '-') {
                    setGoalModeCustomPercentage(0);
                    return;
                  }
                  // Round on commit: the server and the Zod schema both
                  // require an integer, so a float would only surface as a
                  // generic "failed to save" toast.
                  const parsed = Math.round(Number(raw));
                  if (Number.isNaN(parsed)) return;
                  setGoalModeCustomPercentage(
                    Math.min(
                      MAX_GOAL_MODE_PERCENTAGE,
                      Math.max(-MAX_GOAL_MODE_PERCENTAGE, parsed)
                    )
                  );
                }}
                onBlur={() => {
                  // Snap the display back to the clamped, committed value.
                  setCustomPercentageInput(String(goalModeCustomPercentage));
                }}
                className="w-20"
              />
            </div>
            <span className="text-sm text-muted-foreground">%</span>
            <span className="text-sm text-muted-foreground">
              {t(
                'settings.goalMode.customPercentageHint',
                'Positive adds calories (surplus), negative cuts them (deficit).'
              )}
              {isGoalModeUnreachable('manual') && (
                <span className="block text-amber-600 dark:text-amber-400">
                  {t(
                    'settings.goalMode.customPercentageUnreachable',
                    'Deeper than the ~{{percent}}% your safety floor allows; the target will be raised to that floor.',
                    { percent: deficitCeilingPercent!.toFixed(0) }
                  )}
                </span>
              )}
            </span>
          </div>
        )}

        <div className="mb-4 rounded-lg border border-border bg-muted/30 p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="calorie-safety-floor-mode">
                {goalMode === 'weekly'
                  ? t(
                      'settings.goalMode.weeklySafetyFloorModeLabel',
                      'Calorie safety floor'
                    )
                  : t(
                      'settings.goalMode.safetyFloorModeLabel',
                      'Adaptive Safety Floor'
                    )}
              </Label>
              <Select
                disabled={isChild}
                value={calorieSafetyFloorMode}
                onValueChange={(value: CalorieSafetyFloorMode) =>
                  setCalorieSafetyFloorMode(value)
                }
              >
                <SelectTrigger id="calorie-safety-floor-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">
                    {t(
                      'settings.goalMode.safetyFloorStandard',
                      'Standard (RMR / clinical minimum)'
                    )}
                  </SelectItem>
                  <SelectItem value="custom">
                    {t('settings.goalMode.safetyFloorCustom', 'Custom minimum')}
                  </SelectItem>
                  <SelectItem value="disabled">
                    {t('settings.goalMode.safetyFloorDisabled', 'Disabled')}
                  </SelectItem>
                </SelectContent>
              </Select>
              {isChild && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(
                    'settings.goalMode.safetyFloorChild',
                    'Child accounts always keep the standard safety floor.'
                  )}
                </p>
              )}
            </div>

            {calorieSafetyFloorMode === 'custom' && (
              <div>
                <Label htmlFor="calorie-safety-floor-value">
                  {t(
                    'settings.goalMode.customMinimum',
                    'Custom minimum ({{energyUnitString}})',
                    { energyUnitString: getEnergyUnitString(energyUnit) }
                  )}
                </Label>
                <Input
                  id="calorie-safety-floor-value"
                  type="number"
                  step="1"
                  min={Math.round(
                    convertEnergy(MIN_CALORIE_SAFETY_FLOOR, 'kcal', energyUnit)
                  )}
                  max={Math.round(
                    convertEnergy(MAX_CALORIE_SAFETY_FLOOR, 'kcal', energyUnit)
                  )}
                  value={calorieSafetyFloorInput}
                  onChange={(event) => {
                    const raw = event.target.value;
                    setCalorieSafetyFloorInput(raw);
                    if (raw.trim() === '') return;
                    const parsed = Number(raw);
                    if (!Number.isFinite(parsed)) return;
                    setCalorieSafetyFloorValue(
                      Math.round(convertEnergy(parsed, energyUnit, 'kcal'))
                    );
                  }}
                  onBlur={() => {
                    const clamped = Math.min(
                      MAX_CALORIE_SAFETY_FLOOR,
                      Math.max(
                        MIN_CALORIE_SAFETY_FLOOR,
                        calorieSafetyFloorValue
                      )
                    );
                    setCalorieSafetyFloorValue(clamped);
                    setCalorieSafetyFloorInput(
                      String(
                        Math.round(convertEnergy(clamped, 'kcal', energyUnit))
                      )
                    );
                  }}
                />
              </div>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {calorieSafetyFloorMode === 'standard'
              ? t(
                  'settings.goalMode.safetyFloorStandardHint',
                  'Uses the higher of your estimated RMR and the clinical minimum (1,200 kcal for females, 1,500 kcal for males).'
                )
              : calorieSafetyFloorMode === 'custom'
                ? t(
                    'settings.goalMode.safetyFloorCustomHint',
                    'Replaces the standard floor with your chosen minimum. Health recommendations remain visible.'
                  )
                : t(
                    'settings.goalMode.safetyFloorDisabledHint',
                    'Stops automatic target clamping. Health warnings remain visible; consider medical guidance for very low targets.'
                  )}
          </p>
        </div>

        <CalorieCyclingSettings
          mode={calorieCycling.mode}
          offsets={calorieCycling.offsets}
          onChange={setCalorieCycling}
          available={cyclingAvailable}
          pausedByWeeklyPlan={Boolean(
            weeklyGoalPlanInForce(weeklyGoalPlans ?? [], todayStr)
          )}
          baseTarget={cyclingBaseTarget}
          floor={cyclingFloor}
          firstDayOfWeek={firstDayOfWeek ?? 0}
          todayWeekday={todayWeekday}
          selectedDay={cyclingDay}
          onSelectDay={setPickedCyclingDay}
          convertEnergy={convertEnergy}
          energyUnit={energyUnit}
          energyUnitString={getEnergyUnitString(energyUnit)}
        />

        <WeeklyCalorieBudgetSettings
          enabled={weeklyBudget.enabled}
          maxShiftPercent={weeklyBudget.maxShiftPercent}
          onChange={setWeeklyBudget}
        />
        {!isActingOnBehalf && (
          <BreastfeedingSettings
            mode={breastfeedingMode}
            onModeChange={setBreastfeedingMode}
            birthDate={babyBirthDate}
            onBirthDateChange={setBabyBirthDate}
            overrideText={overrideText}
            onOverrideTextChange={setOverrideText}
            overrideInvalid={overrideInvalid}
            birthDateInvalid={birthDateInvalid}
            today={todayForBreastfeeding}
            energy={lactation}
            formatEnergy={(kcal) =>
              `${Math.round(convertEnergy(kcal, 'kcal', energyUnit))} ${getEnergyUnitString(energyUnit)}`
            }
            energyUnitString={getEnergyUnitString(energyUnit)}
          />
        )}

        {/* Live Preview & Diagnostics Callouts */}
        <div className="space-y-3">
          {/* Live Preview Panel */}
          <div className="p-4 bg-muted/50 dark:bg-muted/30 border border-border rounded-xl space-y-2">
            <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              {t('settings.goalMode.livePreview', 'Live Preview Calculation')}
            </p>
            {/* Adaptive TDEE is computed on the server from the *saved*
                preferences, so an unsaved edit cannot move it or anything derived
                from it. BMR and body fat are worked out here and do update as you
                type, which makes the split invisible without saying so. */}
            <p className="text-xs text-muted-foreground italic">
              {t(
                'settings.goalMode.livePreviewSavedNote',
                'BMR and body fat update as you change settings. Expenditure is calculated on the server from your saved settings, so it and the final target only change after you save.'
              )}
            </p>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 text-sm">
              <div>
                <span className="text-muted-foreground">{baselineLabel}:</span>{' '}
                <span className="font-semibold">
                  {Math.round(
                    convertEnergy(
                      previewResult.baselineTdee,
                      'kcal',
                      energyUnit
                    )
                  )}{' '}
                  {getEnergyUnitString(energyUnit)}
                </span>
              </div>
              <div className="hidden md:block text-muted-foreground">→</div>
              <div>
                <span className="text-muted-foreground">
                  {previewResult.isGainGoal
                    ? t('settings.goalMode.appliedSurplus', 'Applied Surplus:')
                    : previewResult.appliedDeficit === 0
                      ? t(
                          'settings.goalMode.appliedAdjustment',
                          'Applied Adjustment:'
                        )
                      : t(
                          'settings.goalMode.appliedDeficit',
                          'Applied Deficit:'
                        )}
                </span>{' '}
                <span
                  className={`font-semibold ${
                    previewResult.appliedDeficit === 0
                      ? 'text-muted-foreground'
                      : previewResult.isGainGoal
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {/* No sign at zero: "-0 kcal (0%)" reads as an error. */}
                  {`${
                    previewResult.appliedDeficit === 0
                      ? ''
                      : previewResult.isGainGoal
                        ? '+'
                        : '-'
                  }${Math.abs(
                    Math.round(
                      convertEnergy(
                        previewResult.appliedDeficit,
                        'kcal',
                        energyUnit
                      )
                    )
                  )}`}{' '}
                  {getEnergyUnitString(energyUnit)}
                  {goalMode !== 'weekly' &&
                    ` (${Math.abs(Math.round(deficitPct * 100))}%)`}
                </span>
              </div>
              {cyclingToday && (
                <>
                  <div className="hidden md:block text-muted-foreground">→</div>
                  <div data-testid="calorie-cycling-today">
                    <span className="text-muted-foreground">
                      {t(
                        'settings.calorieCycling.previewStep',
                        'Calorie cycling ({{day}}):',
                        { day: todayWeekdayName }
                      )}
                    </span>{' '}
                    <span
                      className={`font-semibold ${
                        cyclingToday.delta > 0
                          ? 'text-green-600 dark:text-green-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {cyclingToday.delta > 0 ? '+' : '−'}
                      {Math.round(
                        convertEnergy(
                          Math.abs(cyclingToday.delta),
                          'kcal',
                          energyUnit
                        )
                      )}{' '}
                      {getEnergyUnitString(energyUnit)}
                    </span>
                  </div>
                </>
              )}
              <div className="hidden md:block text-muted-foreground">→</div>
              <div>
                <span className="text-muted-foreground">
                  {cyclingToday && cyclingDay !== todayWeekday
                    ? t(
                        'settings.calorieCycling.previewTargetForDay',
                        'Daily Calorie Target ({{day}}):',
                        { day: todayWeekdayName }
                      )
                    : t(
                        'settings.goalMode.dailyCalorieTarget',
                        'Daily Calorie Target:'
                      )}
                </span>{' '}
                <span className="font-bold text-base text-primary">
                  {Math.round(
                    convertEnergy(
                      cyclingToday?.target ?? targetWithoutCycling,
                      'kcal',
                      energyUnit
                    )
                  )}{' '}
                  {getEnergyUnitString(energyUnit)}
                </span>
              </div>
            </div>

            {/* Measured adaptive TDEE — independent of goal mode and method */}
            {measuredAdaptiveTdee != null && (
              <p className="text-sm text-muted-foreground">
                <Trans
                  i18nKey="settings.goalMode.measuredAdaptiveTDEEDoesNot"
                  defaults={
                    'Measured Adaptive TDEE: <span>{{energy}} {{energyUnitString}}</span> (does not change with Goal Mode)'
                  }
                  values={{
                    energy: Math.round(
                      convertEnergy(measuredAdaptiveTdee, 'kcal', energyUnit)
                    ),
                    energyUnitString: getEnergyUnitString(energyUnit),
                  }}
                  components={{ span: <span className="font-medium" /> }}
                />
              </p>
            )}

            {/* Projected Weekly Loss Rate */}
            {goalMode !== 'maintain' && (
              <div className="pt-2 border-t border-border/60 text-sm flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {goalMode === 'weekly'
                      ? t(
                          'settings.goalMode.projectedWeeklyChange',
                          'Projected weekly change:'
                        )
                      : previewResult.isGainGoal
                        ? t(
                            'settings.goalMode.projectedWeeklyGain',
                            'Projected weekly gain:'
                          )
                        : t(
                            'settings.goalMode.projectedWeeklyLoss',
                            'Projected weekly loss:'
                          )}
                  </span>
                  <span className="font-semibold">
                    ~
                    {formatProjectedLoss(
                      goalMode === 'weekly'
                        ? previewResult.projectedWeeklyChangeKg
                        : Math.abs(previewResult.projectedWeeklyChangeKg)
                    )}
                  </span>
                  <span className="text-muted-foreground">
                    {t('settings.goalMode.perWeek', '/ week')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {t('settings.goalMode.rate', 'Rate:')}
                  </span>
                  <span
                    className={`font-semibold px-2 py-0.5 rounded-full text-xs ${
                      previewResult.safetyZone === 'green'
                        ? 'bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-300'
                        : previewResult.safetyZone === 'yellow'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                          : 'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300'
                    }`}
                  >
                    {t('settings.goalMode.bodyWeightRate', {
                      defaultValue: '{{percent}}% of body weight / week',
                      percent:
                        previewResult.projectedWeeklyChangePercent.toFixed(2),
                    })}
                  </span>
                </div>
              </div>
            )}

            {/* Detailed Calculation Breakdown */}
            <div className="pt-3 border-t border-border/60 space-y-2.5">
              <CalorieTargetBreakdown
                defaultOpen
                adaptiveActivitySeparate={previewActivitySeparated}
                previewResult={previewResult}
                adaptiveTdeeData={adaptiveTdeeData}
                bmrAlgorithm={bmrAlgorithm}
                bodyFatAlgorithm={bodyFatAlgorithm}
                displayWeight={weightKg || 70}
                displayHeight={heightCm || 170}
                displayAge={age}
                displayGender={gender}
                displayBodyFat={bodyFat ?? undefined}
                displayWaist={displayWaist ?? undefined}
                displayNeck={displayNeck ?? undefined}
                displayHips={displayHips ?? undefined}
                goalMode={goalMode}
                goalModeCalculationMethod={goalModeCalculationMethod}
                goalModeCustomPercentage={goalModeCustomPercentage}
                goalModeWeeklyChangeKg={goalModeWeeklyChangeKg}
                calorieGoalAdjustmentMode={calorieGoalAdjustmentMode}
                rawManualGoal={rawManualGoal}
                adjustedManualGoal={currentGoalBase}
                activityMultiplier={activityMultiplier}
                bmrSource={measuredBmr != null ? 'measured' : undefined}
                breastfeeding={
                  lactation.status === 'off' ? undefined : lactation
                }
                calorieCycling={
                  cyclingToday
                    ? {
                        status: 'active',
                        baseTarget: Math.round(cyclingBaseTarget),
                        target: cyclingToday.target,
                        delta: cyclingToday.delta,
                        dayType: cyclingToday.delta > 0 ? 'high' : 'low',
                        floor: cyclingFloor,
                        clampedToFloor: cyclingToday.clampedToFloor,
                      }
                    : undefined
                }
              />
            </div>
          </div>

          {/* Coaching Tip */}
          {coachingAdvice && (
            <div
              className={`p-4 border rounded-xl space-y-2 ${coachingAdvice.style}`}
            >
              <div className="flex items-center gap-2 font-semibold text-sm">
                {coachingAdvice.icon}
                <span>{coachingAdvice.title}</span>
              </div>
              <p className="text-sm leading-relaxed opacity-95">
                {coachingAdvice.text}
              </p>
              {goalModeCalculationMethod === 'adaptive' &&
                previewResult.insufficientHistory && (
                  <p className="mt-2 text-sm opacity-80 border-t border-current/20 pt-2 flex items-start gap-1">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      {t('settings.goalMode.estimatedTargetNote', {
                        defaultValue:
                          'Note: This target is currently based on an estimated activity level. After {{required}}+ days of weight and calorie data, SparkyFitness will calculate a more personalized adaptive TDEE.',
                        required: ADAPTIVE_TDEE_GOAL_MIN_DAYS,
                      })}
                    </span>
                  </p>
                )}
            </div>
          )}

          {/* Warning callouts */}
          {showSafetyCallouts &&
            hasValidRmr &&
            safetyCheckTarget < previewResult.rmr &&
            safetyCheckTarget >= previewResult.absoluteFloorValue && (
              <div className="p-4 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-xl flex gap-3 text-sm text-amber-800 dark:text-amber-300">
                <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {t(
                      'settings.goalMode.minimumMetabolismWarningTitle',
                      'Safety Alert: Calorie target below minimum metabolism'
                    )}
                  </p>
                  <p className="text-sm text-amber-700 dark:text-amber-400/80 leading-relaxed">
                    {t(
                      'settings.goalMode.minimumMetabolismWarningText',
                      'Your calorie target is below your estimated minimum metabolism (RMR). This may not be sustainable long-term. Consider selecting a less aggressive Goal Mode or enabling a Standard or Custom safety floor.'
                    )}
                  </p>
                </div>
              </div>
            )}

          {/* Absolute Floor Danger Callout */}
          {showSafetyCallouts &&
            safetyCheckTarget < previewResult.absoluteFloorValue && (
              <div className="p-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-xl flex gap-3 text-sm text-red-800 dark:text-red-300">
                <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {t(
                      'settings.goalMode.absoluteFloorWarningTitle',
                      'Critical Health Alert: Calorie target below absolute floor'
                    )}
                  </p>
                  <p className="text-sm text-red-700 dark:text-red-400/80 leading-relaxed">
                    {t('settings.goalMode.absoluteFloorWarningText', {
                      defaultValue:
                        'Your calorie target is below the clinical absolute safety floor of {{floor}}/day. Deficits below this level are generally not recommended without direct medical supervision.',
                      floor:
                        energyUnit === 'kcal'
                          ? `${previewResult.absoluteFloorValue} kcal`
                          : `${Math.round(
                              convertEnergy(
                                previewResult.absoluteFloorValue,
                                'kcal',
                                'kJ'
                              )
                            )} kJ`,
                    })}
                  </p>
                </div>
              </div>
            )}

          {/* Safety floor clamp — explain the override instead of applying it silently */}
          {previewResult.wasClampedToFloor && (
            <div className="p-4 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-xl flex gap-3 text-sm text-amber-800 dark:text-amber-300">
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {t(
                    'settings.goalMode.raisedToFloorTitle',
                    'Target raised to your safety minimum'
                  )}
                </p>
                <p className="text-sm text-amber-700 dark:text-amber-400/80 leading-relaxed">
                  {t('settings.goalMode.clampExplanation', {
                    defaultValue:
                      'The deficit you selected works out to {{target}} {{unit}}, which is below your {{floorDescription}} of {{floor}} {{unit}}, so your target has been raised to that minimum.',
                    target: Math.round(
                      convertEnergy(previewResult.target, 'kcal', energyUnit)
                    ),
                    unit: getEnergyUnitString(energyUnit),
                    floorDescription:
                      previewResult.clampedFloorSource === 'rmr'
                        ? t(
                            'settings.goalMode.estimatedRmrDescription',
                            'estimated resting metabolism (RMR)'
                          )
                        : previewResult.clampedFloorSource === 'custom'
                          ? t(
                              'settings.calorieBreakdown.customFloorDescription',
                              'configured custom safety floor'
                            )
                          : t(
                              'settings.goalMode.absoluteFloorDescription',
                              'absolute safety floor'
                            ),
                    floor: Math.round(
                      convertEnergy(
                        previewResult.finalTarget,
                        'kcal',
                        energyUnit
                      )
                    ),
                  })}
                  {previewResult.maxFeasibleDeficitPercent != null && (
                    <>
                      {' '}
                      {t('settings.goalMode.largestFeasibleDeficit', {
                        defaultValue:
                          'The largest deficit that fits above your minimum is about {{percent}}%',
                        percent:
                          previewResult.maxFeasibleDeficitPercent.toFixed(0),
                      })}
                      {previewResult.insufficientHistory
                        ? t(
                            'settings.goalMode.clampAdviceEstimated',
                            '. Check that your Activity Level is not understated: it sets the formula baseline and plausibility limits used throughout Adaptive TDEE’s gradual calculation.'
                          )
                        : t(
                            'settings.goalMode.clampAdviceMeasured',
                            '. With Adaptive TDEE, Activity Level still sets the formula baseline and plausibility limits and affects the gradual return to that baseline as evidence ages.'
                          )}
                    </>
                  )}
                </p>
                <p className="text-sm text-amber-700/80 dark:text-amber-400/70 leading-relaxed">
                  {goalMode === 'weekly'
                    ? t(
                        'settings.goalMode.weeklyFloorApplies',
                        'Weekly weight targets use your configured safety floor with either calculation method.'
                      )
                    : t(
                        'settings.goalMode.manualFloorWarning',
                        'The Manual calculation method does not apply this floor — it warns instead of overriding.'
                      )}
                </p>
              </div>
            </div>
          )}

          {/* Extreme rate-of-change callout */}
          {goalMode !== 'maintain' && previewResult.safetyZone === 'red' && (
            <div className="p-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-xl flex gap-3 text-sm text-red-800 dark:text-red-300">
              <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                {previewResult.isGainGoal ? (
                  <>
                    <p className="font-semibold">
                      {t(
                        'settings.goalMode.unsafeGainTitle',
                        'Unsafe Weight Gain Rate'
                      )}
                    </p>
                    <p className="text-sm text-red-700 dark:text-red-400/80 leading-relaxed">
                      {t(
                        'settings.goalMode.unsafeGainText',
                        'Gaining more than 0.5% of body weight per week means most of the added weight will be fat rather than muscle. A slower surplus builds a similar amount of muscle with far less fat gain.'
                      )}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold">
                      {t(
                        'settings.goalMode.unsafeLossTitle',
                        'Unsafe Weight Loss Rate'
                      )}
                    </p>
                    <p className="text-sm text-red-700 dark:text-red-400/80 leading-relaxed">
                      {t(
                        'settings.goalMode.unsafeLossText',
                        'Losing more than 1.5% of body weight per week is considered excessive. This rate dramatically increases risks of severe muscle loss, lethargy, hormonal imbalances, and nutritional deficiencies. Please choose a less aggressive goal mode.'
                      )}
                    </p>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Adaptive History Info Banner */}
          {goalModeCalculationMethod === 'adaptive' &&
            previewResult.insufficientHistory && (
              <div className="p-4 bg-blue-50/50 dark:bg-blue-950/15 border border-blue-100 dark:border-blue-900/50 rounded-xl flex gap-3 text-sm text-blue-800 dark:text-blue-300">
                <Info className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-sm">
                    {t(
                      'settings.goalMode.awaitingCalibrationTitle',
                      'Awaiting Adaptive TDEE Calibration'
                    )}
                  </p>
                  <p className="text-sm text-blue-700/90 dark:text-blue-400/80 leading-relaxed">
                    {t(
                      'settings.goalMode.adaptiveFallbackDescription',
                      'Fallback is being used while usable weight and food history is collected. Incomplete days and scale-weight fluctuations still add uncertainty; sufficient logs allow an estimate rather than a direct measurement of metabolism.'
                    )}
                  </p>
                  <ul className="list-disc pl-4 text-sm text-blue-700/80 dark:text-blue-400/70 space-y-0.5 mt-1">
                    <li>
                      {t(
                        'settings.goalMode.adaptiveWeightIntervalTip',
                        'Log actual weights at consistent times, keeping food records across the observed period.'
                      )}
                    </li>
                    <li>
                      {t(
                        'settings.goalMode.adaptiveFoodIntervalTip',
                        'Log food as completely as possible; a qualifying date can still be partial.'
                      )}
                    </li>
                  </ul>
                </div>
              </div>
            )}
        </div>
      </div>

      {/* Nutrient Calculation Algorithms */}
      <div className="border-t pt-4 mt-4">
        <h3 className="text-lg font-semibold mb-4">
          {t(
            'settings.nutrientAlgorithms.title',
            'Nutrient Calculation Algorithms'
          )}
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="fat-breakdown-algorithm">
              {t(
                'settings.nutrientAlgorithms.fatTitle',
                'Fat Breakdown Algorithm'
              )}
            </Label>
            <Select
              value={fatBreakdownAlgorithm}
              onValueChange={(value: FatBreakdownAlgorithm) =>
                setFatBreakdownAlgorithm(value)
              }
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t(
                    'settings.nutrientAlgorithms.selectFat',
                    'Select Fat Breakdown Algorithm'
                  )}
                />
              </SelectTrigger>
              <SelectContent>
                {Object.values(FatBreakdownAlgorithm).map((alg) => (
                  <SelectItem key={alg} value={alg}>
                    {t(
                      `settings.nutrientAlgorithms.labels.${alg}`,
                      FatBreakdownAlgorithmLabels[alg]
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground mt-1">
              {t(
                'settings.nutrientAlgorithms.fatHint',
                'How to distribute dietary fat into saturated, poly, mono, and trans fats.'
              )}
            </p>
          </div>

          <div>
            <Label htmlFor="mineral-calculation-algorithm">
              {t(
                'settings.nutrientAlgorithms.mineralTitle',
                'Mineral Calculation Algorithm'
              )}
            </Label>
            <Select
              value={mineralCalculationAlgorithm}
              onValueChange={(value: MineralCalculationAlgorithm) =>
                setMineralCalculationAlgorithm(value)
              }
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t(
                    'settings.nutrientAlgorithms.selectMineral',
                    'Select Mineral Algorithm'
                  )}
                />
              </SelectTrigger>
              <SelectContent>
                {Object.values(MineralCalculationAlgorithm).map((alg) => (
                  <SelectItem key={alg} value={alg}>
                    {t(
                      `settings.nutrientAlgorithms.labels.${alg}`,
                      MineralCalculationAlgorithmLabels[alg]
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground mt-1">
              {t(
                'settings.nutrientAlgorithms.mineralHint',
                'Algorithm for calculating sodium, potassium, calcium, iron, and cholesterol targets.'
              )}
            </p>
          </div>

          <div>
            <Label htmlFor="vitamin-calculation-algorithm">
              {t(
                'settings.nutrientAlgorithms.vitaminTitle',
                'Vitamin Calculation Algorithm'
              )}
            </Label>
            <Select
              value={vitaminCalculationAlgorithm}
              onValueChange={(value: VitaminCalculationAlgorithm) =>
                setVitaminCalculationAlgorithm(value)
              }
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t(
                    'settings.nutrientAlgorithms.selectVitamin',
                    'Select Vitamin Algorithm'
                  )}
                />
              </SelectTrigger>
              <SelectContent>
                {Object.values(VitaminCalculationAlgorithm).map((alg) => (
                  <SelectItem key={alg} value={alg}>
                    {t(
                      [
                        // EFSA states vitamin A as RE, so its vitamin label differs from the mineral one.
                        `settings.nutrientAlgorithms.vitaminLabels.${alg}`,
                        `settings.nutrientAlgorithms.labels.${alg}`,
                      ],
                      VitaminCalculationAlgorithmLabels[alg]
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground mt-1">
              {t(
                'settings.nutrientAlgorithms.vitaminHint',
                'Algorithm for calculating Vitamin A and C targets.'
              )}
            </p>
          </div>

          <div>
            <Label htmlFor="sugar-calculation-algorithm">
              {t(
                'settings.nutrientAlgorithms.sugarTitle',
                'Sugar Calculation Algorithm'
              )}
            </Label>
            <Select
              value={sugarCalculationAlgorithm}
              onValueChange={(value: SugarCalculationAlgorithm) =>
                setSugarCalculationAlgorithm(value)
              }
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t(
                    'settings.nutrientAlgorithms.selectSugar',
                    'Select Sugar Algorithm'
                  )}
                />
              </SelectTrigger>
              <SelectContent>
                {Object.values(SugarCalculationAlgorithm).map((alg) => (
                  <SelectItem key={alg} value={alg}>
                    {t(
                      `settings.nutrientAlgorithms.labels.${alg}`,
                      SugarCalculationAlgorithmLabels[alg]
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground mt-1">
              {t(
                'settings.nutrientAlgorithms.sugarHint',
                'Maximum sugar intake as a percentage of total calories.'
              )}
            </p>
          </div>

          <div>
            <Label htmlFor="added-sugar-algorithm">
              {t(
                'settings.nutrientAlgorithms.addedSugarTitle',
                'Added Sugar Algorithm'
              )}
            </Label>
            <Select
              value={addedSugarAlgorithm}
              onValueChange={(value: AddedSugarAlgorithm) =>
                setAddedSugarAlgorithm(value)
              }
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={t(
                    'settings.nutrientAlgorithms.selectAddedSugar',
                    'Select Added Sugar Algorithm'
                  )}
                />
              </SelectTrigger>
              <SelectContent>
                {Object.values(AddedSugarAlgorithm).map((alg) => (
                  <SelectItem key={alg} value={alg}>
                    {t(
                      `settings.nutrientAlgorithms.labels.${alg}`,
                      AddedSugarAlgorithmLabels[alg]
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground mt-1">
              {t(
                'settings.nutrientAlgorithms.addedSugarHint',
                'Recommended limit for a custom "Added Sugars" nutrient tracked as a maximum goal (WHO or AHA guidelines).'
              )}
            </p>
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
              {t(
                'settings.nutrientAlgorithms.addedSugarRequirement',
                'Requires a custom nutrient named "Added Sugar(s)" (Settings → Custom Nutrients), set to a Maximum goal direction — this algorithm has no effect until one exists.'
              )}
            </p>
          </div>
        </div>
      </div>

      <Button
        onClick={handleSave}
        disabled={
          isSaving ||
          (goalMode === 'weekly' && !weeklyRateValid) ||
          cyclingBlocksSave ||
          splitBlocksSave ||
          breastfeedingBlocksSave
        }
      >
        <Save className="h-4 w-4 mr-2" />
        {isSaving
          ? t('common.saving', 'Saving...')
          : t('common.savePreferences', 'Save Preferences')}
      </Button>
    </div>
  );
};

export default CalculationSettings;
