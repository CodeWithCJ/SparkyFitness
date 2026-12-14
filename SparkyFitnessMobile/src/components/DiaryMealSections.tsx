import CopyTimeToggle from './CopyTimeToggle';
import { useCopyTime } from '../hooks/useCopyTime';
import { useRef } from 'react';
import { Text, Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import FoodSummary from './FoodSummary';
import Icon from './Icon';
import { useCSSVariable } from 'uniwind';
import { useCopyFromYesterday } from '../hooks/useCopyFromYesterday';
import { useFoodEntriesRange } from '../hooks/useFoodEntriesRange';
import { dailySummaryQueryKey } from '../hooks/queryKeys';
import { addDays } from '../utils/dateUtils';
import { groupFoodEntriesByMealType } from '../utils/mealNutrition';

type Props = React.ComponentProps<typeof FoodSummary> & {
  date: string;
  offline?: boolean;
  onSearch: (id: string) => void;
};

export default function DiaryMealSections({
  date,
  offline = false,
  onSearch,
  ...props
}: Props) {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  const previousDay = addDays(date, -1);
  const copyTime = useCopyTime(date);
  const source = useFoodEntriesRange({
    enabled: !offline,
    startDate: previousDay,
    endDate: previousDay,
  });
  const { copyFromYesterday, isPending } = useCopyFromYesterday();
  const queryClient = useQueryClient();
  const copying = useRef(false);
  const sourceGroups = groupFoodEntriesByMealType(
    source.data ?? [],
    props.mealTypes
  );
  const copyMeal = (id: string) => {
    if (copying.current) return;
    copying.current = true;
    copyFromYesterday(
      {
        kind: 'selected',
        mealIds: [id],
        targetDate: date,
        ...(copyTime.enabled && { useCurrentTime: true }),
      },
      {
        onSettled: async () => {
          try {
            await queryClient.refetchQueries(
              {
                queryKey: dailySummaryQueryKey(date),
                exact: true,
                type: 'active',
              },
              { cancelRefetch: false }
            );
          } finally {
            copying.current = false;
          }
        },
      }
    );
  };
  return (
    <FoodSummary
      {...props}
      onAddToMeal={onSearch}
      renderMealActions={(group) => {
        const id = group.mealTypeId;
        if (!id || !props.mealTypes.some((meal) => meal.id === id)) return null;
        const previous =
          !offline &&
          !source.isError &&
          !group.entries.length &&
          sourceGroups.find((sourceMeal) => sourceMeal.mealTypeId === id);
        if (!previous) return null;
        const names = previous.entries
          .map((entry) => entry.food_name)
          .filter(Boolean)
          .join(', ');
        const copyLabel = t('copyFromYesterday.title', {
          defaultValue: 'Copy from yesterday',
        });
        return (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[copyLabel, names].filter(Boolean).join(', ')}
              disabled={isPending}
              onPress={() => copyMeal(id)}
              className="ml-11 min-h-11 flex-row items-center gap-2 border-t border-border"
            >
              <Icon name="copy" size={16} color={accent} />
              <Text
                className="shrink text-sm font-semibold text-accent-primary"
                numberOfLines={1}
              >
                {copyLabel}
              </Text>
              {names ? (
                <Text
                  className="flex-1 text-sm text-text-muted"
                  numberOfLines={1}
                >
                  {names}
                </Text>
              ) : null}
            </Pressable>
            <CopyTimeToggle {...copyTime} />
          </>
        );
      }}
    />
  );
}
