import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import {
  cardioSessionHeadline,
  daysBetween,
  type ExerciseActivityQueryItem,
  EnergyUnit,
} from '@workspace/shared';
import { formatLocalizedNumber, useAppLocale } from '../../localization';
import Icon from '../Icon';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { energyUnitLabel, formatEnergyNumber } from '../../utils/energyUnit';

type ExerciseSessionListProps = {
  sessions: readonly ExerciseActivityQueryItem[];
  today: string;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
} & (
  | {
      kind: 'cardio';
      distanceUnit: 'km' | 'miles';
      onOpen: (session: ExerciseActivityQueryItem) => void;
    }
  | { kind: 'mobility' }
);

const dateFromDay = (day: string) => {
  const [year, month, date] = day.slice(0, 10).split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1);
};

const dayLabel = (t: TFunction, day: string, today: string, locale: string) => {
  const age = daysBetween(day.slice(0, 10), today);
  if (age <= 0) {
    return t('exerciseStatistics.recovery.today', { defaultValue: 'Today' });
  }
  if (age === 1) {
    return t('exerciseStatistics.recovery.yesterday', {
      defaultValue: 'Yesterday',
    });
  }
  return age < 7
    ? dateFromDay(day).toLocaleDateString(locale, { weekday: 'long' })
    : dateFromDay(day).toLocaleDateString(locale, {
        month: 'short',
        day: 'numeric',
      });
};

const headlineText = (
  t: TFunction,
  session: ExerciseActivityQueryItem,
  distanceUnit: 'km' | 'miles',
  energyUnit: EnergyUnit
) => {
  const stat = cardioSessionHeadline(session);
  if (stat.kind === 'distance') {
    const value = formatLocalizedNumber(stat.value, {
      minimumFractionDigits: stat.value >= 10 ? 1 : 2,
      maximumFractionDigits: stat.value >= 10 ? 1 : 2,
    });
    return `${value} ${
      distanceUnit === 'miles'
        ? t('exerciseStatistics.cardio.unitMi', { defaultValue: 'mi' })
        : t('exerciseStatistics.cardio.unitKm', { defaultValue: 'km' })
    }`;
  }
  if (stat.kind === 'calories') {
    return t('exerciseStatistics.cardio.caloriesWithUnit', {
      defaultValue: '{{value}} {{unit}}',
      value: formatEnergyNumber(stat.value, energyUnit),
      unit: energyUnitLabel(energyUnit, t),
    });
  }
  return t('exerciseStatistics.cardio.minutes', {
    count: stat.value,
    formattedCount: formatLocalizedNumber(stat.value),
    defaultValue: '{{formattedCount}} min',
    defaultValue_one: '{{formattedCount}} min',
    defaultValue_other: '{{formattedCount}} min',
  });
};

/** Sessions are shown in query order and grouped by calendar month. */
const ExerciseSessionList: React.FC<ExerciseSessionListProps> = (props) => {
  const { sessions, today, hasMore, isLoadingMore, onLoadMore } = props;
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const locale = useAppLocale();

  const groups = useMemo(() => {
    const result: { label: string; items: ExerciseActivityQueryItem[] }[] = [];
    for (const session of sessions) {
      const label = dateFromDay(session.entryDate).toLocaleDateString(locale, {
        month: 'long',
        year: 'numeric',
      });
      const last = result[result.length - 1];
      if (last && last.label === label) {
        last.items.push(session);
      } else {
        result.push({ label, items: [session] });
      }
    }
    return result;
  }, [locale, sessions]);

  return (
    <View>
      {groups.map((group) => (
        <View key={group.label} className="mb-3">
          <Text className="text-text-secondary text-sm font-semibold mb-2">
            {group.label}
          </Text>
          <View className="bg-surface rounded-xl shadow-sm overflow-hidden">
            {group.items.map((session, index) => {
              const rowClassName = `px-4 py-3 flex-row items-center justify-between ${
                index < group.items.length - 1
                  ? 'border-b border-border-subtle'
                  : ''
              }`;
              const content = (
                <>
                  <View className="flex-1 mr-3">
                    <Text
                      className="text-text-primary text-sm"
                      numberOfLines={1}
                    >
                      {session.exerciseName}
                    </Text>
                    <Text className="text-text-primary text-lg font-semibold">
                      {props.kind === 'cardio'
                        ? headlineText(
                            t,
                            session,
                            props.distanceUnit,
                            energyUnit
                          )
                        : t('exerciseStatistics.mobility.duration', {
                            defaultValue: '{{value}} min',
                            value: formatLocalizedNumber(
                              session.durationMinutes,
                              {
                                maximumFractionDigits: 2,
                              }
                            ),
                          })}
                    </Text>
                  </View>
                  <Text className="text-text-secondary text-sm">
                    {dayLabel(t, session.entryDate, today, locale)}
                  </Text>
                </>
              );
              return props.kind === 'cardio' ? (
                <Pressable
                  key={session.id}
                  onPress={() => props.onOpen(session)}
                  accessibilityRole="button"
                  className={`${rowClassName} gap-2`}
                  style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
                >
                  {content}
                  <Icon name="chevron-forward" size={16} color="#999" />
                </Pressable>
              ) : (
                <View key={session.id} className={rowClassName}>
                  {content}
                </View>
              );
            })}
          </View>
        </View>
      ))}
      {hasMore ? (
        <Pressable
          onPress={onLoadMore}
          disabled={isLoadingMore}
          accessibilityRole="button"
          className="py-3 items-center rounded-lg border border-border-subtle"
        >
          {isLoadingMore ? (
            <ActivityIndicator />
          ) : (
            <Text className="text-text-secondary text-sm font-medium">
              {t('exerciseStatistics.cardio.olderSessions', {
                defaultValue: 'Older sessions',
              })}
            </Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
};

export default ExerciseSessionList;
