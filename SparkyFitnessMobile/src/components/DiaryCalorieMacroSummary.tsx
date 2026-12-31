import React, { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  View,
  Text,
  TouchableOpacity,
  LayoutAnimation,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { NavigationContext, useIsFocused } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types/navigation';
import { useCSSVariable } from 'uniwind';

import Icon from './Icon';
import {
  breastfeedingLabel,
  fromExerciseNote,
} from '../utils/breastfeedingLabel';
import { workoutRefuelLabel } from '../utils/workoutRefuelLabel';
import NutrientPill from './NutrientPill';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { dayNutrient, getNetCarbsValue } from '../utils/nutrientUtils';
import { toDisplayCarbs } from '@workspace/shared';
import { NUTRIENT_META, getNutrientLabel } from '../constants/nutrients';
import type { DailySummary } from '../types/dailySummary';
import type { UserCustomNutrient } from '../hooks/useCustomNutrients';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';
import { formatLocalizedNumber } from '../localization';

const CORE_MACROS = ['protein', 'carbs', 'fat', 'dietary_fiber'] as const;
const EXTRA_BREAKDOWN_NUTRIENTS = [
  'sugars',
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

interface CalorieBarProps {
  eaten: number;
  goal: number;
  remaining: number;
  progressPercent: number;
}

const CalorieBar: React.FC<CalorieBarProps> = ({
  eaten,
  goal,
  remaining,
  progressPercent,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const [barWidth, setBarWidth] = useState(0);
  const [trackColor, fillColor] = useCSSVariable([
    '--color-progress-track',
    '--color-calories',
  ]) as [string, string];
  const barHeight = 7;
  const borderRadius = 3.5;
  const hasGoal = goal > 0;

  const animatedProgress = useSharedValue(0);
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) return;
    animatedProgress.value = 0;
    animatedProgress.value = withTiming(hasGoal ? progressPercent : 0, {
      duration: 500,
      easing: Easing.out(Easing.cubic),
    });
  }, [isFocused, hasGoal, progressPercent, animatedProgress]);

  const fillWidth = useDerivedValue(() => {
    const p = animatedProgress.value;
    if (p <= 0 || barWidth <= 0) return 0;
    return p > 1 ? barWidth / p : barWidth * p;
  }, [barWidth]);

  const overflowX = useDerivedValue(() => {
    const p = animatedProgress.value;
    if (p <= 1 || barWidth <= 0) return barWidth;
    return barWidth / p + 2;
  }, [barWidth]);

  const overflowWidth = useDerivedValue(() => {
    const p = animatedProgress.value;
    if (p <= 1 || barWidth <= 0) return 0;
    const gapStart = barWidth / p + 2;
    return Math.max(0, barWidth - gapStart);
  }, [barWidth]);

  const fillStyle = useAnimatedStyle(() => ({ width: fillWidth.value }));
  const overflowStyle = useAnimatedStyle(() => ({
    left: overflowX.value,
    width: overflowWidth.value,
  }));

  return (
    <View>
      <View className="flex-row flex-wrap justify-between items-baseline gap-x-2 gap-y-1 mb-3">
        <Text className="max-w-full text-lg font-bold text-text-primary">
          {formatEnergyNumber(eaten, energyUnit)}
          {hasGoal && (
            <Text className="text-lg font-semibold text-text-secondary">
              {/* i18n-audit-ignore-next-line hardcoded-ui-text -- slash and spacing are numeric presentation punctuation. */}
              {t('nutrition.goalSeparator', {
                defaultValue: ' / {{value}}',
                value: formatEnergyNumber(goal, energyUnit),
              })}
            </Text>
          )}
          <Text className="text-sm font-normal text-text-secondary">
            {' '}
            {energyUnitLabel(energyUnit, t)}
          </Text>
        </Text>
        {hasGoal && (
          <Text className="max-w-full text-sm font-bold text-text-primary">
            {formatEnergyNumber(Math.abs(remaining), energyUnit)}
            <Text className="text-sm font-normal text-text-secondary">
              {' '}
              {remaining >= 0
                ? t('diarySummary.remaining', { defaultValue: 'remaining' })
                : t('diarySummary.over', { defaultValue: 'over' })}
            </Text>
          </Text>
        )}
      </View>
      {hasGoal && (
        <View
          className="h-[7px]"
          onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
        >
          {barWidth > 0 && (
            <View
              style={{
                width: barWidth,
                height: barHeight,
                borderRadius,
                overflow: 'hidden',
                backgroundColor: trackColor,
              }}
            >
              <Animated.View
                style={[
                  {
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    height: barHeight,
                    backgroundColor: fillColor,
                  },
                  fillStyle,
                ]}
              />
              <Animated.View
                style={[
                  {
                    position: 'absolute',
                    top: 0,
                    height: barHeight,
                    backgroundColor: fillColor,
                    opacity: 0.65,
                  },
                  overflowStyle,
                ]}
              />
            </View>
          )}
        </View>
      )}
    </View>
  );
};

