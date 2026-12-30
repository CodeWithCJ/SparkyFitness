import { DiaryShareMenu } from '@/components/share/ScreenShares';
import { getMealTypeLabels } from '@/utils/mealTypeLabels';
import { YesterdayChoiceDialog } from './CopyYesterdayButton';
import { useCopyTime } from '@/hooks/Diary/useCopyTime';
import { useState, useEffect, useMemo } from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import DayNavigator from '@/components/DayNavigator';
import NutritionSummaryCard, { DayTotals } from './NutritionSummaryCard';
import DailyProgress from './DailyProgress';
import WaterIntake from './WaterIntake';
import CaffeineCard from './CaffeineCard';
import { CustomReportCard } from './CustomReportCard';
import BloodAlcoholCard from './BloodAlcoholCard';
import RoutinesCard from './RoutinesCard';
import { useCustomReportList } from '@/hooks/Reports/useCustomReports';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useRoutinesForDay } from '@/hooks/CheckIn/useRoutines';
import DailyScoresCard from './DailyScoresCard';
import BodyBatteryStressCard from './BodyBatteryStressCard';
import WeightWidgetCard from './WeightWidgetCard';
import { hasRecoveryReadings, hasVisibleScores } from './dailyScoresVisibility';
import { useDailyScores } from '@/hooks/Reports/useReports';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';
import { useBodyBatteryStress } from '@/hooks/Diary/useBodyBatteryStress';
import AchievementsCard from './AchievementsCard';
import ChallengeStandingsCard from './ChallengeStandingsCard';
import MealCard from './MealCard';
import DiarySelectionActions from './DiarySelectionActions';
import {
  type DiarySelection,
  rowKey,
} from '@/hooks/Diary/useDiarySelectionActions';
import ExerciseCard from './ExerciseCard';
import DailyCompletenessBar from './DailyCompletenessBar';
import InjuryCheckinCard from '@/pages/Injuries/InjuryCheckinCard';
import { useInjuries } from '@/hooks/Injuries/useInjuries';
import { isInjuryOpen } from '@workspace/shared';
import { Bandage } from 'lucide-react';
import DiaryWidgetGrid, { type DiaryWidget } from './DiaryWidgetGrid';
import { YearInReviewCard } from '@/pages/Reports/YearInReview/YearInReviewCard';
import { customReportWidgetKey, mealWidgetKey } from '@/utils/dashboardLayout';
import {
  Award,
  Activity,
  BatteryCharging,
  Flame,
  Salad,
  Droplet,
  BarChart3,
  Coffee,
  Wine,
  Scale,
  UtensilsCrossed,
  Dumbbell,
  HeartPulse,
  Trophy,
  ListChecks,
} from 'lucide-react';
import { DailyHealthMetricsCard } from '@/components/Health/DailyHealthMetricsCard';
import { useDailyHealthMetrics } from '@/hooks/useGenericHealth';
import { selectDisplayableHealthMetrics } from '@/utils/dailyHealthMetrics';
import EditFoodEntryDialog from './EditFoodEntryDialog';
import FoodUnitSelector from '@/components/FoodUnitSelector';
import CopyFoodEntryDialog, {
  type CopyQuickTarget,
} from '@/pages/Diary/CopyFoodEntryDialog';
import ConvertToMealDialog from '@/pages/Diary/ConvertToMealDialog';
import EditMealFoodEntryDialog from './EditMealFoodEntryDialog';
import CopyFamilyEntryDialog from '@/pages/Diary/CopyFamilyEntryDialog';
import LogMealDialog from '@/pages/Diary/LogMealDialog';
import { debug, info, error } from '@/utils/logging';
import {
  calculateDayTotals,
  addSupplementTotals,
  getEntryNutrition,
  getMealData,
  getMealTotals,
} from '@/utils/nutritionCalculations';
import { toast } from '@/hooks/use-toast';
import type { Food, FoodVariant } from '@/types/food';
import type { Meal as MealType, FoodEntryMeal } from '@/types/meal';
import type { FoodEntry } from '@/types/food';
import type { PresetExercise } from '@/types/workout';

