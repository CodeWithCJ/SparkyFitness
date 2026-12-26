import React from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text } from 'react-native';
import { useCSSVariable } from 'uniwind';
import ProgressRing from './ProgressRing';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { formatLocalizedNumber } from '../localization';
import { energyUnitLabel, roundedEnergy } from '../utils/energyUnit';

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
  const energyUnit = useEnergyUnit();
  const [progressTrackColor, progressFillColor] = useCSSVariable([
    '--color-progress-track',
    '--color-calories',
  ]) as [string, string];

  const unit = energyUnitLabel(energyUnit, t);
  const energy = (value: number) =>
    formatLocalizedNumber(roundedEnergy(value, energyUnit) || 0);
  return (
    <View className="mb-3 gap-3 rounded-2xl border border-border-subtle bg-surface px-3 py-3">
      <View className="flex-row items-center gap-3">
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <ProgressRing
            progress={progressPercent}
            size={58}
            strokeWidth={5}
            color={progressFillColor}
            backgroundColor={progressTrackColor}
          />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-baseline gap-x-1.5">
            <Text className="text-xl font-semibold tabular-nums text-text-primary">
              {energy(remainingCalories)}
            </Text>
            <Text className="text-sm text-text-secondary">
              {unit} {t('dashboard.remaining', { defaultValue: 'remaining' })}
            </Text>
          </View>
          <Text className="text-xs leading-snug text-text-secondary">
            {t('dashboard.ofCaloriesWithUnit', {
              defaultValue: 'of {{value}} {{unit}}',
              value: energy(calorieGoal),
              unit,
            })}
          </Text>
        </View>
      </View>
      <View className="flex-row flex-wrap justify-between gap-x-4 gap-y-1.5">
        {(
          [
            [
              t('dashboard.consumed', { defaultValue: 'Consumed' }),
              caloriesConsumed,
            ],
            [t('dashboard.burned', { defaultValue: 'Burned' }), caloriesBurned],
          ] as const
        ).map(([label, amount]) => (
          <View
            key={label}
            className="flex-row flex-wrap items-baseline gap-x-1.5"
          >
            <Text className="text-xs text-text-secondary">{label}</Text>
            <Text className="text-sm font-semibold tabular-nums text-text-primary">
              {energy(amount)} {unit}
            </Text>
          </View>
        ))}
      </View>
      {note ? (
        <Text className="text-xs leading-snug text-text-secondary">{note}</Text>
      ) : null}
    </View>
  );
};

export default CalorieRingCard;
