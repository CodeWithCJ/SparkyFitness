import { useState } from 'react';
import { View, Pressable, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { NUTRITION_MINIMUM_PERCENTAGES } from '@workspace/shared';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import { saveFoodStatus } from '../../services/api/nutritionCompletenessApi';
import { nutritionCompletenessRoot } from '../../hooks/queryKeys';
import type { useNutritionWindow } from '../../hooks/useNutritionWindow';
import SegmentedControl from '../SegmentedControl';

export default function NutritionAverageSettings({
  rows,
  canEdit,
}: Pick<ReturnType<typeof useNutritionWindow>, 'rows' | 'canEdit'>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const minimum = useAppPreferencesStore((s) => s.nutritionMinimumPercent);
  const setMinimum = useAppPreferencesStore(
    (s) => s.setNutritionMinimumPercent
  );
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: saveFoodStatus,
    retry: false,
    networkMode: 'always',
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: nutritionCompletenessRoot });
      setSelected(null);
    },
  });
  const labels = {
    included: t('nutritionReport.included', { defaultValue: 'Included' }),
    partial: t('nutritionReport.partial', { defaultValue: 'Incomplete' }),
    unlogged: t('nutritionReport.unlogged', { defaultValue: 'No food logged' }),
    unfinished: t('nutritionReport.unfinished', {
      defaultValue: 'Day in progress',
    }),
    belowGoal: t('nutritionReport.belowGoal', { defaultValue: 'Below filter' }),
  };
  const complete = t('nutritionReport.complete', { defaultValue: 'Complete' });
  return (
    <View className="rounded-xl bg-surface p-4 my-2 gap-3">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        <Text className="text-accent-primary font-semibold">
          {t('nutritionReport.reviewDays', {
            defaultValue: 'Review days and tracking filter',
          })}{' '}
          {open ? '−' : '+'}
        </Text>
      </Pressable>
      {!canEdit && (
        <Text className="text-text-secondary">
          {t('nutritionReport.unavailable', {
            defaultValue:
              'Daily status unavailable. Using recorded calories only.',
          })}
        </Text>
      )}
      {open && (
        <>
          <Text className="text-text-secondary">
            {t('nutritionReport.threshold', {
              defaultValue:
                'Exclude days logged below this share of their calorie goal. This only estimates tracking completeness.',
            })}
          </Text>
          <SegmentedControl
            activeKey={String(minimum)}
            onSelect={(key) => setMinimum(Number(key))}
            segments={NUTRITION_MINIMUM_PERCENTAGES.map((value) => ({
              key: String(value),
              label: value
                ? `${value}%`
                : t('common.off', { defaultValue: 'Off' }),
            }))}
          />
          {save.isError && (
            <Text className="text-text-primary">
              {t('nutritionReport.saveFailed', {
                defaultValue: 'Could not save daily status.',
              })}
            </Text>
          )}
          {[...rows].reverse().map(({ date, reason, status }) => {
            const editable =
              canEdit &&
              reason !== 'unfinished' &&
              (reason !== 'unlogged' || status != null);
            return (
              <View key={date}>
                <Pressable
                  accessibilityRole="button"
                  disabled={!editable || save.isPending}
                  onPress={() => setSelected(selected === date ? null : date)}
                  className="py-2 flex-row justify-between flex-wrap gap-1"
                >
                  <Text className="text-text-primary">{date}</Text>
                  <Text
                    className={
                      editable ? 'text-accent-primary' : 'text-text-secondary'
                    }
                  >
                    {status === 'complete' && reason === 'included'
                      ? complete
                      : labels[reason]}
                    {editable ? ' ›' : ''}
                  </Text>
                </Pressable>
                {editable && selected === date && (
                  <SegmentedControl
                    activeKey={status ?? 'auto'}
                    segments={[
                      {
                        key: 'auto',
                        label: t('nutritionReport.auto', {
                          defaultValue: 'Automatic',
                        }),
                      },
                      { key: 'complete', label: complete },
                      { key: 'partial', label: labels.partial },
                    ]}
                    onSelect={(key) => {
                      if (!save.isPending)
                        save.mutate({
                          entryDate: date,
                          status:
                            key === 'complete' || key === 'partial'
                              ? key
                              : null,
                        });
                    }}
                  />
                )}
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}
