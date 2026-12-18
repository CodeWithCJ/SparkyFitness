import React, { useContext } from 'react';
import { NavigationContext } from '@react-navigation/native';
import { QueryClientContext } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { TouchableOpacity, View, Text, ActivityIndicator } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { toDisplayCarbs, type LiveNutritionDelta } from '@workspace/shared';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { useLiveDailyTotals } from '../hooks/useLiveDailyTotals';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import { formatLocalizedNumber } from '../localization';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';
import { getNetCarbsValue } from '../utils/nutrientUtils';

interface LiveDailyTotalsStripProps {
  date: string;
  delta: Partial<LiveNutritionDelta>;
  showNetCarbs?: boolean;
  enabled?: boolean;
}

const FocusRefetcher: React.FC<{ refetch: () => void; enabled: boolean }> = ({
  refetch,
  enabled,
}) => {
  useRefetchOnFocus(refetch, enabled);
  return null;
};

const LiveDailyTotalsStrip: React.FC<LiveDailyTotalsStripProps> = (props) => {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) {
    return null;
  }
  return <LiveDailyTotalsStripInner {...props} />;
};

const LiveDailyTotalsStripInner: React.FC<LiveDailyTotalsStripProps> = ({
  date,
  delta,
  showNetCarbs = false,
  enabled = true,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const displayMode = useAppPreferencesStore(
    (s) => s.liveDailyTotalsDisplayMode
  );
  const setDisplayMode = useAppPreferencesStore(
    (s) => s.setLiveDailyTotalsDisplayMode
  );

  const [caloriesColor, trackColor, proteinColor, carbsColor, fatColor] =
    useCSSVariable([
      '--color-calories',
      '--color-progress-track',
      '--color-macro-protein',
      '--color-macro-carbs',
      '--color-macro-fat',
    ]) as [string, string, string, string, string];

  const hasNavigation = useContext(NavigationContext) !== undefined;
  const { totals, isLoading, isEnabled, refetch } = useLiveDailyTotals({
    date,
    delta,
    enabled,
  });

  if (!isEnabled) {
    return null;
  }

  const toggleMode = () => {
    setDisplayMode(displayMode === 'consumed' ? 'remaining' : 'consumed');
  };

  if (isLoading && !totals) {
    return (
      <>
        {hasNavigation && (
          <FocusRefetcher refetch={refetch} enabled={isEnabled} />
        )}
        <View
          testID="live-daily-totals-loading"
          className="bg-surface border-b border-border px-4 py-2.5 flex-row items-center justify-center gap-2"
        >
          <ActivityIndicator size="small" />
          <Text className="text-xs text-text-muted">
            {t('liveDailyTotals.loading', {
              defaultValue: 'Loading day totals…',
            })}
          </Text>
        </View>
      </>
    );
  }

  if (!totals) {
    return hasNavigation ? (
      <FocusRefetcher refetch={refetch} enabled={isEnabled} />
    ) : null;
  }

  const unit = energyUnitLabel(energyUnit, t);
  const { eaten, budget, remaining, hasGoal, progress } = totals.calories;
  const isRemainingMode = displayMode === 'remaining' && hasGoal;
  const barPercent = Math.min(100, Math.max(0, Math.round(progress * 100)));

  const carbsConsumed = showNetCarbs
    ? getNetCarbsValue(totals.carbs.consumed, totals.fiber.consumed)
    : totals.carbs.consumed;
  const carbsGoal =
    showNetCarbs && totals.carbs.goal > 0
      ? toDisplayCarbs(
          totals.carbs.goal,
          totals.fiber.goal ?? 0,
          'excluding_fiber'
        )
      : totals.carbs.goal;
  const carbsRemaining = carbsGoal > 0 ? carbsGoal - carbsConsumed : 0;

  const macroItems = [
    {
      key: 'protein',
      label: t('nutrients.protein', { defaultValue: 'Protein' }),
      consumed: totals.protein.consumed,
      goal: totals.protein.goal,
      remaining: totals.protein.remaining,
      color: proteinColor,
    },
    {
      key: 'carbs',
      label: showNetCarbs
        ? t('nutrients.netCarbs', { defaultValue: 'Net Carbs' })
        : t('nutrients.carbs', { defaultValue: 'Carbs' }),
      consumed: carbsConsumed,
      goal: carbsGoal,
      remaining: carbsRemaining,
      color: carbsColor,
    },
    {
      key: 'fat',
      label: t('nutrients.fat', { defaultValue: 'Fat' }),
      consumed: totals.fat.consumed,
      goal: totals.fat.goal,
      remaining: totals.fat.remaining,
      color: fatColor,
    },
    {
      key: 'fiber',
      label: t('nutrients.fiber', { defaultValue: 'Fiber' }),
      consumed: totals.fiber.consumed,
      goal: totals.fiber.goal,
      remaining: totals.fiber.remaining,
      color: undefined as string | undefined,
    },
  ];

  return (
    <>
      {hasNavigation && (
        <FocusRefetcher refetch={refetch} enabled={isEnabled} />
      )}
      <TouchableOpacity
        testID="live-daily-totals-strip"
        onPress={toggleMode}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={t('liveDailyTotals.accessibilityLabel', {
          defaultValue: 'Live daily totals',
        })}
        accessibilityHint={t('liveDailyTotals.toggleHint', {
          defaultValue: 'Tap to switch between consumed and remaining totals',
        })}
        className="bg-surface border-b border-border px-4 py-2"
      >
        <View className="flex-row items-baseline justify-between">
          <View className="flex-row items-baseline gap-1.5 flex-shrink">
            <Text className="text-xs font-semibold text-text-secondary">
              {isRemainingMode
                ? t('liveDailyTotals.dayRemaining', {
                    defaultValue: 'Remaining',
                  })
                : t('liveDailyTotals.dayTotal', {
                    defaultValue: 'Day total',
                  })}
            </Text>
            {isRemainingMode ? (
              <Text
                testID="live-daily-totals-calories"
                className={`text-sm font-bold ${
                  remaining < 0 ? 'text-error' : 'text-text-primary'
                }`}
              >
                {formatEnergyNumber(Math.abs(remaining), energyUnit)} {unit}{' '}
                <Text className="text-xs font-normal text-text-muted">
                  {remaining >= 0
                    ? t('diarySummary.remaining', { defaultValue: 'remaining' })
                    : t('diarySummary.over', { defaultValue: 'over' })}
                </Text>
              </Text>
            ) : (
              <Text
                testID="live-daily-totals-calories"
                className="text-sm font-bold text-text-primary"
              >
                {formatEnergyNumber(eaten, energyUnit)}
                {hasGoal && (
                  <Text className="text-xs font-semibold text-text-muted">
                    {/* i18n-audit-ignore-next-line hardcoded-ui-text -- slash and spacing are numeric presentation punctuation. */}
                    {t('nutrition.goalSeparator', {
                      defaultValue: ' / {{value}}',
                      value: formatEnergyNumber(budget, energyUnit),
                    })}
                  </Text>
                )}{' '}
                <Text className="text-xs font-normal text-text-muted">
                  {unit}
                </Text>
              </Text>
            )}
          </View>

          {hasGoal && (
            <Text
              testID="live-daily-totals-secondary-calories"
              className={`text-xs font-semibold ${
                !isRemainingMode && remaining < 0
                  ? 'text-error'
                  : 'text-text-secondary'
              }`}
            >
              {isRemainingMode
                ? `${formatEnergyNumber(eaten, energyUnit)} / ${formatEnergyNumber(budget, energyUnit)} ${unit}`
                : `${formatEnergyNumber(Math.abs(remaining), energyUnit)} ${
                    remaining >= 0
                      ? t('liveDailyTotals.leftShort', { defaultValue: 'left' })
                      : t('diarySummary.over', { defaultValue: 'over' })
                  }`}
            </Text>
          )}
        </View>

        {hasGoal && (
          <View
            className="h-[3px] rounded-full overflow-hidden mt-1.5 mb-1.5"
            style={{ backgroundColor: trackColor }}
          >
            <View
              className="h-full rounded-full"
              style={{
                width: `${barPercent}%`,
                backgroundColor: caloriesColor,
              }}
            />
          </View>
        )}

        <View className={`flex-row justify-between ${hasGoal ? '' : 'mt-1.5'}`}>
          {macroItems.map((macro) => {
            const hasMacroGoal = macro.goal > 0;
            const showMacroRemaining =
              displayMode === 'remaining' && hasMacroGoal;
            const isOver = showMacroRemaining && macro.remaining < 0;
            let valueText: string;
            if (showMacroRemaining) {
              valueText =
                macro.remaining >= 0
                  ? t('liveDailyTotals.macroLeft', {
                      defaultValue: '{{value}}g left',
                      value: formatLocalizedNumber(Math.round(macro.remaining)),
                    })
                  : t('liveDailyTotals.macroOver', {
                      defaultValue: '-{{value}}g',
                      value: formatLocalizedNumber(
                        Math.round(Math.abs(macro.remaining))
                      ),
                    });
            } else if (hasMacroGoal) {
              valueText = t('liveDailyTotals.macroConsumedWithGoal', {
                defaultValue: '{{consumed}}/{{goal}}g',
                consumed: formatLocalizedNumber(Math.round(macro.consumed)),
                goal: formatLocalizedNumber(Math.round(macro.goal)),
              });
            } else {
              valueText = t('liveDailyTotals.macroConsumed', {
                defaultValue: '{{value}}g',
                value: formatLocalizedNumber(Math.round(macro.consumed)),
              });
            }

            return (
              <View
                key={macro.key}
                className="flex-1 items-center"
                testID={`live-daily-totals-macro-${macro.key}`}
              >
                <View className="flex-row items-center gap-1">
                  {macro.color ? (
                    <View
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: macro.color }}
                    />
                  ) : null}
                  <Text
                    className="text-[11px] text-text-muted"
                    numberOfLines={1}
                  >
                    {macro.label}
                  </Text>
                </View>
                <Text
                  className={`text-xs font-semibold ${
                    isOver ? 'text-error' : 'text-text-primary'
                  }`}
                  numberOfLines={1}
                >
                  {valueText}
                </Text>
              </View>
            );
          })}
        </View>
      </TouchableOpacity>
    </>
  );
};

export default LiveDailyTotalsStrip;
