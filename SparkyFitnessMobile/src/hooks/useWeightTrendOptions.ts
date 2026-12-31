import { useMemo } from 'react';
import {
  clampEmaAlpha,
  DEFAULT_WEIGHT_TREND_METHOD,
  isWeightTrendMethod,
  type WeightTrendOptions,
} from '@workspace/shared';
import { usePreferences } from './usePreferences';

/**
 * How the account smooths its weight trend (Settings → App Settings, or the web's
 * Preferences). A server older than the setting, or one not loaded yet, gives the
 * long-standing 7-day average, so no chart moves until the person chooses otherwise.
 */
export function useWeightTrendOptions(enabled = true): WeightTrendOptions {
  const { preferences } = usePreferences({ enabled });
  const method = preferences?.weight_trend_smoothing;
  const alpha = preferences?.weight_trend_ema_alpha;
  return useMemo(
    () => ({
      method: isWeightTrendMethod(method)
        ? method
        : DEFAULT_WEIGHT_TREND_METHOD,
      alpha: clampEmaAlpha(alpha),
    }),
    [method, alpha]
  );
}
