import { ActivityIndicator } from 'react-native';
import { NotSearchable } from './SettingsTarget';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_WEIGHT_TREND_EMA_ALPHA,
  DEFAULT_WEIGHT_TREND_METHOD,
  clampEmaAlpha,
  isWeightTrendMethod,
  type UserPreferencesMutator,
  type WeightTrendMethod,
} from '@workspace/shared';
import Toast from 'react-native-toast-message';
import BottomSheetPicker from './BottomSheetPicker';
import SettingsRow from './SettingsRow';
import { usePreferences } from '../hooks/usePreferences';
import { useServerConnection } from '../hooks/useServerConnection';
import { preferencesQueryKey } from '../hooks/queryKeys';
import { updatePreferences } from '../services/api/preferencesApi';
import { formatLocalizedNumber } from '../localization/i18n';

/** The strengths offered; one saved elsewhere (the web's slider) is added to the list. */
const STRENGTHS = [0.1, 0.15, 0.25, 0.35, 0.5] as const;

type SmoothingSave = Pick<
  UserPreferencesMutator,
  'weight_trend_smoothing' | 'weight_trend_ema_alpha'
>;

/**
 * How the weight trend on charts is smoothed: the 7-day average it has always been, or an
 * exponential average that reacts sooner. Saved on the account, so the website follows. It
 * changes how charts look only; calorie targets keep their own calculation.
 */
export default function WeightTrendSmoothingSetting() {
  const { t } = useTranslation();
  const { isConnected } = useServerConnection();
  const { preferences, isLoading, isError, refetch } = usePreferences({
    enabled: isConnected,
  });
  const client = useQueryClient();
  const mutation = useMutation({
    scope: { id: 'weight-trend-smoothing-preference' },
    mutationFn: (changes: Partial<SmoothingSave>) => updatePreferences(changes),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: preferencesQueryKey });
    },
    onError: () =>
      Toast.show({
        type: 'error',
        text1: t('settings.weightTrendSmoothing.saveFailed', {
          defaultValue: 'Could not save weight trend smoothing.',
        }),
      }),
  });
  if (!isConnected) return null;

  const title = t('settings.weightTrendSmoothing.title', {
    defaultValue: 'Weight trend smoothing',
  });
  if (isError)
    return (
      <NotSearchable reason="the caller wraps the setting">
        <SettingsRow
          title={title}
          subtitle={t('settings.weightTrendSmoothing.loadFailed', {
            defaultValue: 'Could not load preference. Tap to retry.',
          })}
          onPress={() => {
            void refetch();
          }}
        />
      </NotSearchable>
    );

  const method: WeightTrendMethod = isWeightTrendMethod(
    preferences?.weight_trend_smoothing
  )
    ? preferences.weight_trend_smoothing
    : DEFAULT_WEIGHT_TREND_METHOD;
  const alpha = clampEmaAlpha(
    preferences?.weight_trend_ema_alpha ?? DEFAULT_WEIGHT_TREND_EMA_ALPHA
  );
  const busy = isLoading || mutation.isPending;
  const percentLabel = (value: number) =>
    t('settings.weightTrendSmoothing.strengthValue', {
      defaultValue: '{{percent}}% of each new day',
      percent: formatLocalizedNumber(Math.round(value * 100)),
    });
  const strengths = [...new Set<number>([...STRENGTHS, alpha])].sort(
    (a, b) => a - b
  );

  return (
    <>
      <NotSearchable reason="the caller wraps the setting">
        <SettingsRow
          title={title}
          subtitle={t('settings.weightTrendSmoothing.subtitle', {
            defaultValue:
              'How the weight trend line and goal date on charts are smoothed. Calorie targets are not affected.',
          })}
          subtitleNumberOfLines={0}
          rightAccessory={
            busy ? (
              <ActivityIndicator />
            ) : (
              <BottomSheetPicker
                value={method}
                options={[
                  {
                    value: 'sma' as const,
                    label: t('settings.weightTrendSmoothing.sma', {
                      defaultValue: '7-day average',
                    }),
                  },
                  {
                    value: 'ema' as const,
                    label: t('settings.weightTrendSmoothing.ema', {
                      defaultValue: 'Exponential',
                    }),
                  },
                ]}
                title={title}
                onSelect={(value) =>
                  mutation.mutate({ weight_trend_smoothing: value })
                }
                containerStyle={{ flex: 1, maxWidth: 180 }}
              />
            )
          }
        />
      </NotSearchable>
      {method === 'ema' && (
        <NotSearchable reason="the caller wraps the setting">
          <SettingsRow
            title={t('settings.weightTrendSmoothing.strengthTitle', {
              defaultValue: 'Smoothing strength',
            })}
            subtitle={t('settings.weightTrendSmoothing.strengthSubtitle', {
              defaultValue:
                'A higher share reacts sooner to a new weigh-in; a lower one hides more day-to-day noise.',
            })}
            subtitleNumberOfLines={0}
            rightAccessory={
              busy ? (
                <ActivityIndicator />
              ) : (
                <BottomSheetPicker
                  value={alpha}
                  options={strengths.map((value) => ({
                    value,
                    label: percentLabel(value),
                  }))}
                  title={t('settings.weightTrendSmoothing.strengthTitle', {
                    defaultValue: 'Smoothing strength',
                  })}
                  onSelect={(value) =>
                    mutation.mutate({
                      weight_trend_smoothing: 'ema',
                      weight_trend_ema_alpha: value,
                    })
                  }
                  containerStyle={{ flex: 1, maxWidth: 200 }}
                />
              )
            }
          />
        </NotSearchable>
      )}
    </>
  );
}
