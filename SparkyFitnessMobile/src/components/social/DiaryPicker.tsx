import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';
import { useAppLocale } from '../../localization';
import { fetchDailySummary } from '../../services/api/dailySummaryApi';
import { fetchFoodEntryMealsByDate } from '../../services/api/foodEntryMealsApi';
import type { SocialShareSource } from '../../types/social';
import { useToday } from '../../hooks/useDeviceClock';
import { addDays, formatDateLabel } from '../../utils/dateUtils';

interface Props {
  onPick: (source: SocialShareSource) => void;
}

/** One day of the diary, as things that can be attached to a post. */
const DiaryPicker: React.FC<Props> = ({ onPick }) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const [muted] = useCSSVariable(['--color-text-muted']) as [string];
  const today = useToday();
  const [date, setDate] = useState(today);
  const day = useQuery({
    queryKey: ['social', 'diary', date],
    // Diary edits do not invalidate this list, so it is read on every opening.
    staleTime: 0,
    queryFn: async () => {
      const [summary, meals] = await Promise.all([
        fetchDailySummary(date),
        fetchFoodEntryMealsByDate(date),
      ]);
      return { summary, meals };
    },
  });

  const items: SocialShareSource[] = day.data
    ? [
        ...day.data.summary.exerciseSessions.map(
          (session): SocialShareSource => ({
            kind: session.type === 'preset' ? 'session' : 'exercise',
            id: session.id,
            label:
              session.name ??
              (session.type === 'individual'
                ? (session.exercise_snapshot?.name ?? '')
                : ''),
          })
        ),
        ...day.data.meals.map((meal): SocialShareSource => ({
          kind: 'meal',
          id: meal.id,
          label: meal.name,
        })),
        ...day.data.summary.foodEntries
          .filter((entry) => !entry.food_entry_meal_id)
          .map((entry): SocialShareSource => ({
            kind: 'food',
            id: entry.id,
            label: entry.food_name ?? '',
          })),
      ]
    : [];

  const arrow = (direction: -1 | 1, label: string) => (
    <Pressable
      className="min-h-11 min-w-11 items-center justify-center"
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={direction === 1 && date >= today}
      onPress={() => setDate(addDays(date, direction))}
    >
      <Icon
        name={direction === -1 ? 'chevron-back' : 'chevron-forward'}
        size={18}
        color={muted}
      />
    </Pressable>
  );

  return (
    <View className="rounded-xl bg-surface px-2 pb-2">
      <View className="flex-row items-center justify-between">
        {arrow(
          -1,
          t('social.composer.previousDay', { defaultValue: 'Previous day' })
        )}
        <Text className="text-sm font-semibold text-text-primary">
          {formatDateLabel(date, t, locale, today)}
        </Text>
        {arrow(1, t('social.composer.nextDay', { defaultValue: 'Next day' }))}
      </View>
      {day.isLoading ? <ActivityIndicator className="py-3" /> : null}
      {!day.isLoading && items.length === 0 ? (
        <Text className="py-3 text-center text-sm text-text-muted">
          {day.isError
            ? t('social.composer.diaryFailed', {
                defaultValue: 'Could not load that day.',
              })
            : t('social.composer.diaryEmpty', {
                defaultValue: 'Nothing logged on this day.',
              })}
        </Text>
      ) : null}
      {items.map((item) => (
        <Pressable
          key={`${item.kind}-${item.id}`}
          className="min-h-11 flex-row items-center gap-2 px-2"
          accessibilityRole="button"
          onPress={() => onPick(item)}
        >
          <Icon
            name={
              item.kind === 'session' || item.kind === 'exercise'
                ? 'exercise'
                : 'food'
            }
            size={18}
            color={muted}
          />
          <Text className="flex-1 text-sm text-text-primary" numberOfLines={1}>
            {item.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
};

export default DiaryPicker;
