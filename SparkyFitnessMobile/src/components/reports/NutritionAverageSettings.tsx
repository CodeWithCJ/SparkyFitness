import { useState } from 'react';
import { View, Pressable, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { NUTRITION_MINIMUM_PERCENTAGES } from '@workspace/shared';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import {
  fetchNutritionCompleteness,
  saveFoodStatus,
} from '../../services/api/nutritionCompletenessApi';
import { getActiveServerConfig } from '../../services/storage';
import { accountGeneration } from '../../offline/accountGeneration';
import { ApiError } from '../../services/api/errors';
import { formatLocalizedNumber } from '../../localization';
import { getAppLocale } from '../../localization/i18n';
import { formatDate } from '../../utils/dateUtils';
import { nutritionCompletenessRoot } from '../../hooks/queryKeys';
import type { useNutritionWindow } from '../../hooks/useNutritionWindow';
import SegmentedControl from '../SegmentedControl';

export default function NutritionAverageSettings({
  rows,
  canEdit,
  serverConfigId,
}: Pick<
  ReturnType<typeof useNutritionWindow>,
  'rows' | 'canEdit' | 'serverConfigId'
>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [displayAccount] = useState(accountGeneration);
  const minimum = useAppPreferencesStore((s) => s.nutritionMinimumPercent);
  const setMinimum = useAppPreferencesStore(
    (s) => s.setNutritionMinimumPercent
  );
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async (input: Parameters<typeof saveFoodStatus>[0]) => {
      const config = await getActiveServerConfig().catch(() => null);
      if (
        !config ||
        config.id !== serverConfigId ||
        displayAccount !== accountGeneration()
      )
        return 'refused';
      try {
        await saveFoodStatus(input, config);
        return 'confirmed';
      } catch (error) {
        if (
          error instanceof ApiError &&
          [400, 401, 403, 404, 422].includes(error.statusCode)
        )
          return 'refused';
        if (displayAccount !== accountGeneration()) return 'unconfirmed';
        const latest = await fetchNutritionCompleteness(
          input.entryDate,
          input.entryDate,
          config
        ).catch(() => null);
        const status = latest?.days
          .find((day) => day.date === input.entryDate)
          ?.categories.find((item) => item.category === 'food');
        return status?.explicitStatus === input.status
          ? 'confirmed'
          : 'unconfirmed';
      }
    },
    retry: false,
    networkMode: 'always',
    onSuccess: async (result) => {
      if (displayAccount !== accountGeneration()) return;
      await client.invalidateQueries({ queryKey: nutritionCompletenessRoot });
      if (result === 'confirmed') setSelected(null);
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
                ? formatLocalizedNumber(value / 100, { style: 'percent' })
                : t('common.off', { defaultValue: 'Off' }),
            }))}
          />
          {save.data && save.data !== 'confirmed' && (
            <Text className="text-text-primary">
              {save.data === 'unconfirmed'
                ? t('nutritionReport.saveUnconfirmed', {
                    defaultValue:
                      'Could not confirm the change. The latest daily status may not be available yet.',
                  })
                : t('nutritionReport.saveFailed', {
                    defaultValue: 'Could not save daily status.',
                  })}
            </Text>
          )}
          {[...rows].reverse().map(({ date, reason, status }) => {
            const editable =
              canEdit &&
              serverConfigId != null &&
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
                  <Text className="text-text-primary">
                    {formatDate(date, getAppLocale())}
                  </Text>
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
