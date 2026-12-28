import CopyTimeToggle, { CopyTimeError } from './CopyTimeToggle';
import { useCopyTime } from '../hooks/useCopyTime';
import { useRef, useState } from 'react';
import Button from './ui/Button';
import { Text, Pressable, Modal, View, ScrollView } from 'react-native';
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
  onEditPreference?: () => void;
  offline?: boolean;
  selecting?: boolean;
  onSearch: (id: string) => void;
};

export default function DiaryMealSections({
  date,
  offline = false,
  selecting = false,
  onSearch,
  onEditPreference,
  ...props
}: Props) {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  const previousDay = addDays(date, -1);
  const copyTime = useCopyTime('yesterday');
  const source = useFoodEntriesRange({
    enabled: !offline,
    startDate: previousDay,
    endDate: previousDay,
  });
  const [confirmMeal, setConfirmMeal] = useState<string | null>(null);
  const { copyFromYesterday, isPending } = useCopyFromYesterday(
    copyTime.visible ? onEditPreference : undefined
  );
  const queryClient = useQueryClient();
  const copying = useRef(false);
  const sourceGroups = groupFoodEntriesByMealType(
    source.data ?? [],
    props.mealTypes,
    false,
    props.allMealTypes
  );
  const copyMeal = (id: string, enabled: boolean) => {
    if (copying.current) return;
    copying.current = true;
    copyFromYesterday(
      {
        kind: 'selected',
        mealIds: [id],
        targetDate: date,
        ...(enabled && { useCurrentTime: true }),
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
  if (selecting) return <FoodSummary {...props} />;
  return (
    <>
      <FoodSummary
        {...props}
        onAddToMeal={onSearch}
        renderMealActions={(group) => {
          const id = group.mealTypeId;
          if (!id || !props.mealTypes.some((meal) => meal.id === id))
            return null;
          const previous =
            !offline &&
            !source.isError &&
            !group.entries.length &&
            sourceGroups.find((sourceMeal) => sourceMeal.mealTypeId === id);
          if (!previous) return null;
          if (copyTime.retry) return <CopyTimeError retry={copyTime.retry} />;
          const names = previous.entries
            .map((entry) => entry.food_name)
            .filter(Boolean)
            .join(', ');
          const copyLabel = t('copyFromYesterday.title', {
            defaultValue: 'Copy from yesterday',
          });
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[copyLabel, names].filter(Boolean).join(', ')}
              disabled={isPending || !copyTime.visible}
              onPress={() =>
                !copyTime.skipPrompt
                  ? setConfirmMeal(id)
                  : copyMeal(id, copyTime.enabled)
              }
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
          );
        }}
      />
      {confirmMeal && copyTime.visible && (
        <YesterdayChoiceModal
          choice={copyTime}
          onClose={() => setConfirmMeal(null)}
          onCopy={(enabled) => copyMeal(confirmMeal, enabled)}
        />
      )}
    </>
  );
}

export function YesterdayChoiceModal({
  choice,
  onCopy,
  onClose,
}: {
  choice: ReturnType<typeof useCopyTime>;
  onCopy?: (enabled: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  const [draft, setDraft] = useState({
    enabled: choice.enabled,
    skipPrompt: choice.skipPrompt,
  });
  return (
    <Modal transparent animationType="slide" onRequestClose={() => onClose()}>
      <View className="flex-1 justify-end bg-black/50">
        <ScrollView
          className="max-h-[85%] rounded-t-3xl bg-surface"
          contentContainerClassName="gap-4 px-5 pt-6 pb-12"
        >
          <Text className="text-lg font-semibold text-text-primary">
            {onCopy
              ? t('copyFromYesterday.title', {
                  defaultValue: 'Copy from yesterday',
                })
              : t('copyFromYesterday.changePreference', {
                  defaultValue: 'Change preference',
                })}
          </Text>
          <CopyTimeToggle
            visible
            enabled={draft.enabled}
            skipPrompt={false}
            change={(enabled) => setDraft({ ...draft, enabled })}
          />
          <Text className="text-text-muted">
            {!onCopy
              ? t('copyFromYesterday.future', {
                  defaultValue: 'Changes apply to future copies only.',
                })
              : draft.enabled
                ? t('copyFromYesterday.nowHint', {
                    defaultValue:
                      'All copied foods will use the current time of day.',
                  })
                : t('copyFromYesterday.originalHint', {
                    defaultValue: 'Each food will keep its original time.',
                  })}
          </Text>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: draft.skipPrompt }}
            onPress={() =>
              setDraft({ ...draft, skipPrompt: !draft.skipPrompt })
            }
            className="flex-row gap-3 items-center py-2"
          >
            <View className="size-6 items-center justify-center rounded border border-text-muted">
              {draft.skipPrompt && (
                <Icon name="checkmark" size={18} color={accent} />
              )}
            </View>
            <Text className="flex-1 text-text-primary">
              {t('copyFromYesterday.remember', {
                defaultValue: 'Don’t ask again on this device',
              })}
            </Text>
          </Pressable>
          {draft.skipPrompt && (
            <Text className="text-text-muted">
              {t('copyFromYesterday.resetHint', {
                defaultValue:
                  'Tap “Change preference” after copying to ask again.',
              })}
            </Text>
          )}
          <Button
            variant="primary"
            onPress={() => {
              choice.change(draft.enabled, draft.skipPrompt);
              onClose();
              onCopy?.(draft.enabled);
            }}
          >
            {onCopy
              ? t('copyMeal.copy', { defaultValue: 'Copy' })
              : t('common.save', { defaultValue: 'Save' })}
          </Button>
          <Button variant="secondary" onPress={() => onClose()}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
        </ScrollView>
      </View>
    </Modal>
  );
}