interface DiaryCalorieMacroSummaryProps {
  summary: DailySummary;
  showNetCarbs: boolean;
  /** Nutrients pinned to the diary (view_group='diary'), built-in or custom, already capped to 4. */
  customNutrientKeys: string[];
  customNutrients: UserCustomNutrient[];
}

const DiaryCalorieMacroSummary: React.FC<DiaryCalorieMacroSummaryProps> = ({
  summary,
  showNetCarbs,
  customNutrientKeys,
  customNutrients,
}) => {
  const { t } = useTranslation();
  const navigation = useContext(NavigationContext) as
    NativeStackNavigationProp<RootStackParamList> | undefined;
  const { width, fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  // Match the Diary gutters before the grid reports its actual width.
  const scaledWidth = (gridWidth || width - 32) / fontScale;
  const pillWidth =
    scaledWidth >= 250 ? '23%' : scaledWidth >= 180 ? '48%' : '100%';
  const [showFullBreakdown, setShowFullBreakdown] = useState(false);
  const energyUnit = useEnergyUnit();
  const diarySummaryVisible = useAppPreferencesStore(
    (s) => s.diarySummaryVisible
  );
  const diarySummaryExpanded = useAppPreferencesStore(
    (s) => s.diarySummaryExpanded
  );
  const setDiarySummaryExpanded = useAppPreferencesStore(
    (s) => s.setDiarySummaryExpanded
  );
  const textSecondary = useCSSVariable('--color-text-secondary') as string;
  const macroProtein = useCSSVariable('--color-macro-protein') as string;
  const macroCarbs = useCSSVariable('--color-macro-carbs') as string;
  const macroFat = useCSSVariable('--color-macro-fat') as string;
  const macroFiber = useCSSVariable('--color-macro-fiber') as string;
  const accentPrimary = useCSSVariable('--color-accent-primary') as string;
  const nutrientColorMap: Record<string, string> = {
    protein: macroProtein,
    carbs: macroCarbs,
    fat: macroFat,
    dietary_fiber: macroFiber,
    sugars: macroCarbs,
    saturated_fat: macroFat,
    monounsaturated_fat: macroFat,
    polyunsaturated_fat: macroFat,
    trans_fat: macroFat,
    cholesterol: macroFat,
    sodium: accentPrimary,
    potassium: accentPrimary,
    calcium: macroFiber,
    iron: macroProtein,
    vitamin_a: macroProtein,
    vitamin_c: macroCarbs,
    caffeine_mg: accentPrimary,
    alcohol_g: macroFat,
  };

  const rotation = useSharedValue(diarySummaryExpanded ? 0 : -90);
  useEffect(() => {
    rotation.value = withTiming(diarySummaryExpanded ? 0 : -90, {
      duration: 200,
    });
  }, [diarySummaryExpanded, rotation]);
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  if (!diarySummaryVisible) {
    return null;
  }

  const { eaten, goal, remaining, progress } = summary.calorieBalance;
  const projection = summary.calorieBalance.tdeeProjection;
  const fatLossEstimate = summary.calorieBalance.fatLossEstimate;
  const fatLossEstimateNote = fatLossEstimate
    ? fatLossEstimate.isPartialDay
      ? t('diarySummary.deficitEstimateTodayNote', {
          defaultValue:
            'Includes resting burn. Full-day estimate if you eat nothing more today. Rough estimate using {{kcalPerKg}} kcal per kg. Not medical advice.',
          kcalPerKg: formatLocalizedNumber(fatLossEstimate.kcalPerKg),
        })
      : t('diarySummary.deficitEstimateNote', {
          defaultValue:
            'Includes resting burn. Rough estimate using {{kcalPerKg}} kcal per kg. Not medical advice.',
          kcalPerKg: formatLocalizedNumber(fatLossEstimate.kcalPerKg),
        })
    : '';
  // "High day +250 kcal" when calorie cycling moved today's goal (#2327).
  const cycling = summary.calorieCycling;
  const cyclingAmount =
    cycling?.status === 'active' && cycling.delta !== 0
      ? formatEnergyNumber(Math.abs(cycling.delta), energyUnit)
      : null;
  const cyclingUnit = energyUnitLabel(energyUnit, t);
  const cyclingLabel = !cyclingAmount
    ? null
    : (cycling?.delta ?? 0) > 0
      ? t('diarySummary.cycling.highDay', {
          defaultValue: 'High day +{{amount}} {{unit}}',
          amount: cyclingAmount,
          unit: cyclingUnit,
        })
      : t('diarySummary.cycling.lowDay', {
          defaultValue: 'Low day −{{amount}} {{unit}}',
          amount: cyclingAmount,
          unit: cyclingUnit,
        });

  const lactationLabel = breastfeedingLabel(
    summary.breastfeeding,
    energyUnit,
    t
  );

  const refuelLabel = workoutRefuelLabel(summary.workoutRefuel, energyUnit, t);

  const handleToggleExpanded = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDiarySummaryExpanded(!diarySummaryExpanded);
  };

  const resolveCoreMacro = (key: (typeof CORE_MACROS)[number]) => {
    if (key === 'protein') {
      return {
        label: t('nutrients.protein', { defaultValue: 'Protein' }),
        consumed: summary.protein.consumed,
        goal: summary.protein.goal || undefined,
      };
    }
    if (key === 'carbs') {
      const consumed = showNetCarbs
        ? getNetCarbsValue(summary.carbs.consumed, summary.fiber.consumed)
        : summary.carbs.consumed;
      return {
        label: showNetCarbs
          ? t('nutrients.netCarbs', { defaultValue: 'Net Carbs' })
          : t('nutrients.carbs', { defaultValue: 'Carbs' }),
        consumed,
        goal:
          summary.carbs.goal > 0
            ? showNetCarbs
              ? toDisplayCarbs(
                  summary.carbs.goal,
                  summary.fiber.goal ?? 0,
                  'excluding_fiber'
                )
              : summary.carbs.goal
            : undefined,
      };
    }
    if (key === 'fat') {
      return {
        label: t('nutrients.fat', { defaultValue: 'Fat' }),
        consumed: summary.fat.consumed,
        goal: summary.fat.goal || undefined,
      };
    }
    return {
      label: t('nutrients.fiber', { defaultValue: 'Fiber' }),
      consumed: summary.fiber.consumed,
      goal: summary.fiber.goal || undefined,
    };
  };

  return (
    <View className="mb-4">
      <TouchableOpacity
        onPress={handleToggleExpanded}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityState={{ expanded: diarySummaryExpanded }}
        accessibilityHint={
          diarySummaryExpanded
            ? t('diarySummary.collapse', {
                defaultValue: 'Collapse this section',
              })
            : t('diarySummary.expand', { defaultValue: 'Expand this section' })
        }
      >
        <View className="flex-row justify-between items-center mb-2">
          <View className="flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-1">
            <Text className="max-w-full text-md font-bold text-text-secondary">
              {t('diarySummary.title', { defaultValue: 'Summary' })}
            </Text>
            {cyclingLabel && (
              <Text
                className="max-w-full text-xs font-semibold text-accent-primary"
                testID="calorie-cycling-label"
              >
                {cyclingLabel}
              </Text>
            )}
          </View>
          <Animated.View style={chevronStyle}>
            <Icon name="chevron-down" size={20} color={textSecondary} />
          </Animated.View>
        </View>
        <CalorieBar
          eaten={eaten}
          goal={goal > 0 ? eaten + remaining : 0}
          remaining={remaining}
          progressPercent={progress / 100}
        />
        {lactationLabel && (
          <Text
            className="text-xs text-text-muted mt-1"
            testID="breastfeeding-label"
          >
            {lactationLabel}
          </Text>
        )}
        {refuelLabel && (
          <Text
            className="text-xs text-text-muted mt-1"
            testID="workout-refuel-label"
          >
            {refuelLabel}
          </Text>
        )}
      </TouchableOpacity>
      {projection && (
        <View className="mt-2 rounded-lg bg-surface px-3 py-2">
          <Text className="text-xs font-semibold text-text-primary">
            {t('diarySummary.projectedTdeeWithUnit', {
              defaultValue: 'Projected TDEE: {{value}} {{unit}}',
              value: formatEnergyNumber(projection.projectedBurn, energyUnit),
              unit: energyUnitLabel(energyUnit, t),
            })}
          </Text>
          <Text className="text-xs text-text-secondary mt-0.5">
            {t('diarySummary.goalModeTargetWithUnit', {
              defaultValue: 'Goal Mode target: {{value}} {{unit}}',
              value: formatEnergyNumber(
                projection.targetCalories ?? goal,
                energyUnit
              ),
              unit: energyUnitLabel(energyUnit, t),
            })}
          </Text>
          <Text className="text-xs text-text-muted mt-0.5">
            {projection.source === 'health_connect_total'
              ? t('diarySummary.healthConnectProjectionSource', {
                  defaultValue: 'Device total calories',
                })
              : projection.source === 'active_plus_bmr'
                ? t('diarySummary.fallbackProjectionSource', {
                    defaultValue: 'BMR + active calories fallback',
                  })
                : t('diarySummary.legacyProjectionSource', {
                    defaultValue: 'Device projection',
                  })}
          </Text>
        </View>
      )}
      {fatLossEstimate && (
        <View
          className="mt-2 rounded-lg bg-surface px-3 py-2"
          testID="fat-loss-estimate"
        >
          <View className="flex-row items-start justify-between gap-2">
            <Text className="flex-1 text-xs font-semibold text-text-primary">
              {fatLossEstimate.deficitKcal >= 0
                ? t('diarySummary.deficitEstimate', {
                    defaultValue:
                      'Estimated deficit: {{deficit}} {{unit}} · ≈ {{grams}} g body fat',
                    deficit: formatEnergyNumber(
                      fatLossEstimate.deficitKcal,
                      energyUnit
                    ),
                    unit: energyUnitLabel(energyUnit, t),
                    grams: formatLocalizedNumber(
                      fatLossEstimate.fatChangeGrams
                    ),
                  })
                : t('diarySummary.surplusEstimate', {
                    defaultValue: 'Estimated surplus: {{surplus}} {{unit}}',
                    surplus: formatEnergyNumber(
                      Math.abs(fatLossEstimate.deficitKcal),
                      energyUnit
                    ),
                    unit: energyUnitLabel(energyUnit, t),
                  })}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t('diarySummary.deficitEstimateInfoLabel', {
                defaultValue: 'About this estimate',
              })}
              hitSlop={8}
              onPress={() =>
                Alert.alert(
                  t('diarySummary.deficitEstimateInfoLabel', {
                    defaultValue: 'About this estimate',
                  }),
                  fatLossEstimateNote
                )
              }
              testID="fat-loss-estimate-info"
            >
              <Icon name="info-circle" size={16} color={textSecondary} />
            </TouchableOpacity>
          </View>
        </View>
      )}
      {diarySummaryExpanded && (
        <View className="mt-3 gap-2">
          <View
            testID="diary-nutrient-grid"
            className="flex-row flex-wrap justify-between gap-y-2"
            onLayout={({ nativeEvent }) =>
              setGridWidth(nativeEvent.layout.width)
            }
          >
            {CORE_MACROS.map((key) => {
              const {
                label,
                consumed,
                goal: macroGoal,
              } = resolveCoreMacro(key);
              return (
                <TouchableOpacity
                  key={key}
                  testID="diary-nutrient-pill"
                  style={{ width: pillWidth }}
                  activeOpacity={0.7}
                  onPress={() =>
                    navigation?.navigate('NutrientTrends', {
                      nutrientKey: key,
                      // Trends hold total carbs, so net carbs open them under
                      // their own name and goal.
                      nutrientLabel: getNutrientLabel(t, key),
                      unit: 'g',
                      goal: dayNutrient(summary, key).goal,
                      initialDay: summary.date,
                    })
                  }
                >
                  <NutrientPill
                    label={label}
                    consumed={consumed}
                    goal={macroGoal}
                    accentColor={nutrientColorMap[key]}
                    note={
                      key === 'dietary_fiber'
                        ? undefined
                        : fromExerciseNote(summary.exerciseMacroAdded?.[key], t)
                    }
                  />
                </TouchableOpacity>
              );
            })}
            {customNutrientKeys.map((name) => {
              const customDef = customNutrients.find((cn) => cn.name === name);
              const meta = NUTRIENT_META[name];
              const label = meta
                ? getNutrientLabel(t, name)
                : (customDef?.name ?? name);
              const unit = meta?.unit ?? customDef?.unit ?? 'g';
              // A pinned nutrient can be a built-in one (caffeine, alcohol), whose
              // amounts are not among the custom totals (#4581).
              const { consumed, goal: nutrientGoal } = dayNutrient(
                summary,
                name
              );
              return (
                <TouchableOpacity
                  key={name}
                  testID="diary-nutrient-pill"
                  style={{ width: pillWidth }}
                  activeOpacity={0.7}
                  onPress={() =>
                    navigation?.navigate('NutrientTrends', {
                      nutrientKey: name,
                      nutrientLabel: label,
                      unit,
                      goal: nutrientGoal,
                      initialDay: summary.date,
                    })
                  }
                >
                  <NutrientPill
                    label={label}
                    consumed={consumed}
                    goal={nutrientGoal}
                    unit={unit}
                    accentColor={nutrientColorMap[name] ?? accentPrimary}
                  />
                </TouchableOpacity>
              );
            })}
            {showFullBreakdown &&
              EXTRA_BREAKDOWN_NUTRIENTS.map((key) => {
                const meta = NUTRIENT_META[key];
                const label = getNutrientLabel(t, key);
                const unit = meta?.unit ?? 'g';
                const { consumed } = dayNutrient(summary, key);
                return (
                  <TouchableOpacity
                    key={key}
                    testID="diary-nutrient-pill"
                    style={{ width: pillWidth }}
                    activeOpacity={0.7}
                    onPress={() =>
                      navigation?.navigate('NutrientTrends', {
                        nutrientKey: key,
                        nutrientLabel: label,
                        unit,
                        initialDay: summary.date,
                      })
                    }
                  >
                    <NutrientPill
                      label={label}
                      consumed={consumed}
                      unit={unit}
                      accentColor={nutrientColorMap[key]}
                    />
                  </TouchableOpacity>
                );
              })}
          </View>
          <TouchableOpacity
            onPress={() => setShowFullBreakdown((prev) => !prev)}
            accessibilityRole="button"
            className="self-start py-1"
          >
            <Text className="text-xs font-semibold text-accent-primary">
              {showFullBreakdown
                ? t('diarySummary.hideFullBreakdown', {
                    defaultValue: 'Hide full nutrient breakdown',
                  })
                : t('diarySummary.showFullBreakdown', {
                    defaultValue: 'Show full nutrient breakdown',
                  })}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

export default DiaryCalorieMacroSummary;
