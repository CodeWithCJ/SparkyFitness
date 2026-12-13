import { isShownByFeature, type FeatureKey } from '@workspace/shared';
import {
  HEALTH_TREND_FEATURES,
  HEALTH_TREND_KEYS,
  type HealthTrendKey,
} from '../constants/healthTrends';
import { resolveKeyOrder } from './reorderUtils';

/**
 * The user's saved graph order, reconciled against the current registry (see
 * `resolveKeyOrder`), so registering a new graph never needs a store migration.
 */
export function resolveHealthTrendOrder(
  savedOrder: readonly string[]
): HealthTrendKey[] {
  return resolveKeyOrder(savedOrder, HEALTH_TREND_KEYS);
}

/** The ordered graphs the pager should render, with the user's hidden ones removed. */
export function selectVisibleHealthTrends(
  order: readonly HealthTrendKey[],
  hiddenKeys: readonly string[]
): HealthTrendKey[] {
  return order.filter((key) => !hiddenKeys.includes(key));
}

/**
 * The graphs left once those of features turned off in Settings → Features are removed.
 * The Dashboard and the settings list both use it, so neither shows a graph the other
 * leaves out; a hidden graph keeps its saved place and switch.
 */
export function selectTrendsShownByFeature(
  keys: readonly HealthTrendKey[],
  isFeatureOn: (feature: FeatureKey) => boolean
): HealthTrendKey[] {
  return keys.filter((key) =>
    isShownByFeature(HEALTH_TREND_FEATURES[key], isFeatureOn)
  );
}
