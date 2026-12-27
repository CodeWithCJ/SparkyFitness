import { useCoachUnread } from '../hooks/useCoaches';
import { useWaitingWaterSummary } from '../hooks/useWaitingWaterSummary';
import {
  hasSupplementNutrition,
  toDisplayCarbs,
  type FeatureKey,
} from '@workspace/shared';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocalizedNumber } from '../localization';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import CalorieRingCard from '../components/CalorieRingCard';
import CycleCard from '../components/CycleCard';
import ExerciseProgressCard from '../components/ExerciseProgressCard';
import FastingCard from '../components/FastingCard';
import HealthTrendsPager from '../components/HealthTrendsPager';
import WeightPlateauCard from '../components/WeightPlateauCard';
import { useCustomReportList } from '../hooks/useCustomReports';
import { selectPinnedCustomReports } from '../utils/pinnedCustomReports';
import { useWeightTrendOptions } from '../hooks/useWeightTrendOptions';
import HydrationGauge from '../components/HydrationGauge';
import { type CustomWaterAmountSheetRef } from '../components/CustomWaterAmountSheet';
import CaffeineCard from '../components/CaffeineCard';
import BloodAlcoholCard from '../components/BloodAlcoholCard';
import Icon from '../components/Icon';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import {
  breastfeedingLabel,
  fromExerciseNote,
} from '../utils/breastfeedingLabel';
import MacroCard from '../components/MacroCard';
import MedicationsCard from '../components/MedicationsCard';
import { MindfulnessCard } from '../components/mindfulness/MindfulnessCard';
import SymptomsCard from '../components/SymptomsCard';
import MoodCard from '../components/mood/MoodCard';
import LabResultsCard from '../components/labs/LabResultsCard';
import OralCareCard from '../components/oralCare/OralCareCard';
import RoutinesCard from '../components/RoutinesCard';
import { useRoutinesForDay } from '../hooks/useRoutines';
import ChallengesCard from '../components/challenges/ChallengesCard';
import ProgressPhotosCard from '../components/ProgressPhotosCard';
import TrainingLoadDashboardCard from '../components/TrainingLoadDashboardCard';
import SegmentedControl, { type Segment } from '../components/SegmentedControl';
import type { DailySummary } from '../types/dailySummary';
import { NUTRIENT_META, getNutrientLabel } from '../constants/nutrients';
import {
  useCustomNutrients,
  useDailySummary,
  useBloodAlcohol,
  useCaffeineKinetics,
  useHealthTrends,
  useNutrientDisplayPreferences,
  usePreferences,
  useProfile,
  useWaterIntakeMutation,
} from '../hooks';
import {
  useMindfulnessDay,
  useMindfulnessMutations,
} from '../hooks/useMindfulness';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { HealthTrendDateRange } from '../types/healthTrends';
import {
  resolveHealthTrendOrder,
  selectTrendsShownByFeature,
  selectVisibleHealthTrends,
} from '../utils/healthTrendPreferences';
import {
  dashboardCardDefinition,
  type DashboardInstanceKey,
} from '../constants/dashboardCards';
import DashboardNutrientsCard from '../components/dashboard/DashboardNutrientsCard';
import DashboardCardHost from '../components/dashboard/DashboardCardHost';
import { getNetCarbsValue } from '../utils/nutrientUtils';
import { weightFromKg } from '../utils/unitConversions';
import { resolveWeightGoal } from '../utils/healthTrendGoals';
import type { DashboardCardInstance } from '../utils/dashboardLayout';
import type { DashboardNavigation } from '../components/dashboard/cards/defineDashboardCard';

const RANGE_SEGMENTS = (
  t: (key: string, options: { defaultValue: string }) => string
): Segment<HealthTrendDateRange>[] => [
  { key: '7d', label: t('ranges.7d', { defaultValue: '7d' }) },
  { key: '30d', label: t('ranges.30d', { defaultValue: '30d' }) },
  { key: '90d', label: t('ranges.90d', { defaultValue: '90d' }) },
];

