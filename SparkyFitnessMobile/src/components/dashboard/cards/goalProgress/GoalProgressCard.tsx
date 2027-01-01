import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import ProgressRing from '../../../ProgressRing';
import { useDailySummary } from '../../../../hooks/useDailySummary';
import { useEnergyUnit } from '../../../../hooks/useEnergyUnit';
import { useNutrientGoalPreferences } from '../../../../hooks/useGoals';
import { usePreferences } from '../../../../hooks/usePreferences';
import { useWaitingWaterSummary } from '../../../../hooks/useWaitingWaterSummary';
import {
  formatEnergyNumber,
  energyUnitLabel,
} from '../../../../utils/energyUnit';
import {
  WATER_UNIT_LABELS,
  volumeFromMl,
  formatVolumeForUnit,
} from '../../../../utils/unitConversions';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardStatus,
  Headline,
  Track,
  useCardLayout,
  number,
} from '../AdditionCard';
import { additionLabels } from '../additionLabels';
import { openCardDiary } from '../cardDiary';
import type {
  DashboardCardProps,
  DashboardSampleProps,
  DashboardNavigation,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

const tones = {
  calories: 'calories',
  protein: 'macro-protein',
  water: 'hydration',
};

export default function GoalProgressCard({
  date,
  settings,
  size,
  isConnected,
}: DashboardCardProps<Settings>) {
  const navigation = useNavigation<DashboardNavigation>();
  const { preferences } = usePreferences({ enabled: isConnected });
  const metric = settings.metric;
  const { directions } = useNutrientGoalPreferences({
    enabled: isConnected && metric !== 'water',
  });
  const { summary, isLoading, isError } = useDailySummary({ date });
  const waiting = useWaitingWaterSummary(
    date,
    metric === 'water' && !isConnected && !isLoading && !summary
  );
  const day = summary ?? waiting;
  const waterUnit = preferences?.water_display_unit ?? 'ml';
  const value = day
    ? {
        calories: day.calorieBalance.eaten,
        protein: day.protein.consumed,
        water: day.waterConsumed,
      }[metric]
    : null;
  const goal = day
    ? {
        calories:
          day.calorieGoal > 0
            ? day.calorieBalance.eaten + day.calorieBalance.remaining
            : 0,
        protein: day.protein.goal,
        water: day.waterGoal,
      }[metric]
    : 0;
  const open = () =>
    metric === 'water'
      ? navigation.navigate('WaterLog', { date })
      : openCardDiary(navigation, date, 'meals');
  return (
    <GoalProgressView
      {...{ date, settings, size, isConnected, value, goal, waterUnit }}
      preference={directions?.[metric]}
      onPress={open}
      energy={useEnergyUnit()}
      loading={isLoading}
      error={isError}
    />
  );
}

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const [value, goal] = {
    calories: [1640, 2200],
    protein: [96, 130],
    water: [1600, 2200],
  }[settings.metric];
  return (
    <GoalProgressView
      {...{ date, settings, size }}
      value={value!}
      goal={goal!}
      isConnected
      energy="kcal"
      waterUnit="ml"
    />
  );
}

function GoalProgressView({
  settings,
  size,
  onPress,
  isConnected,
  value,
  goal,
  waterUnit,
  energy,
  preference,
  loading,
  error,
}: DashboardSampleProps<Settings> &
  ViewStatus & {
    value: number | null;
    goal: number;
    energy: ReturnType<typeof useEnergyUnit>;
    waterUnit: NonNullable<
      ReturnType<typeof usePreferences>['preferences']
    >['water_display_unit'] &
      string;
    preference?: NonNullable<
      ReturnType<typeof useNutrientGoalPreferences>['directions']
    >[string];
  }) {
  const { t } = useTranslation();
  const { wide } = useCardLayout(size);
  const metric = settings.metric;
  const [color, track] = useCSSVariable([
    `--color-${tones[metric]}`,
    '--color-progress-track',
  ]) as string[];
  const direction =
    preference?.goalType ?? (metric === 'calories' ? 'maximum' : 'minimum');
  const lower = direction === 'target' ? (preference?.targetMin ?? goal) : goal;
  const upper = direction === 'target' ? (preference?.targetMax ?? goal) : goal;
  const display = (amount: number) => {
    switch (metric) {
      case 'calories':
        return `${formatEnergyNumber(amount, energy)} ${energyUnitLabel(energy, t)}`;
      case 'water':
        return `${formatVolumeForUnit(volumeFromMl(amount, waterUnit), waterUnit)} ${WATER_UNIT_LABELS[waterUnit] ?? waterUnit}`;
      default:
        return t('dashboardAdditions.grams', {
          value: number(amount, 1),
          defaultValue: '{{value}} g',
        });
    }
  };
  const hasGoal = upper > 0;
  const amount = value ?? 0;
  const progress = hasGoal ? amount / upper : 0;
  const detail = !hasGoal
    ? t('dashboardAdditions.noGoal', { defaultValue: 'No goal set' })
    : amount > upper && direction !== 'minimum'
      ? t('dashboardAdditions.overTarget', {
          amount: display(amount - upper),
          defaultValue: '{{amount}} over target',
        })
      : amount < lower
        ? t('dashboardAdditions.remaining', {
            amount: display(lower - amount),
            defaultValue: '{{amount}} remaining',
          })
        : t('dashboardAdditions.goalMet', { defaultValue: 'Goal met' });
  const gauge = wide && size.rowSpan > 1 && hasGoal;
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      tone={tones[metric]}
      size={size}
      onPress={onPress}
    >
      {value == null ? (
        <CardStatus
          label={detail}
          loading={loading}
          error={error}
          connected={isConnected}
        />
      ) : (
        <>
          <View className={wide ? 'flex-row items-center gap-2' : 'gap-0.5'}>
            {gauge && (
              <ProgressRing
                progress={Math.max(0, Math.min(1, progress))}
                size={75}
                strokeWidth={7}
                color={color}
                backgroundColor={track}
              />
            )}
            <View className={wide ? 'flex-1' : undefined}>
              {size.rowSpan > 1 && (
                <Caption>{additionLabels[metric](t)}</Caption>
              )}
              <Headline compact={size.rowSpan === 1} color={color}>
                {display(value)}
              </Headline>
              {!wide && size.rowSpan === 1 && (
                <Caption>
                  {additionLabels[metric](t)}
                  {!hasGoal ? ` · ${detail}` : ''}
                </Caption>
              )}
            </View>
            {(wide || size.rowSpan > 1) && (
              <View className={wide ? 'flex-1' : undefined}>
                {hasGoal && (
                  <Caption>
                    {t('dashboardAdditions.target', {
                      amount:
                        lower === upper
                          ? display(upper)
                          : `${display(lower)} – ${display(upper)}`,
                      defaultValue: 'Target {{amount}}',
                    })}
                  </Caption>
                )}
                <Caption>{detail}</Caption>
              </View>
            )}
          </View>
          {hasGoal && !gauge && <Track fraction={progress} color={color} />}
        </>
      )}
    </AdditionCard>
  );
}
