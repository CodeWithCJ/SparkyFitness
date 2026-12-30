import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { toDisplayCarbs } from '@workspace/shared';

import Icon from './Icon';
import MacroCard from './MacroCard';
import {
  dashboardNutrientMeta,
  getNutrientLabel,
} from '../constants/nutrients';
import type { UserCustomNutrient } from '../hooks/useCustomNutrients';
import type { DailySummary } from '../types/dailySummary';
import type { RootStackParamList } from '../types/navigation';
import { fromExerciseNote } from '../utils/breastfeedingLabel';
import { dayNutrient, getNetCarbsValue } from '../utils/nutrientUtils';

interface DashboardNutrientsCardProps {
  summary: DailySummary;
  /** The picked nutrients, in the order they show. */
  nutrientKeys: readonly string[];
  customNutrients: readonly UserCustomNutrient[];
  showNetCarbs: boolean;
  onOpenDetails: () => void;
  onOpenNutrient: (params: RootStackParamList['NutrientTrends']) => void;
}

const MIN_TWO_COLUMN_WIDTH = 260;
// The Dashboard and the card add 16 dp and 12 dp of padding on each side.
const HORIZONTAL_PADDING = 2 * (16 + 12);

/** The Dashboard's Nutrients card: the picked nutrients, each opening its day. */
const DashboardNutrientsCard: React.FC<DashboardNutrientsCardProps> = ({
  summary,
  nutrientKeys,
  customNutrients,
  showNetCarbs,
  onOpenDetails,
  onOpenNutrient,
}) => {
  const { t } = useTranslation();
  const { width, fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  const stackNutrients =
    (gridWidth || width - HORIZONTAL_PADDING) / fontScale <
    MIN_TWO_COLUMN_WIDTH;
  // CSS variable macro colors are theme-aware (lower saturation than hardcoded hex)
  const [protein, carbs, fat, fiber, accentColor, overfillColor] =
    useCSSVariable([
      '--color-macro-protein',
      '--color-macro-carbs',
      '--color-macro-fat',
      '--color-macro-fiber',
      '--color-accent-primary',
      '--color-progress-overfill',
    ]) as [string, string, string, string, string, string];
  const macroColors: Record<string, string> = {
    protein,
    carbs,
    fat,
    dietary_fiber: fiber,
  };

  // A picked key that is neither built in nor one of the person's own (a custom
  // nutrient since deleted, or the glycemic index, which is no amount) is left out.
  const items = nutrientKeys.flatMap((key) => {
    if (key === 'calories' || key === 'glycemic_index') return [];
    const meta = dashboardNutrientMeta(key);
    const custom = meta
      ? undefined
      : customNutrients.find((nutrient) => nutrient.name === key);
    if (!meta && !custom) return [];
    return [
      {
        key,
        label: meta ? getNutrientLabel(t, key) : key,
        unit: meta?.unit ?? (custom?.unit || 'g'),
        ...dayNutrient(summary, key),
      },
    ];
  });
  if (items.length === 0) return null;

  return (
    <View className="bg-surface rounded-xl p-3 mb-3 shadow-sm">
      <Pressable
        onPress={onOpenDetails}
        className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-2 px-1"
      >
        <Text className="max-w-full text-md font-bold text-text-secondary">
          {t('dashboard.nutrients', { defaultValue: 'Nutrients' })}
        </Text>
        <View className="max-w-full flex-row items-center">
          <Text className="shrink text-xs font-semibold text-accent-primary mr-1">
            {t('common.details', { defaultValue: 'Details' })}
          </Text>
          <Icon name="chevron-forward" size={14} color={accentColor} />
        </View>
      </Pressable>
      <View
        testID="dashboard-nutrients-grid"
        className="flex-row flex-wrap justify-between"
        onLayout={({ nativeEvent }) => setGridWidth(nativeEvent.layout.width)}
      >
        {items.map(({ key, label, unit, consumed, goal }) => {
          const isNetCarbs = key === 'carbs' && showNetCarbs;
          return (
            <MacroCard
              key={key}
              widthClassName={stackNutrients ? 'w-full' : undefined}
              testID={`dashboard-nutrient-${key}`}
              label={
                isNetCarbs
                  ? t('nutrients.netCarbs', {
                      context: 'short',
                      defaultValue: 'Net Carbs',
                    })
                  : label
              }
              consumed={
                isNetCarbs
                  ? getNetCarbsValue(consumed, summary.fiber.consumed)
                  : consumed
              }
              goal={
                isNetCarbs && goal !== undefined
                  ? toDisplayCarbs(
                      goal,
                      summary.fiber.goal ?? 0,
                      'excluding_fiber'
                    )
                  : goal
              }
              color={macroColors[key] ?? accentColor}
              overfillColor={overfillColor}
              unit={unit}
              note={
                key === 'protein' || key === 'carbs' || key === 'fat'
                  ? fromExerciseNote(summary.exerciseMacroAdded?.[key], t)
                  : undefined
              }
              // Trends hold total carbs, so a net carbs card opens them under
              // their own name and goal.
              onPress={() =>
                onOpenNutrient({
                  nutrientKey: key,
                  nutrientLabel: label,
                  unit,
                  goal,
                  initialDay: summary.date,
                })
              }
            />
          );
        })}
      </View>
    </View>
  );
};

export default DashboardNutrientsCard;