export function useDashboardCards({
  cards,
  selectedDate,
  isConnected,
  isOffline,
  isFeatureOn,
  navigation,
  keepWaterContainersLoaded = false,
}: {
  cards: DashboardCardInstance[];
  selectedDate: string;
  isConnected: boolean;
  isOffline: boolean;
  isFeatureOn: (feature: FeatureKey) => boolean;
  navigation: DashboardNavigation;
  keepWaterContainersLoaded?: boolean;
}) {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const customAmountSheetRef = useRef<CustomWaterAmountSheetRef>(null);
  const hasCard = (key: DashboardInstanceKey) =>
    cards.some((card) => card.cardKey === key);
  const dependencies = new Set(
    cards.flatMap((card) => dashboardCardDefinition(card.cardKey).dependencies)
  );
  const { summary, isLoading, isError, refetch } = useDailySummary({
    date: selectedDate,
    enabled: dependencies.has('summary') && (isConnected || isOffline),
  });
  // A day with no saved summary while the server is away still has its water
  // card; only what is waiting to upload is counted.
  const waitingOnlySummary = useWaitingWaterSummary(
    selectedDate,
    isOffline && hasCard('hydration') && !isLoading && !summary
  );
  const { profile } = useProfile(isConnected && dependencies.has('trends'));
  const {
    preferences,
    isLoading: isPreferencesLoading,
    isError: isPreferencesError,
    refetch: refetchPreferences,
  } = usePreferences({
    enabled: isConnected && dependencies.has('preferences'),
  });
  const {
    increment: incrementWater,
    decrement: decrementWater,
    unit: waterUnit,
    servingVolume,
    isContainersLoaded,
    containers: waterContainers,
    quickAddPresets: waterQuickAddPresets,
    logPreset: logWaterPreset,
    logCustomAmount: logCustomWaterAmount,
    activeContainer: activeWaterContainer,
    selectContainer: selectWaterContainer,
  } = useWaterIntakeMutation({
    date: selectedDate,
    enabled:
      (isConnected || isOffline) &&
      (keepWaterContainersLoaded ||
        dependencies.has('water') ||
        dependencies.has('trends')),
  });

  // A linked container has no volume of its own, so state what one press logs
  // in the linked variant's own unit instead of a millilitre figure it does
  // not have.
  const linkedPressLabel = useMemo(() => {
    if (activeWaterContainer?.linked_meal_id) {
      // "1 serving · Morning shake" (#2898).
      const amount = `${formatLocalizedNumber(Number(activeWaterContainer.linked_quantity ?? 1), { maximumFractionDigits: 2 })} ${activeWaterContainer.linked_meal_serving_unit || 'serving'}`;
      const meal = activeWaterContainer.linked_meal_name;
      return meal ? `${amount} \u00b7 ${meal}` : amount;
    }
    if (!activeWaterContainer?.linked_food_id) return undefined;
    const quantity = Number(activeWaterContainer.linked_quantity ?? 1);
    const unit = activeWaterContainer.linked_variant_serving_unit || '';
    const name = activeWaterContainer.linked_food_name || '';
    if (!unit || !Number.isFinite(quantity) || quantity <= 0) return name;
    const amount = `${formatLocalizedNumber(quantity, { maximumFractionDigits: 2 })} ${unit}`;
    return name ? `${amount} \u00b7 ${name}` : amount;
  }, [activeWaterContainer]);

  // Each preset states what one tap logs, in the linked drink's own unit --
  // the same phrasing the selected container uses above it.
  const quickAddOptions = useMemo(
    () =>
      waterQuickAddPresets.map((preset) => {
        const quantity = Number(preset.linked_quantity ?? 1);
        const unit = preset.linked_meal_id
          ? preset.linked_meal_serving_unit || 'serving'
          : preset.linked_variant_serving_unit || '';
        return {
          id: preset.id,
          name:
            preset.linked_food_name || preset.linked_meal_name || preset.name,
          pressLabel:
            unit && Number.isFinite(quantity) && quantity > 0
              ? `${formatLocalizedNumber(quantity, { maximumFractionDigits: 2 })} ${unit}`
              : undefined,
        };
      }),
    [waterQuickAddPresets]
  );

  const healthTrendOrder = useAppPreferencesStore((s) => s.healthTrendOrder);
  const hiddenHealthTrends = useAppPreferencesStore(
    (s) => s.hiddenHealthTrends
  );
  const pinnedCustomReportIds = useAppPreferencesStore(
    (s) => s.pinnedCustomReportIds
  );
  const { reports: savedCustomReports } = useCustomReportList({
    enabled:
      isConnected &&
      dependencies.has('trends') &&
      pinnedCustomReportIds.length > 0,
  });
  const pinnedCustomReports = useMemo(
    () => selectPinnedCustomReports(savedCustomReports, pinnedCustomReportIds),
    [savedCustomReports, pinnedCustomReportIds]
  );
  // The range and pager index are presentation state scoped to this assignment.
  const trendInstanceId = cards.find(
    ({ cardKey }) => cardKey === 'healthTrends'
  )?.id;
  const [trendViews, setTrendViews] = useState<
    Record<string, { range: HealthTrendDateRange; index: number }>
  >({});
  const trendView = (trendInstanceId && trendViews[trendInstanceId]) || {
    range: '7d' as const,
    index: 0,
  };
  const trendsRange = trendView.range;
  const setTrendView = (view: Partial<typeof trendView>) => {
    if (trendInstanceId)
      setTrendViews((current) => ({
        ...current,
        [trendInstanceId]: { ...trendView, ...view },
      }));
  };
  // A graph of a feature turned off in Settings → Features leaves the pager (and is not
  // fetched); its place and switch are kept for when the feature comes back.
  const visibleTrends = useMemo(
    () =>
      selectTrendsShownByFeature(
        selectVisibleHealthTrends(
          resolveHealthTrendOrder(healthTrendOrder),
          hiddenHealthTrends
        ),
        isFeatureOn
      ),
    [healthTrendOrder, hiddenHealthTrends, isFeatureOn]
  );

  const { refetch: refetchTrends, ...trends } = useHealthTrends({
    range: trendsRange,
    enabled: isConnected && dependencies.has('trends'),
    activeTrends: visibleTrends,
  });

  const { customNutrients, refetch: refetchCustomNutrients } =
    useCustomNutrients({
      enabled: isConnected && dependencies.has('nutrition'),
    });
  const { summaryNutrients, refetch: refetchNutrientPrefs } =
    useNutrientDisplayPreferences({
      enabled: isConnected && dependencies.has('nutrition'),
    });

  // The hydration card and the hydration trend share the same unit.
  const waterDisplayUnit = waterUnit || preferences?.water_display_unit || 'ml';

  // The chart is a single-axis line graph; if the user picked stones+lbs, plot lbs.
  const weightUnit: 'kg' | 'lbs' =
    (preferences?.default_weight_unit ?? 'kg') === 'kg' ? 'kg' : 'lbs';
  const weightSeries = useMemo(() => {
    if (weightUnit === 'kg') return trends.weight;
    return {
      ...trends.weight,
      data: trends.weight.data.map((p) => ({
        ...p,
        weight: weightFromKg(p.weight, weightUnit),
      })),
    };
  }, [trends.weight, weightUnit]);
  const weightGoal = resolveWeightGoal(profile?.target_weight, weightUnit);
  const weightTrendOptions = useWeightTrendOptions(dependencies.has('trends'));

  // CSS variable macro colors are theme-aware (lower saturation than hardcoded hex)
  const [
    proteinColor,
    carbsColor,
    fatColor,
    fiberColor,
    progressTrackOverfillColor,
  ] = useCSSVariable([
    '--color-macro-protein',
    '--color-macro-carbs',
    '--color-macro-fat',
    '--color-macro-fiber',
    '--color-progress-overfill',
  ]) as [string, string, string, string, string];

  const accentColor = useCSSVariable('--color-accent-primary') as string;

  const {
    kinetics: caffeineKinetics,
    nowMs: caffeineNowMs,
    isLoading: isCaffeineLoading,
    refetch: refetchCaffeine,
  } = useCaffeineKinetics(selectedDate, hasCard('caffeine'));
  const {
    estimate: bloodAlcoholEstimate,
    nowMs: bloodAlcoholNowMs,
    isLoading: isBloodAlcoholLoading,
  } = useBloodAlcohol(selectedDate, hasCard('bloodAlcohol'));
  // Unread coach messages (#2013) show on the Ask Sparky card, which opens on
  // the coach with the newest one.
  const { data: coachUnread } = useCoachUnread(hasCard('askSparky'));
  const coachUnreadTotal = coachUnread?.total ?? 0;
  const newestCoachId = [...(coachUnread?.by_coach ?? [])].sort((a, b) =>
    b.latest_at.localeCompare(a.latest_at)
  )[0]?.coach_id;
  // The same day query the card reads: with no routines the card draws
  // nothing, so it is left out of the grid rather than leaving an empty cell.
  const routinesCardShown = hasCard('routines');
  const { data: dashboardRoutines } = useRoutinesForDay(
    selectedDate,
    routinesCardShown
  );
  const hasDashboardRoutines = (dashboardRoutines?.routines.length ?? 0) > 0;
  // The card's day is fetched only while the card can show.
  const { sessions: mindfulSessions, totalMindfulMinutes } = useMindfulnessDay(
    selectedDate,
    undefined,
    { enabled: hasCard('mindfulness') }
  );
  const {
    saveSession: saveMindfulSession,
    deleteSession: deleteMindfulSession,
  } = useMindfulnessMutations(selectedDate);

  // The hydration card, shared by the full Dashboard and the one shown with the
  // server away. The history screen reads the server, so it is not offered
  // offline.
  const renderHydrationGauge = (daySummary: DailySummary) => (
    <HydrationGauge
      key="hydration"
      consumed={daySummary.waterConsumed}
      goal={daySummary.waterGoal}
      fromFoodMl={daySummary.waterFromFood}
      unit={waterDisplayUnit}
      containerVolume={servingVolume}
      linkedPressLabel={linkedPressLabel}
      onConfigure={
        isContainersLoaded && !activeWaterContainer
          ? () => navigation.navigate('WaterContainers')
          : undefined
      }
      onPressHistory={
        isOffline
          ? undefined
          : () =>
              navigation.navigate('WaterLog', {
                date: selectedDate,
              })
      }
      onIncrement={isContainersLoaded ? incrementWater : undefined}
      onDecrement={isContainersLoaded ? decrementWater : undefined}
      disableDecrement={daySummary.waterConsumed <= 0}
      containers={waterContainers}
      activeContainerId={activeWaterContainer?.id}
      onSelectContainer={selectWaterContainer}
      quickAddPresets={quickAddOptions}
      onQuickAdd={
        isContainersLoaded ? (id: number) => logWaterPreset(id) : undefined
      }
      onCustomAmount={() => customAmountSheetRef.current?.present()}
    />
  );

  const offlineSummary = summary ?? waitingOnlySummary;
  const { eaten, burned, remaining, goal, progress } =
    offlineSummary?.calorieBalance ?? {
      eaten: 0,
      burned: 0,
      remaining: 0,
      goal: 0,
      progress: 0,
    };

  const renderOfflineCard = (card: DashboardCardInstance) => {
    const definition = dashboardCardDefinition(card.cardKey);
    if (definition.View) {
      return definition.offline ? (
        <DashboardCardHost
          card={card}
          date={selectedDate}
          isConnected={false}
          navigation={navigation}
        />
      ) : null;
    }
    switch (card.cardKey) {
      case 'calorieRing':
        return offlineSummary &&
          summary &&
          (offlineSummary.foodEntries.length > 0 || goal > 0) ? (
          <CalorieRingCard
            caloriesConsumed={eaten}
            caloriesBurned={burned}
            calorieGoal={eaten + remaining}
            remainingCalories={remaining}
            progressPercent={progress / 100}
            note={breastfeedingLabel(
              offlineSummary.breastfeeding,
              energyUnit,
              t
            )}
          />
        ) : null;
      case 'hydration':
        return offlineSummary ? renderHydrationGauge(offlineSummary) : null;
      case 'medications':
        return <MedicationsCard navigation={navigation} />;
      case 'symptoms':
        return <SymptomsCard navigation={navigation} date={selectedDate} />;
      case 'mood':
        return <MoodCard navigation={navigation} date={selectedDate} />;
      default:
        return null;
    }
  };
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    preferences?.carb_display_basis === 'excluding_fiber';

  const renderCard = (card: DashboardCardInstance) => {
    if (isOffline) return renderOfflineCard(card);
    if (!isConnected) return null;
    if (dashboardCardDefinition(card.cardKey).View) {
      return (
        <DashboardCardHost
          card={card}
          date={selectedDate}
          isConnected={isConnected}
          navigation={navigation}
        />
      );
    }
    switch (card.cardKey) {
      case 'calorieRing': {
        if (!summary) return null;
        const { eaten, burned, remaining, goal, progress } =
          summary.calorieBalance;
        return summary.foodEntries.length > 0 ||
          hasSupplementNutrition(summary.supplementTotals) ||
          summary.exerciseEntries.length > 0 ||
          goal > 0 ? (
          <CalorieRingCard
            key="calorieRing"
            caloriesConsumed={eaten}
            caloriesBurned={burned}
            calorieGoal={eaten + remaining}
            remainingCalories={remaining}
            progressPercent={progress / 100}
            note={breastfeedingLabel(summary.breastfeeding, energyUnit, t)}
          />
        ) : null;
      }
      case 'askSparky':
        return (
          <Pressable
            key="askSparky"
            onPress={() =>
              navigation.navigate(
                'Chat',
                newestCoachId ? { coachId: newestCoachId } : undefined
              )
            }
            className="flex-row items-center bg-surface rounded-lg px-4 py-3 mb-3 shadow-sm"
          >
            <Icon name="sparkles" size={18} color={accentColor} />
            <Text className="text-text-muted text-base ml-3">
              {t('dashboard.askSparky', {
                defaultValue: 'Ask Sparky…',
              })}
            </Text>
            {coachUnreadTotal > 0 && (
              <View
                testID="ask-sparky-unread"
                className="ml-auto h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1"
                accessibilityLabel={t('coaches.thread.unread', {
                  defaultValue: '{{count}} unread',
                  defaultValue_one: '{{count}} unread',
                  count: coachUnreadTotal,
                })}
              >
                <Text className="text-white text-xs font-semibold">
                  {coachUnreadTotal > 9 ? '9+' : coachUnreadTotal}
                </Text>
              </View>
            )}
          </Pressable>
        );
      case 'macros':
        if (!summary) return null;
        if (
          (summary.foodEntries.length > 0 ||
            hasSupplementNutrition(summary.supplementTotals)) &&
          summaryNutrients.length > 0
        ) {
          const CORE_MACROS = new Set([
            'protein',
            'carbs',
            'fat',
            'dietary_fiber',
          ]);
          const customNutrientNames = new Set(
            customNutrients.map((cn) => cn.name)
          );
          const dashboardNutrients = summaryNutrients.filter(
            (key) => CORE_MACROS.has(key) || customNutrientNames.has(key)
          );
          if (dashboardNutrients.length === 0) return null;
          return (
            <DashboardNutrientsCard
              key="macros"
              onPressDetails={() =>
                navigation.navigate('DailyNutritionDetails', {
                  date: summary.date,
                })
              }
            >
              {dashboardNutrients.map((nutrientKey) => {
                // Resolve display label and unit.
                const meta = NUTRIENT_META[nutrientKey];
                const customDef = !meta
                  ? customNutrients.find((cn) => cn.name === nutrientKey)
                  : undefined;
                const label = meta
                  ? getNutrientLabel(t, nutrientKey)
                  : (customDef?.name ?? nutrientKey);
                const unit = meta?.unit ?? customDef?.unit ?? 'g';

                // Use theme-aware CSS variable colors for the 4 core macros;
                // custom nutrients fall back to the app accent color.
                let color: string;
                if (nutrientKey === 'protein') color = proteinColor;
                else if (nutrientKey === 'carbs') color = carbsColor;
                else if (nutrientKey === 'fat') color = fatColor;
                else if (nutrientKey === 'dietary_fiber') color = fiberColor;
                else color = accentColor;

                // Resolve consumed value.
                let consumed: number;
                if (nutrientKey === 'carbs' && showNetCarbs) {
                  consumed = getNetCarbsValue(
                    summary.carbs.consumed,
                    summary.fiber.consumed
                  );
                } else if (nutrientKey === 'protein') {
                  consumed = summary.protein.consumed;
                } else if (nutrientKey === 'carbs') {
                  consumed = summary.carbs.consumed;
                } else if (nutrientKey === 'fat') {
                  consumed = summary.fat.consumed;
                } else if (nutrientKey === 'dietary_fiber') {
                  consumed = summary.fiber.consumed;
                } else {
                  consumed = summary.customNutrientTotals[nutrientKey] ?? 0;
                }

                // Resolve goal. Core macros use their tracked goals; custom
                // nutrients use their per-nutrient goal when one is set. When a
                // custom nutrient has no goal, `goal` stays undefined and
                // MacroCard hides the "/0".
                let goal: number | undefined;
                if (nutrientKey === 'protein')
                  goal = summary.protein.goal || undefined;
                else if (nutrientKey === 'carbs')
                  goal =
                    summary.carbs.goal > 0
                      ? showNetCarbs
                        ? toDisplayCarbs(
                            summary.carbs.goal,
                            summary.fiber.goal ?? 0,
                            'excluding_fiber'
                          )
                        : summary.carbs.goal
                      : undefined;
                else if (nutrientKey === 'fat')
                  goal = summary.fat.goal || undefined;
                else if (nutrientKey === 'dietary_fiber')
                  goal = summary.fiber.goal || undefined;
                else
                  goal = summary.customNutrientGoals[nutrientKey] || undefined;

                const displayLabel =
                  nutrientKey === 'carbs' && showNetCarbs
                    ? t('nutrients.netCarbs', {
                        context: 'short',
                        defaultValue: 'Net Carbs',
                      })
                    : label;

                return (
                  <MacroCard
                    key={nutrientKey}
                    label={displayLabel}
                    consumed={consumed}
                    goal={goal}
                    color={color}
                    overfillColor={progressTrackOverfillColor}
                    unit={unit}
                    note={
                      nutrientKey === 'protein' ||
                      nutrientKey === 'carbs' ||
                      nutrientKey === 'fat'
                        ? fromExerciseNote(
                            summary.exerciseMacroAdded?.[nutrientKey],
                            t
                          )
                        : undefined
                    }
                  />
                );
              })}
            </DashboardNutrientsCard>
          );
        }
        if (summary.foodEntries.length === 0) {
          return (
            <Pressable
              key="macros-empty"
              className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
              onPress={() =>
                navigation.navigate('FoodSearch', {
                  date: selectedDate,
                })
              }
            >
              <Text className="text-md font-bold text-text-primary mb-4">
                {t('dashboard.food', { defaultValue: 'Food' })}
              </Text>
              <Text className="text-text-muted text-sm text-center mb-4">
                {t('dashboard.tapToAddFood', {
                  defaultValue: 'Tap to add food',
                })}
              </Text>
            </Pressable>
          );
        }
        return null;
      case 'exercise':
        return summary &&
          (summary.foodEntries.length > 0 ||
            summary.exerciseEntries.length > 0) &&
          (summary.exerciseMinutesGoal > 0 ||
            summary.exerciseCaloriesGoal > 0 ||
            summary.exerciseMinutes > 0 ||
            summary.otherExerciseCalories > 0) ? (
          <ExerciseProgressCard
            key="exercise"
            exerciseMinutes={summary.exerciseMinutes}
            exerciseMinutesGoal={summary.exerciseMinutesGoal}
            exerciseCalories={summary.otherExerciseCalories}
            exerciseCaloriesGoal={summary.exerciseCaloriesGoal}
            onPressDetails={() => navigation.navigate('ExerciseStatistics')}
          />
        ) : null;
      case 'hydration':
        return summary ? renderHydrationGauge(summary) : null;
      case 'caffeine':
        // The card renders nothing while loading or with no doses;
        // skip it here too so the grid has no empty cell.
        return !isCaffeineLoading &&
          (caffeineKinetics?.doses.length ?? 0) > 0 ? (
          <CaffeineCard
            key="caffeine"
            kinetics={caffeineKinetics}
            nowMs={caffeineNowMs}
            isLoading={isCaffeineLoading}
          />
        ) : null;
      case 'bloodAlcohol':
        // Same empty states as BloodAlcoholCard, so the grid has no
        // empty cell.
        return !isBloodAlcoholLoading &&
          bloodAlcoholEstimate &&
          !(
            bloodAlcoholEstimate.status === 'ok' &&
            bloodAlcoholEstimate.doses.length === 0
          ) ? (
          <BloodAlcoholCard
            key="bloodAlcohol"
            date={selectedDate}
            estimate={bloodAlcoholEstimate}
            nowMs={bloodAlcoholNowMs}
            isLoading={isBloodAlcoholLoading}
          />
        ) : null;
      // Fasting is "now"-based, so the card is deliberately
      // date-independent: it always reflects the current/active fast
      // regardless of the date navigator. Do not wire it to
      // `selectedDate`. Visibility is a local app setting toggled from
      // Dashboard Settings; the goal alerts are reconciled by the
      // headless `FastingGoalReconciler` in `App.tsx`, so hiding the
      // card does not stop them.
      case 'fasting':
        return <FastingCard key="fasting" navigation={navigation} />;
      case 'cycle':
        return <CycleCard key="cycle" navigation={navigation} />;
      case 'medications':
        return <MedicationsCard key="medications" navigation={navigation} />;
      case 'symptoms':
        return (
          <SymptomsCard
            key="symptoms"
            navigation={navigation}
            date={selectedDate}
          />
        );
      case 'mood':
        return (
          <MoodCard key="mood" navigation={navigation} date={selectedDate} />
        );
      case 'progressPhotos':
        return (
          <ProgressPhotosCard
            key="progressPhotos"
            navigation={navigation}
            date={selectedDate}
          />
        );
      case 'healthTrends':
        return (
          <View key="healthTrends" className="mb-3">
            <Text className="text-text-primary text-xl font-bold mb-2">
              {t('dashboard.healthTrends', {
                defaultValue: 'Health Trends',
              })}
            </Text>
            {/* Beside the heading, not around it: the heading stays a direct
              child of the card's wrapper, which carries the card margin. */}
            <Pressable
              testID="dashboard-reports-link"
              accessibilityRole="button"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              onPress={() => navigation.navigate('Reports')}
              className="flex-row items-center"
              style={{ position: 'absolute', right: 0, top: 6 }}
            >
              <Text className="text-accent-primary font-medium">
                {t('dashboard.reportsLink', {
                  defaultValue: 'Reports',
                })}
              </Text>
              <Icon
                name="chevron-forward"
                size={14}
                color={accentColor}
                style={{ marginLeft: 2 }}
              />
            </Pressable>
            {(visibleTrends.length > 0 || pinnedCustomReports.length > 0) && (
              <SegmentedControl
                segments={RANGE_SEGMENTS(t)}
                activeKey={trendsRange}
                onSelect={(range) => setTrendView({ range })}
              />
            )}
            <HealthTrendsPager
              steps={trends.steps}
              weight={weightSeries}
              sleep={trends.sleep}
              hydration={trends.hydration}
              calories={trends.calories}
              heartRate={trends.heartRate}
              vo2max={trends.vo2max}
              mood={trends.mood}
              bloodPressure={trends.bloodPressure}
              expenditure={trends.expenditure}
              range={trendsRange}
              weightUnit={weightUnit}
              waterUnit={waterDisplayUnit}
              hydrationGoals={trends.hydration.hydrationGoals}
              weightGoal={weightGoal}
              weightTrendOptions={weightTrendOptions}
              calorieGoals={trends.calories.calorieGoals}
              visibleTrends={visibleTrends}
              customReports={pinnedCustomReports}
              activePage={trendView.index}
              onPageSelected={(index) => setTrendView({ index })}
            />
            <WeightPlateauCard enabled={isConnected} />
          </View>
        );
      case 'trainingLoad':
        return (
          <TrainingLoadDashboardCard
            key="trainingLoad"
            navigation={navigation}
          />
        );
      case 'labResults':
        return <LabResultsCard key="labResults" navigation={navigation} />;
      case 'oralCare':
        return (
          <OralCareCard
            key="oralCare"
            navigation={navigation}
            selectedDate={selectedDate}
          />
        );
      case 'routines':
        return hasDashboardRoutines ? (
          <RoutinesCard
            key="routines"
            variant="card"
            selectedDate={selectedDate}
          />
        ) : null;
      case 'challenges':
        return <ChallengesCard key="challenges" navigation={navigation} />;
      case 'mindfulness':
        return (
          <MindfulnessCard
            key="mindfulness"
            sessions={mindfulSessions}
            totalMindfulMinutes={totalMindfulMinutes}
            selectedDate={selectedDate}
            onSaveSession={saveMindfulSession}
            onDeleteSession={deleteMindfulSession}
            onPressDetails={() =>
              navigation.navigate('MindfulnessDetail', { selectedDate })
            }
          />
        );
    }
  };

  return {
    renderCard,
    hasCard,
    dependencies,
    summary,
    isLoading,
    isError,
    refetch,
    isPreferencesLoading,
    isPreferencesError,
    refetchPreferences,
    refetchTrends,
    refetchCustomNutrients,
    refetchNutrientPrefs,
    refetchCaffeine,
    activeWaterContainer,
    servingVolume,
    waterDisplayUnit,
    logCustomWaterAmount,
    customAmountSheetRef,
  };
}
