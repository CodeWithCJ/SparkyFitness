import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, useWindowDimensions } from 'react-native';
import { useCSSVariable } from 'uniwind';
import ProgressRing from './ProgressRing';
import { formatLocalizedNumber } from '../localization';
import Icon from './Icon';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import {
  energyUnitLabel,
  formatEnergyNumber,
  roundedEnergy,
} from '../utils/energyUnit';

interface SideStatProps {
  icon: 'food' | 'flame';
  color: string;
  label: string;
  value: string;
  unit: string;
  layout: 'side' | 'row' | 'column';
}

const statStyles = {
  side: 'flex-1 items-center gap-1',
  row: 'flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border-subtle pt-2',
  column: 'items-start gap-1 border-t border-border-subtle pt-2',
};

function SideStat({ icon, color, label, value, unit, layout }: SideStatProps) {
  const { t } = useTranslation();
  return (
    // Recreate the native row so iOS drops its measured width when text size changes.
    <View
      key={layout}
      accessible
      accessibilityLabel={t('dashboard.energyStatLabel', {
        defaultValue: '{{label}}, {{value}} {{unit}}',
        label,
        value,
        unit,
      })}
      className={statStyles[layout]}
    >
      <View
        className={
          layout !== 'side'
            ? 'max-w-full flex-row items-center gap-2'
            : 'items-center gap-1.5'
        }
      >
        <Icon name={icon} color={color} size={20} />
        <Text
          className={`shrink text-xs text-text-secondary ${layout === 'side' ? 'text-center' : ''}`}
        >
          {label}
        </Text>
      </View>
      <Text className="max-w-full text-xl font-bold tabular-nums text-text-primary">
        {value}
      </Text>
    </View>
  );
}

interface CalorieRingCardProps {
  caloriesConsumed: number;
  caloriesBurned: number;
  calorieGoal: number;
  remainingCalories: number;
  progressPercent: number;
  /** A short line under the ring, such as the breastfeeding extra. */
  note?: string | null;
}

const CalorieRingCard: React.FC<CalorieRingCardProps> = ({
  caloriesConsumed,
  caloriesBurned,
  calorieGoal,
  remainingCalories,
  progressPercent,
  note,
}) => {
  const { t } = useTranslation();
  const { width, fontScale } = useWindowDimensions();
  const [cardWidth, setCardWidth] = useState(0);
  const availableWidth = cardWidth || width - 32;
  // Keep the 160 pt ring at 360 dp, leaving space for five-digit kJ totals.
  const stacked = availableWidth < 208 + 2 * 60 * fontScale || fontScale > 1.25;
  const energyUnit = useEnergyUnit();
  const [track, indigo, violet, activeEnergy] = useCSSVariable([
    '--color-progress-track',
    '--color-calories',
    '--color-cat-violet',
    '--color-active-energy',
  ]) as [string, string, string, string];
  const unit = energyUnitLabel(energyUnit, t);
  const remaining = roundedEnergy(remainingCalories, energyUnit) || 0;
  const balance = formatLocalizedNumber(remaining);
  const goal = formatEnergyNumber(calorieGoal, energyUnit);
  // Reserve the ring, gap and padding first. Keep both stats in the same layout.
  const fullWidthBalance = stacked && availableWidth - 104 < 140 * fontScale;
  const statLayout = fullWidthBalance ? 'column' : stacked ? 'row' : 'side';
  const balanceSize =
    Math.abs(remaining) >= 10000
      ? 'text-xl'
      : Math.abs(remaining) >= 1000
        ? 'text-2xl'
        : 'text-3xl';
  const ring = (
    <ProgressRing
      progress={progressPercent}
      size={stacked ? 60 : 160}
      strokeWidth={stacked ? 5 : 12}
      color={indigo}
      highlight={violet}
      backgroundColor={track}
    />
  );
  const consumed = (
    <SideStat
      label={t('dashboard.consumed', { defaultValue: 'Consumed' })}
      icon="food"
      color={indigo}
      unit={unit}
      value={formatEnergyNumber(caloriesConsumed, energyUnit)}
      layout={statLayout}
    />
  );
  const burned = (
    <SideStat
      label={t('dashboard.burned', { defaultValue: 'Burned' })}
      icon="flame"
      color={activeEnergy}
      unit={unit}
      value={formatEnergyNumber(caloriesBurned, energyUnit)}
      layout={statLayout}
    />
  );

  return (
    <View
      testID="calorie-ring-card"
      className={`bg-surface rounded-xl py-4 mb-3 shadow-sm ${stacked && !fullWidthBalance ? 'px-4' : 'px-2'}`}
      onLayout={({ nativeEvent }) => setCardWidth(nativeEvent.layout.width)}
    >
      <View
        className={stacked ? 'gap-2' : 'flex-row items-center justify-center'}
      >
        {!stacked && consumed}
        <View
          className={
            fullWidthBalance
              ? 'gap-1'
              : stacked
                ? 'flex-row items-center gap-3'
                : 'relative mx-1 items-center justify-center'
          }
        >
          {!fullWidthBalance && ring}
          <View
            accessible
            accessibilityLabel={t('dashboard.energyBalanceLabel', {
              defaultValue:
                '{{balance}} {{unit}} remaining, goal {{goal}} {{unit}}',
              balance,
              goal,
              unit,
            })}
            className={
              fullWidthBalance
                ? ''
                : stacked
                  ? 'min-w-0 flex-1'
                  : 'absolute inset-x-4 items-center justify-center'
            }
          >
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
              {fullWidthBalance && ring}
              <Text
                className={`max-w-full text-xs font-medium text-text-secondary ${stacked ? '' : 'text-center'}`}
              >
                {t('dashboard.remaining', { defaultValue: 'remaining' })}
              </Text>
            </View>
            <Text
              className={`font-bold tabular-nums text-text-primary ${balanceSize}`}
            >
              {balance}
            </Text>
            <Text
              className={`text-xs text-text-secondary ${stacked ? '' : 'text-center'}`}
            >
              {t('dashboard.ofCaloriesWithUnit', {
                defaultValue: 'of {{value}} {{unit}}',
                value: goal,
                unit,
              })}
            </Text>
          </View>
        </View>

        {stacked && consumed}
        {burned}
      </View>
      {note ? (
        <Text className="text-text-secondary text-xs text-center mt-2">
          {note}
        </Text>
      ) : null}
    </View>
  );
};

export default CalorieRingCard;