import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';
import {
  useCopyFoodEntriesMutation,
  useCopySingleFoodEntryMutation,
  useCreateFoodEntryMutation,
  useDeleteFoodEntryMealMutation,
  useDeleteFoodEntryMutation,
  useDiaryGoals,
  useFoodEntries,
  useFoodEntryMeals,
} from '@/hooks/Diary/useFoodEntries';
import {
  buildFoodEntryCopyPayload,
  challengeStateNow,
  clockInZone,
  prefillEntryTime,
  todayInZone,
} from '@workspace/shared';
import { useDailySummary } from '@/hooks/Diary/useDailyProgress';
import {
  useChallenges,
  useChallengesAvailable,
} from '@/hooks/Challenges/useChallenges';
import {
  useAchievementsAvailable,
  useAchievementsOverview,
} from '@/hooks/Achievements/useAchievements';
import { useNutrientGoalPreferences } from '@/hooks/Settings/useNutrientGoalPreferences';
import { getCalorieBudget } from '@/utils/calorieBudget';

const Diary = () => {
  const { t } = useTranslation();
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  const location = useLocation();
  const navigate = useNavigate();
  const { timezone, loggingLevel, energyUnit, convertEnergy } =
    usePreferences();
  const [editingEntry, setEditingEntry] = useState<FoodEntry | null>(null);
  const [editingFoodEntryMeal, setEditingFoodEntryMeal] =
    useState<FoodEntryMeal | null>(null); // State for editing logged meal entry
  const [searchParams, setSearchParams] = useSearchParams();

  const [selectedDate, setSelectedDate] = useState(
    searchParams.get('date') ?? todayInZone(timezone)
  );
  debug(loggingLevel, 'FoodDiary component rendered for date:', selectedDate);
  const [exercisesToLogFromPreset, setExercisesToLogFromPreset] = useState<
    PresetExercise[] | undefined
  >(undefined);

  const [selectedFood, setSelectedFood] = useState<Food | null>(null);
  const [isUnitSelectorOpen, setIsUnitSelectorOpen] = useState(false);
  const [isLogMealDialogOpen, setIsLogMealDialogOpen] = useState(false);
  const [selectedMealTemplate, setSelectedMealTemplate] =
    useState<MealType | null>(null);
  const [isCopyDialogOpen, setIsCopyDialogOpen] = useState(false);
  const [copySourceMealType, setCopySourceMealType] = useState<string>('');
  const [isConvertToMealDialogOpen, setIsConvertToMealDialogOpen] =
    useState(false);
  const [convertToMealSourceMealType, setConvertToMealSourceMealType] =
    useState<string>('');
  const [isCopyFamilyDialogOpen, setIsCopyFamilyDialogOpen] = useState(false);
  const [copyFamilySourceMealType, setCopyFamilySourceMealType] =
    useState<string>('');

  const [selectedMealType, setSelectedMealType] = useState<string>('');
  const [selectedMealTypeId, setSelectedMealTypeId] = useState<string>('');
  const [openFoodSearchForMealType, setOpenFoodSearchForMealType] = useState<
    string | null
  >(null);
  const [toolbarContainer, setToolbarContainer] =
    useState<HTMLDivElement | null>(null);

  const currentUserId = activeUserId;
  // A toast can outlive the meal card for the day that was copied.
  const [editingCopyFor, setEditingCopyFor] = useState<string | null>(null);
  const copyTimeChoice = useCopyTime(activeUserId);
  const dateCopyChoice = useCopyTime(activeUserId, 'date');
  const { data: customNutrients, isLoading: customNutrientsLoading } =
    useCustomNutrients();
  const { data: availableMealTypes, isLoading: mealTypesLoading } =
    useMealTypes();
  const { data: goals, isLoading: goalsLoading } = useDiaryGoals(selectedDate);
  const { data: healthMetricsData, isLoading: loadingHealthMetrics } =
    useDailyHealthMetrics(selectedDate);
  const { data: summaryData, isLoading: summaryLoading } =
    useDailySummary(selectedDate);
  const { data: goalTypePreferences } = useNutrientGoalPreferences();
  const calorieGoalPreference = goalTypePreferences?.['calories'];
  const { data: fetchedFoodEntries, isLoading: foodEntriesLoading } =
    useFoodEntries(selectedDate);
  const { data: foodEntryMeals, isLoading: foodEntryMealsLoading } =
    useFoodEntryMeals(selectedDate);

  const effectiveGoals = goals
    ? summaryData?.adjustedGoals
      ? {
          ...goals,
          calories: summaryData.adjustedGoals.calories,
          protein: summaryData.adjustedGoals.protein,
          carbs: summaryData.adjustedGoals.carbs,
          fat: summaryData.adjustedGoals.fat,
        }
      : goals
    : undefined;

  const loading =
    customNutrientsLoading ||
    mealTypesLoading ||
    goalsLoading ||
    summaryLoading ||
    foodEntriesLoading ||
    foodEntryMealsLoading;

  const { mutateAsync: createFoodEntry } = useCreateFoodEntryMutation();
  const { mutateAsync: removeFoodEntry } = useDeleteFoodEntryMutation();
  const {
    mutate: copyFoodEntries,
    dialog: retryDialog,
    isPending: copying,
  } = useCopyFoodEntriesMutation();
  const { mutate: copySingleFoodEntry } = useCopySingleFoodEntryMutation();
  const [copyingEntry, setCopyingEntry] = useState<FoodEntry | null>(null);
  const { mutateAsync: deleteFoodEntryMeal } = useDeleteFoodEntryMealMutation();

  const foodEntries = fetchedFoodEntries
    ? fetchedFoodEntries.filter((entry) => !entry.food_entry_meal_id)
    : [];

  // Logged supplement doses contribute to the day's intake, so the nutrition summary has
  // to account for them or it disagrees with the calorie ring above it, which already does.
  const dayTotals = addSupplementTotals(
    calculateDayTotals(foodEntries, foodEntryMeals),
    summaryData?.supplementTotals
  );

  // Handle navigation for opening food search dialog
  const requestedMealType =
    (location.state as { openFoodSearchForMeal?: string } | null)
      ?.openFoodSearchForMeal &&
    availableMealTypes &&
    availableMealTypes.length > 0
      ? (location.state as { openFoodSearchForMeal: string })
          .openFoodSearchForMeal
      : null;

  // Set which meal dialog should open
  useOnChange([requestedMealType], () => {
    if (requestedMealType) setOpenFoodSearchForMealType(requestedMealType);
  });

  useEffect(() => {
    debug(loggingLevel, '[Diary] Location state:', location.state);
    if (requestedMealType) {
      info(
        loggingLevel,
        `Diary: Opening food search for meal type: ${requestedMealType}`
      );
      debug(
        loggingLevel,
        `[Diary] Setting openFoodSearchForMealType to: ${requestedMealType}`
      );

      // Clear the navigation state for next render
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [
    location.state,
    requestedMealType,
    loggingLevel,
    navigate,
    location.pathname,
  ]);

  const handleCopyClick = (mealType: string) => {
    setCopySourceMealType(mealType);
    setIsCopyDialogOpen(true);
    debug(loggingLevel, 'Opening copy dialog for meal type:', mealType);
  };

  const handleCopySingleFood = (
    targetDate: string,
    targetMealType: string,
    quickTarget: CopyQuickTarget | null
  ) => {
    const entry = copyingEntry;
    const mealType = availableMealTypes?.find((mt) => mt.id === targetMealType);
    if (!entry || !mealType || !currentUserId) return;
    copySingleFoodEntry({
      ...buildFoodEntryCopyPayload(
        entry,
        targetDate,
        mealType.id,
        quickTarget === 'now' ? clockInZone(timezone) : undefined
      ),
      // Copy into the diary being viewed, like adding a food does.
      user_id: currentUserId,
    });
  };

  const handleCopyFamilyClick = (mealType: string) => {
    setCopyFamilySourceMealType(mealType);
    setIsCopyFamilyDialogOpen(true);
    debug(loggingLevel, 'Opening family copy dialog for meal type:', mealType);
  };

  const handleCopyFoodEntries = (
    targetDate: string,
    targetMealType: string
  ) => {
    copyFoodEntries(
      {
        sourceDate: selectedDate,
        sourceMealType: copySourceMealType,
        ...(dateCopyChoice.enabled && { useCurrentTime: true }),
        targetDate,
        targetMealType,
      },
      {
        onSuccess: (result) => {
          if (result) setIsCopyDialogOpen(false);
        },
      }
    );
  };

  const handleFoodSelect = async (item: Food | MealType, mealType: string) => {
    const typeObj = availableMealTypes?.find(
      (t) => t.name.toLowerCase() === mealType.toLowerCase()
    );
    const typeId = typeObj?.id || '';

    if ('is_custom' in item) {
      // It's a Food
      debug(loggingLevel, 'Handling food select:', { food: item, mealType });
      setSelectedFood(item as Food);
      setSelectedMealType(mealType); // Name
      setSelectedMealTypeId(typeId); // UUID
      setIsUnitSelectorOpen(true);
    } else {
      // It's a Meal Template (not FoodEntryMeal)
      debug(loggingLevel, 'Handling meal template select:', {
        meal: item,
        mealType,
      });
      const mealTemplate = item as MealType; // cast as Meal (MealType in grep was likely alias or similar, strictly Meal interface is better)
      setSelectedMealTemplate(mealTemplate);
      setSelectedMealType(mealType);
      setIsLogMealDialogOpen(true);
    }
  };

  const handleFoodUnitSelect = async (
    food: Food,
    quantity: number,
    unit: string,
    selectedVariant: FoodVariant,
    entryTime?: string | null,
    _mealType?: string | null,
    notes?: string | null,
    cookedQuantity?: number | null
  ) => {
    if (!currentUserId) {
      return;
    }
    debug(loggingLevel, 'Handling food unit select:', {
      food,
      quantity,
      unit,
      selectedVariant,
      entryTime,
    });
    try {
      await createFoodEntry({
        user_id: currentUserId,
        food_id: food.id,
        meal_type: selectedMealType,
        meal_type_id: selectedMealTypeId,
        quantity: quantity,
        unit: unit,
        variant_id: selectedVariant.id,
        entry_date: selectedDate,
        entry_time: entryTime || null,
        notes: notes || null,
        cooked_quantity: cookedQuantity ?? null,
      });
      info(loggingLevel, 'Food entry added successfully.');
    } catch (err) {
      error(loggingLevel, 'Error adding food entry:', err);
    }
  };

  const handleRemoveEntry = async (
    itemId: string,
    itemType: 'foodEntry' | 'foodEntryMeal'
  ) => {
    debug(loggingLevel, 'Handling remove entry:', { itemId, itemType });
    try {
      if (itemType === 'foodEntryMeal') {
        await deleteFoodEntryMeal(itemId); // userId is handled by backend RLS
        info(loggingLevel, `Food entry meal ${itemId} removed successfully.`);
      } else {
        await removeFoodEntry(itemId);
        info(loggingLevel, `Food entry ${itemId} removed successfully.`);
      }
    } catch (err) {
      error(loggingLevel, 'Error removing food entry:', err);
    }
  };

  const handleEditEntry = (entry: FoodEntry | FoodEntryMeal) => {
    debug(loggingLevel, 'handleEditEntry called with entry:', entry);
    if (!currentUserId) {
      error(
        loggingLevel,
        'currentUserId is undefined when trying to edit entry.'
      );
      toast({
        title: t('foodDiary.error', 'Error'),
        description: t(
          'foodDiary.userNotFound',
          'User not found, cannot edit entry.'
        ),
        variant: 'destructive',
      });
      return;
    }

    if ((entry as FoodEntryMeal).foods !== undefined) {
      // It's a FoodEntryMeal based on 'foods' property
      setEditingFoodEntryMeal(entry as FoodEntryMeal);
      setEditingEntry(null);
    } else {
      // It's a FoodEntry (standalone or part of a meal)
      setEditingEntry(entry as FoodEntry);
      setEditingFoodEntryMeal(null);
    }
  };

  const handleConvertToMealClick = (mealType: string) => {
    setConvertToMealSourceMealType(mealType);
    setIsConvertToMealDialogOpen(true);
    debug(
      loggingLevel,
      'Opening Convert to Meal dialog for meal type:',
      mealType
    );
  };

  const visibleMealTypes = useMemo(
    () => (availableMealTypes ?? []).filter((meal) => meal.is_visible),
    [availableMealTypes]
  );

  const [selection, setSelection] = useState<DiarySelection>({
    rows: null,
    busy: false,
  });
  useOnChange([activeUserId, selectedDate], () =>
    setSelection({ rows: null, busy: false })
  );
  // Keep the checked rows in sync with refetches and changes to visible meals.
  if (selection.rows && !selection.busy) {
    const remaining = new Map(
      [...selection.rows].filter(([key, row]) => {
        const entries = row.meal ? foodEntryMeals : foodEntries;
        return (
          visibleMealTypes.some((type) => type.id === row.typeId) &&
          entries?.some(
            (entry) =>
              rowKey(entry.id, row.meal) === key &&
              (!entry.meal_type_id || entry.meal_type_id === row.typeId)
          )
        );
      })
    );
    if (remaining.size !== selection.rows.size)
      setSelection((previous) =>
        previous === selection ? { rows: remaining, busy: false } : previous
      );
  }

  // Some Garmin sync fields (e.g. lactate_threshold, fitness_age) can create a
  // daily_health_metrics row for a date even when none of the metrics this
  // card actually displays came back populated (no real wearable, FIT-only
  // import, etc.). Only show the widget when there's something real to show,
  // rather than an empty shell.
  //
  // daily_health_metrics holds one row per provider per day and the API orders
  // only by entry_date, so for a multi-provider user the first row is arbitrary
  // and is often an empty shell from a provider that synced something else that
  // day. Pick the row that actually has data instead of index 0. The card is
  // single-provider by design -- it badges metrics.source_provider -- so this
  // selects one row rather than merging several, which would mislabel the badge.
  const todaysHealthMetrics = selectDisplayableHealthMetrics(healthMetricsData);
  // The morning endpoint can have data even when the daily scores endpoint is empty.
  // Both queries are shared with the widget, so mounting it reuses the result.
  const { data: dailyScoresData } = useDailyScores(selectedDate, activeUserId);
  const hasDayScores = hasVisibleScores(dailyScoresData);
  const today = todayInZone(timezone);
  const { data: recoveryOnlyData } = useRecoveryV4(
    selectedDate,
    7,
    activeUserId,
    Boolean(dailyScoresData) && !hasDayScores && selectedDate <= today,
    { watchMorning: selectedDate === today }
  );
  const recoveryOnlyDay = recoveryOnlyData?.rows.find(
    (day) => day.date === selectedDate
  );
  const recoveryOnlyPoint =
    recoveryOnlyDay?.morning?.state === 'fixed'
      ? recoveryOnlyDay.morning.point
      : recoveryOnlyDay;
  const showDailyScores =
    hasDayScores ||
    (recoveryOnlyDay?.morning?.state === 'fixed'
      ? recoveryOnlyDay.morning.score != null
      : recoveryOnlyDay?.score != null) ||
    hasRecoveryReadings(recoveryOnlyPoint?.nightInputs);
  // Null, so no card, on a day no watch reported either.
  const bodyBatteryStress = useBodyBatteryStress(selectedDate);

  // Challenge standings: owner-only, and only read while the admin switch is on.
  const { available: challengesAvailable } = useChallengesAvailable();
  const { data: challengeList } = useChallenges(challengesAvailable);
  // Achievements: owner-only, while the admin and feature switches are on.
  const achievementsAvailable = useAchievementsAvailable();
  const { data: achievements } = useAchievementsOverview(achievementsAvailable);
  const shownAchievements = achievementsAvailable ? achievements : undefined;
  const { isShown, isExplicitlyOn } = useWebFeatures();
  const routinesEnabled = isShown('routines');
  const { data: routinesData } = useRoutinesForDay(
    selectedDate,
    routinesEnabled
  );
  // With none yet, the widget's setup message shows only to someone who
  // turned Routines on themselves.
  const showRoutines =
    routinesEnabled &&
    routinesData !== undefined &&
    (routinesData.routines.length > 0 || isExplicitlyOn('routines'));
  // The person's own; the hook asks for nothing while acting for someone else.
  const { data: customReports, isLoading: customReportsLoading } =
    useCustomReportList();
  const myChallenges = useMemo(
    () =>
      challengesAvailable
        ? (challengeList ?? []).filter((c) => challengeStateNow(c) !== 'ended')
        : [],
    [challengesAvailable, challengeList]
  );

  // Injuries are owner-only and asked about only while one is open.
  const injuriesEnabled = !isActingOnBehalf && isShown('injuries');
  const { data: injuryData } = useInjuries(injuriesEnabled);
  // Only from the day the injury started: an earlier day has nothing to rate.
  const openInjuries = useMemo(
    () =>
      injuriesEnabled
        ? (injuryData ?? []).filter(
            (injury) =>
              isInjuryOpen(injury) && injury.started_on <= selectedDate
          )
        : [],
    [injuriesEnabled, injuryData, selectedDate]
  );

  // Build the ordered widget registry: energy, nutrition, water, one card per
  // visible meal type, then exercise. Keys match buildWidgetKeys() so the saved
  // grid layout reconciles cleanly against the user's current meal types.
  const widgets: DiaryWidget[] = useMemo(() => {
    // Saved report tiles are kept only while the registry knows them, so the layout waits
    // for the report list rather than saving over them.
    if (!effectiveGoals || customReportsLoading) return [];
    const list: DiaryWidget[] = [
      {
        key: 'energy',
        title: t('diary.dailyEnergyGoal', 'Daily Energy Goal'),
        icon: Flame,
        render: () => <DailyProgress selectedDate={selectedDate} />,
      },
      {
        key: 'nutrition',
        title: t('diary.nutritionSummary', 'Nutrition Summary'),
        icon: Salad,
        render: () => (
          <NutritionSummaryCard
            selectedDate={selectedDate}
            dayTotals={dayTotals as unknown as DayTotals}
            goals={effectiveGoals}
            foodEntries={foodEntries}
            calorieBudget={
              summaryData?.calorieBalance
                ? getCalorieBudget(
                    summaryData.calorieBalance,
                    calorieGoalPreference
                  )
                : undefined
            }
            energyUnit={energyUnit}
            convertEnergy={convertEnergy}
            customNutrients={customNutrients}
            exerciseMacroAdded={summaryData?.exerciseMacroAdded}
          />
        ),
      },
      {
        key: 'water',
        title: t('diary.waterIntake', 'Water Intake'),
        icon: Droplet,
        render: () => <WaterIntake selectedDate={selectedDate} />,
      },
    ];

    if (showDailyScores) {
      list.push({
        key: 'dailyScores',
        title: t('dailyScores.title', 'Daily scores'),
        icon: Activity,
        // The three cards carry their own frames, and sit apart from the meal
        // timeline, so no frame and no rail.
        seamless: true,
        rail: false,
        render: () => (
          <DailyScoresCard date={selectedDate} userId={activeUserId} />
        ),
      });
    }

    if (todaysHealthMetrics) {
      list.push({
        key: 'healthMetrics',
        title: t(
          'diary.wearableHealthSummary',
          'Daily Wearable Health Summary'
        ),
        icon: HeartPulse,
        render: () => (
          <DailyHealthMetricsCard
            metrics={todaysHealthMetrics}
            isLoading={loadingHealthMetrics}
          />
        ),
      });
    }

    if (bodyBatteryStress) {
      list.push({
        key: 'bodyBatteryStress',
        title: t('bodyBatteryStress.title', 'Body Battery & Stress'),
        icon: BatteryCharging,
        render: () => <BodyBatteryStressCard day={bodyBatteryStress} />,
      });
    }

    const labels = getMealTypeLabels(visibleMealTypes, t);
    for (const mealTypeObj of visibleMealTypes) {
      const name = labels.get(mealTypeObj.id) ?? mealTypeObj.name;
      const meal = getMealData(
        mealTypeObj,
        availableMealTypes ?? [],
        foodEntries,
        foodEntryMeals ?? [],
        effectiveGoals
      );
      list.push({
        key: mealWidgetKey(mealTypeObj.id),
        title: name,
        icon: UtensilsCrossed,
        seamless: true,
        render: () => (
          <MealCard
            selection={selection}
            onSelectionChange={setSelection}
            copyTimeChoice={copyTimeChoice}
            onEditCopyPreference={() => setEditingCopyFor(activeUserId)}
            meal={{
              ...meal,
              name,
              selectedDate,
              defaultTime: mealTypeObj.default_time ?? null,
            }}
            totals={getMealTotals(meal.entries)}
            onFoodSelect={handleFoodSelect}
            onEditEntry={handleEditEntry}
            selectedDate={selectedDate}
            onRemoveEntry={(itemId, itemType) =>
              handleRemoveEntry(itemId, itemType)
            }
            getEntryNutrition={getEntryNutrition}
            onCopyClick={handleCopyClick}
            onCopyEntry={(entry) =>
              setCopyingEntry({ ...entry, meal_type_id: meal.typeId })
            }
            onCopyFamilyClick={handleCopyFamilyClick}
            onConvertToMealClick={handleConvertToMealClick}
            energyUnit={energyUnit}
            convertEnergy={convertEnergy}
            customNutrients={customNutrients}
            shouldOpenFoodSearch={
              openFoodSearchForMealType?.toLowerCase() ===
              mealTypeObj.name.toLowerCase()
            }
            onFoodSearchClose={() => setOpenFoodSearchForMealType(null)}
          />
        ),
      });
    }

    list.push({
      key: 'exercise',
      title: t('diary.exercise', 'Exercise'),
      icon: Dumbbell,
      render: () => (
        <ExerciseCard
          selectedDate={selectedDate}
          initialExercisesToLog={exercisesToLogFromPreset}
          onExercisesLogged={() => setExercisesToLogFromPreset(undefined)}
        />
      ),
    });

    // Owner only: the body data is the owner's own.
    if (!isActingOnBehalf) {
      list.push({
        key: 'weight',
        title: t('diary.weight.title', 'Weight'),
        icon: Scale,
        render: () => <WeightWidgetCard />,
      });
    }

    // Only for someone in a challenge, on their own account, while the admin
    // switch is on; everyone else never sees an empty tile for it.
    if (myChallenges.length > 0) {
      list.push({
        key: 'challenges',
        title: t('challenges.widget.title', 'Challenge standings'),
        icon: Trophy,
        render: () => <ChallengeStandingsCard challenges={myChallenges} />,
      });
    }

    if (shownAchievements) {
      list.push({
        key: 'achievements',
        title: t('achievements.title', 'Achievements'),
        icon: Award,
        render: () => <AchievementsCard overview={shownAchievements} />,
      });
    }

    if (openInjuries.length > 0) {
      list.push({
        key: 'injuries',
        title: t('injuries.title', 'Injuries'),
        icon: Bandage,
        render: () => (
          <InjuryCheckinCard injuries={openInjuries} date={selectedDate} />
        ),
      });
    }

    // Only while the Routines feature is on, and there is something to show.
    if (showRoutines) {
      list.push({
        key: 'routines',
        title: t('routines.title', 'Routines'),
        icon: ListChecks,
        render: () => <RoutinesCard date={selectedDate} />,
      });
    }

    // Last in the registry to match its default tile, which sits below
    // exercise; the grid positions by layout, but keeping the two in the same
    // order stops the next reader wondering which one is authoritative.
    list.push({
      key: 'caffeine',
      title: t('diary.caffeine.title', 'Caffeine Kinetics'),
      icon: Coffee,
      render: () => <CaffeineCard date={selectedDate} userId={activeUserId} />,
    });

    // Owner only: the estimate needs the person's own body data, and the
    // server refuses it to a delegate.
    if (!isActingOnBehalf) {
      list.push({
        key: 'bloodAlcohol',
        title: t('diary.bloodAlcohol.title', 'Estimated Blood Alcohol'),
        icon: Wine,
        render: () => <BloodAlcoholCard date={selectedDate} />,
      });
      // Hidden until shown from the Layout button (see DiaryWidgetGrid).
      if (activeUserId) {
        for (const report of customReports ?? []) {
          list.push({
            key: customReportWidgetKey(report.id),
            title: report.name,
            icon: BarChart3,
            render: () => (
              <CustomReportCard
                report={report}
                selectedDate={selectedDate}
                userId={activeUserId}
              />
            ),
          });
        }
      }
    }

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    effectiveGoals,
    customReportsLoading,
    summaryData?.calorieBalance,
    calorieGoalPreference,
    visibleMealTypes,
    selection,
    availableMealTypes,
    activeUserId,
    copyTimeChoice,
    selectedDate,
    dayTotals,
    foodEntries,
    foodEntryMeals,
    energyUnit,
    customNutrients,
    exercisesToLogFromPreset,
    openFoodSearchForMealType,
    todaysHealthMetrics,
    loadingHealthMetrics,
    isActingOnBehalf,
    customReports,
    myChallenges,
    shownAchievements,
    showDailyScores,
    bodyBatteryStress,
    showRoutines,
    openInjuries,
    t,
  ]);

  if (loading) return <div>{t('common.loading', 'Loading...')}</div>;
  return (
    <div className="space-y-6">
      {editingCopyFor && editingCopyFor === activeUserId && (
        <YesterdayChoiceDialog
          choice={copyTimeChoice}
          onClose={() => setEditingCopyFor(null)}
        />
      )}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b">
        <div />
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">
          <div
            ref={setToolbarContainer}
            className="flex min-w-0 flex-wrap items-center gap-2"
          />
          <DayNavigator
            selectedDate={selectedDate}
            onDateChange={(dateString) => {
              setSelectedDate(dateString);
              setSearchParams({ date: dateString });
            }}
            className="grid-cols-none flex mb-0 items-center gap-2"
          />
          <DiaryShareMenu date={selectedDate} />
        </div>
      </div>

      {selection.rows && (
        <DiarySelectionActions
          key={JSON.stringify([activeUserId, selectedDate])}
          rows={selection.rows}
          busy={selection.busy}
          sourceDate={selectedDate}
          timeChoice={dateCopyChoice}
          update={setSelection}
        />
      )}
      <YearInReviewCard />

      <DailyCompletenessBar date={selectedDate} />

      {effectiveGoals && (
        <DiaryWidgetGrid
          widgets={widgets}
          toolbarContainer={toolbarContainer}
        />
      )}

      {/* Food Unit Selector Dialog */}
      {selectedFood && (
        <FoodUnitSelector
          food={selectedFood}
          open={isUnitSelectorOpen}
          onOpenChange={setIsUnitSelectorOpen}
          onSelect={handleFoodUnitSelect}
          showUnitSelector={true}
          showTimeInput={true}
          showCookedWeight={true}
          defaultMealTime={
            availableMealTypes?.find(
              (t) => t.name.toLowerCase() === selectedMealType.toLowerCase()
            )?.default_time
          }
          initialTime={prefillEntryTime({
            defaultTime: availableMealTypes?.find(
              (t) => t.name.toLowerCase() === selectedMealType.toLowerCase()
            )?.default_time,
            isToday: selectedDate === todayInZone(timezone),
            tz: timezone,
          })}
        />
      )}

      {/* Edit Food Entry Dialog */}
      {editingEntry && (
        <EditFoodEntryDialog
          entry={editingEntry}
          open={true}
          onOpenChange={(open) => !open && setEditingEntry(null)}
          availableMealTypes={availableMealTypes ?? []}
        />
      )}

      {retryDialog}
      {isCopyDialogOpen && (
        <CopyFoodEntryDialog
          key={isCopyDialogOpen ? 'open' : 'closed'}
          isOpen={isCopyDialogOpen}
          onClose={() => setIsCopyDialogOpen(false)}
          onCopy={handleCopyFoodEntries}
          copyTimeChoice={dateCopyChoice}
          shortcut={copyTimeChoice}
          sourceDate={selectedDate}
          sourceMealTypeId={copySourceMealType}
          isPending={copying}
        />
      )}

      {copyingEntry && (
        <CopyFoodEntryDialog
          isOpen={true}
          onClose={() => setCopyingEntry(null)}
          onCopy={handleCopySingleFood}
          sourceMealTypeId={copyingEntry.meal_type_id ?? ''}
          foodName={copyingEntry.food_name ?? ''}
        />
      )}

      {/* Edit Meal Food Entry Dialog */}
      {editingFoodEntryMeal && (
        <EditMealFoodEntryDialog
          foodEntry={editingFoodEntryMeal}
          open={true}
          onOpenChange={(open) => !open && setEditingFoodEntryMeal(null)}
        />
      )}

      <LogMealDialog
        mealTemplate={selectedMealTemplate}
        open={isLogMealDialogOpen}
        onOpenChange={setIsLogMealDialogOpen}
        date={selectedDate}
        mealType={selectedMealType}
        initialEntryTime={prefillEntryTime({
          defaultTime: availableMealTypes?.find(
            (t) => t.name.toLowerCase() === selectedMealType.toLowerCase()
          )?.default_time,
          isToday: selectedDate === todayInZone(timezone),
          tz: timezone,
        })}
      />

      {/* Convert to Meal Dialog */}
      {isConvertToMealDialogOpen && (
        <ConvertToMealDialog
          isOpen={isConvertToMealDialogOpen}
          onClose={() => setIsConvertToMealDialogOpen(false)}
          selectedDate={selectedDate}
          mealType={convertToMealSourceMealType}
        />
      )}

      {/* Copy Family Entry Dialog */}
      {isCopyFamilyDialogOpen && (
        <CopyFamilyEntryDialog
          isOpen={isCopyFamilyDialogOpen}
          onClose={() => setIsCopyFamilyDialogOpen(false)}
          sourceMealType={copyFamilySourceMealType}
          currentDate={selectedDate}
        />
      )}
    </div>
  );
};

export default Diary;
