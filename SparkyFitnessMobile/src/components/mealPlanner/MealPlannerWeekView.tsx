import { useCallback, useMemo, useRef, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import {
  addDays,
  plannedNutritionByDay,
  plannerDays,
  toWeekStart,
  weekStartOf,
  type MealPlannerEntry,
} from '@workspace/shared';
import ActionSheet, { type ActionSheetRef } from '../ActionSheet';
import Icon from '../Icon';
import StatusView from '../StatusView';
import Button from '../ui/Button';
import { useMealPlans, useMealTypes } from '../../hooks';
import { useAdjustedDailyGoal } from '../../hooks/useGoals';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import {
  useMealPlanner,
  useMealPlannerMutations,
} from '../../hooks/useMealPlanner';
import { useToday } from '../../hooks/useDeviceClock';
import { usePreferences } from '../../hooks/usePreferences';
import { useAppLocale, formatLocalizedNumber } from '../../localization';
import { consumePendingMealPlanSelection } from '../../services/mealPlanSelection';
import { formatEnergyNumber, energyUnitLabel } from '../../utils/energyUnit';
import type { RootStackScreenProps } from '../../types/navigation';

type Navigation = RootStackScreenProps<'MealPlans'>['navigation'];

interface PendingAdd {
  date: string;
  mealTypeId: string;
}

/**
 * The dated meal planner on the phone: a week at a time, one day open, its
 * meals and foods by meal type. Nothing is logged until Log or Log day.
 * Adding picks through the meal plan picker of food search.
 */
export default function MealPlannerWeekView({
  navigation,
}: {
  navigation: Navigation;
}) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const insets = useSafeAreaInsets();
  const [accentColor, mutedColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];
  const energyUnit = useEnergyUnit();
  const { preferences } = usePreferences();
  const firstDay = toWeekStart(preferences?.first_day_of_week);
  const today = useToday();
  // Any day of the shown week. The week itself follows the saved first day of
  // the week, so it adjusts when the preference loads after the view mounts.
  const [anchor, setAnchor] = useState(today);
  const weekStart = weekStartOf(anchor, firstDay);
  const [selected, setSelected] = useState(today);
  const weekEnd = addDays(weekStart, 6);
  const days = useMemo(
    () => plannerDays(weekStart, weekEnd),
    [weekStart, weekEnd]
  );
  const { entries, isLoading, isError, refetch } = useMealPlanner(
    weekStart,
    weekEnd
  );
  const { mealTypes } = useMealTypes();
  const { mealPlans } = useMealPlans();
  const { adjustedGoal } = useAdjustedDailyGoal(selected, true);
  const { add, remove, log, logDay, copy, fill, shop } =
    useMealPlannerMutations();
  const addLine = add.mutate;
  const [refreshing, setRefreshing] = useState(false);
  const pendingAdd = useRef<PendingAdd | null>(null);
  const fillSheet = useRef<ActionSheetRef>(null);

  // A pick made in food search comes back here as a meal plan assignment.
  useFocusEffect(
    useCallback(() => {
      const target = pendingAdd.current;
      const selection = consumePendingMealPlanSelection();
      pendingAdd.current = null;
      if (!target || !selection) return;
      const { assignment } = selection;
      const quantity = Number(assignment.quantity);
      if (assignment.item_type === 'meal' && assignment.meal_id) {
        addLine({
          kind: 'meal',
          plan_date: target.date,
          meal_type_id: target.mealTypeId,
          meal_id: assignment.meal_id,
          ...(quantity > 0 && assignment.unit
            ? { quantity, unit: assignment.unit }
            : {}),
        });
      } else if (
        assignment.food_id &&
        assignment.variant_id &&
        quantity > 0 &&
        assignment.unit
      ) {
        addLine({
          kind: 'food',
          plan_date: target.date,
          meal_type_id: target.mealTypeId,
          food_id: assignment.food_id,
          variant_id: assignment.variant_id,
          quantity,
          unit: assignment.unit,
        });
      }
    }, [addLine])
  );

  const totals = plannedNutritionByDay(entries);
  const dayEntries = entries.filter((entry) => entry.plan_date === selected);
  const planned = totals.get(selected)?.calories ?? 0;
  const goal = adjustedGoal?.calories;
  const unitText = energyUnitLabel(energyUnit, t);
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    timeZone: 'UTC',
  });
  const dayMonth = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

  const moveWeek = (offset: number) => {
    const next = addDays(weekStart, offset);
    setAnchor(next);
    setSelected(next);
  };

  const openPicker = (mealTypeId: string, mealTypeName: string) => {
    pendingAdd.current = { date: selected, mealTypeId };
    navigation.navigate('FoodSearch', {
      pickerMode: 'meal-plan',
      mealPlanTarget: {
        dayOfWeek: asDate(selected).getUTCDay(),
        mealTypeId,
        mealTypeName,
      },
    });
  };

  const lineText = (entry: MealPlannerEntry) => {
    if (entry.kind === 'note') return entry.note ?? '';
    return (
      entry.name ??
      t('mealPlanner.unavailable', { defaultValue: 'No longer available' })
    );
  };

  const amountText = (entry: MealPlannerEntry) =>
    entry.quantity == null
      ? null
      : `${formatLocalizedNumber(entry.quantity, { maximumFractionDigits: 2 })} ${entry.unit ?? ''}`.trim();

  const unlogged = dayEntries.some(
    (entry) => entry.kind !== 'note' && !entry.logged
  );

  return (
    <ScrollView
      contentContainerStyle={{
        padding: 16,
        gap: 12,
        paddingBottom: insets.bottom + 24,
      }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={accentColor}
          onRefresh={async () => {
            setRefreshing(true);
            await refetch();
            setRefreshing(false);
          }}
        />
      }
    >
      <View className="flex-row items-center justify-between">
        <TouchableOpacity
          onPress={() => moveWeek(-7)}
          accessibilityRole="button"
          accessibilityLabel={t('mealPlanner.previousWeek', {
            defaultValue: 'Previous week',
          })}
          className="min-h-11 min-w-11 items-center justify-center"
        >
          <Icon name="chevron-back" size={22} color={accentColor} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => {
            setAnchor(today);
            setSelected(today);
          }}
          accessibilityRole="button"
          accessibilityHint={t('mealPlanner.thisWeek', {
            defaultValue: 'This week',
          })}
          className="min-h-11 justify-center"
        >
          <Text className="text-base font-semibold text-text-primary">
            {t('mealPlanner.weekOf', {
              defaultValue: '{{start}} to {{end}}',
              start: dayMonth.format(asDate(weekStart)),
              end: dayMonth.format(asDate(weekEnd)),
            })}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => moveWeek(7)}
          accessibilityRole="button"
          accessibilityLabel={t('mealPlanner.nextWeek', {
            defaultValue: 'Next week',
          })}
          className="min-h-11 min-w-11 items-center justify-center"
        >
          <Icon name="chevron-forward" size={22} color={accentColor} />
        </TouchableOpacity>
      </View>

      <View className="flex-row justify-between">
        {days.map((day) => {
          const active = day === selected;
          const hasLines = entries.some((entry) => entry.plan_date === day);
          return (
            <TouchableOpacity
              key={day}
              onPress={() => setSelected(day)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={dayMonth.format(asDate(day))}
              className={`min-h-14 flex-1 items-center justify-center rounded-lg mx-0.5 ${
                active ? 'bg-accent-primary' : 'bg-surface'
              }`}
            >
              <Text
                className={`text-xs ${active ? 'text-white' : 'text-text-secondary'}`}
              >
                {weekday.format(asDate(day))}
              </Text>
              <Text
                className={`text-base font-semibold ${
                  active
                    ? 'text-white'
                    : day === today
                      ? 'text-accent-primary'
                      : 'text-text-primary'
                }`}
              >
                {asDate(day).getUTCDate()}
              </Text>
              <View
                className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                  hasLines ? (active ? 'bg-white' : 'bg-accent-primary') : ''
                }`}
              />
            </TouchableOpacity>
          );
        })}
      </View>

      <Text className="text-sm text-text-secondary">
        {goal
          ? t('mealPlanner.plannedOfGoal', {
              defaultValue: '{{planned}} of {{goal}} {{unit}}',
              planned: formatEnergyNumber(planned, energyUnit),
              goal: formatEnergyNumber(goal, energyUnit),
              unit: unitText,
            })
          : t('mealPlanner.planned', {
              defaultValue: '{{planned}} {{unit}} planned',
              planned: formatEnergyNumber(planned, energyUnit),
              unit: unitText,
            })}
      </Text>

      {isLoading ? (
        <StatusView loading />
      ) : isError && entries.length === 0 ? (
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={t('mealPlanner.loadError', {
            defaultValue: 'The meal planner could not be loaded.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
            variant: 'primary',
          }}
        />
      ) : (
        mealTypes.map((type) => {
          const lines = dayEntries.filter(
            (entry) => entry.meal_type_id === type.id
          );
          return (
            <View key={type.id} className="gap-2 rounded-xl bg-surface p-3">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-semibold text-text-primary">
                  {type.name}
                </Text>
                <TouchableOpacity
                  onPress={() => openPicker(type.id, type.name)}
                  accessibilityRole="button"
                  accessibilityLabel={t('mealPlanner.addToMeal', {
                    defaultValue: 'Add to {{meal}}',
                    meal: type.name,
                  })}
                  className="min-h-11 min-w-11 items-center justify-center"
                >
                  <Icon name="add" size={22} color={accentColor} />
                </TouchableOpacity>
              </View>
              {lines.map((entry) => {
                const amount = amountText(entry);
                const kcal = entry.nutrition?.calories;
                return (
                  <View
                    key={entry.id}
                    className="flex-row items-center gap-2 rounded-lg bg-raised px-3 py-2"
                  >
                    <View className="flex-1">
                      <Text
                        className={`text-base text-text-primary ${
                          entry.kind === 'note' ? 'italic' : ''
                        }`}
                      >
                        {lineText(entry)}
                      </Text>
                      {amount || kcal != null ? (
                        <Text className="text-xs text-text-secondary">
                          {[
                            amount,
                            kcal == null
                              ? null
                              : `${formatEnergyNumber(kcal, energyUnit)} ${unitText}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      ) : null}
                    </View>
                    {entry.logged ? (
                      <Icon
                        name="checkmark-circle"
                        size={22}
                        color={accentColor}
                        accessibilityLabel={t('mealPlanner.isLogged', {
                          defaultValue: 'Logged',
                        })}
                      />
                    ) : entry.kind !== 'note' ? (
                      <TouchableOpacity
                        onPress={() => log.mutate(entry.id)}
                        disabled={log.isPending}
                        accessibilityRole="button"
                        className="min-h-11 justify-center px-2"
                      >
                        <Text className="text-sm font-semibold text-accent-primary">
                          {t('mealPlanner.log', { defaultValue: 'Log' })}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      onPress={() => remove.mutate(entry.id)}
                      accessibilityRole="button"
                      accessibilityLabel={t('mealPlanner.remove', {
                        defaultValue: 'Remove {{name}}',
                        name: lineText(entry),
                      })}
                      className="min-h-11 min-w-11 items-center justify-center"
                    >
                      <Icon name="close" size={18} color={mutedColor} />
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          );
        })
      )}

      {unlogged ? (
        <Button
          onPress={() => logDay.mutate(selected)}
          disabled={logDay.isPending}
        >
          {t('mealPlanner.logDay', { defaultValue: 'Log day' })}
        </Button>
      ) : null}

      <View className="gap-2 pt-2">
        <Button
          variant="secondary"
          disabled={copy.isPending}
          onPress={() =>
            copy.mutate({
              from_start: addDays(weekStart, -7),
              to_start: weekStart,
              days: 7,
            })
          }
        >
          {t('mealPlanner.copyLastWeek', { defaultValue: 'Copy last week' })}
        </Button>
        {mealPlans.length > 0 ? (
          <Button
            variant="secondary"
            disabled={fill.isPending}
            onPress={() => fillSheet.current?.present()}
          >
            {t('mealPlanner.fillFrom', {
              defaultValue: 'Fill from a repeating plan',
            })}
          </Button>
        ) : null}
        <Button
          variant="secondary"
          disabled={shop.isPending || entries.length === 0}
          onPress={() => shop.mutate({ start: weekStart, end: weekEnd })}
        >
          {t('mealPlanner.shopWeek', {
            defaultValue: 'Add week to shopping list',
          })}
        </Button>
      </View>

      <ActionSheet
        ref={fillSheet}
        title={t('mealPlanner.fillFrom', {
          defaultValue: 'Fill from a repeating plan',
        })}
        items={mealPlans.map((plan) => ({
          key: plan.id,
          label: plan.plan_name,
          onPress: () =>
            fill.mutate({
              template_id: plan.id,
              start: weekStart,
              end: weekEnd,
            }),
        }))}
      />
    </ScrollView>
  );
}
