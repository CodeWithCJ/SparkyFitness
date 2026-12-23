import type { FastingLog } from '../types/fasting';
import type { FeatureOnState } from '../utils/featureOnState';

/**
 * What the fasting widgets draw (#2192), read by `fastingWidget.swift` and
 * `FastingWidgetStore.kt`. Times are epoch milliseconds, 0 meaning none, since
 * the widgets count the timer themselves.
 */
export interface FastingWidgetSnapshot {
  state: 'off' | 'none' | 'fasting' | 'eating';
  fastId: string;
  startMs: number;
  /** The goal while fasting, or the end of the eating window. */
  targetMs: number;
  /** False for a fast worked out from meals, which has no row to end. */
  canEnd: boolean;
  /** The length a fast started from a widget or tile gets. */
  startHours: number;
  /** Whether a running fast also shows as a live timer. */
  liveTimer: boolean;
}

export const DEFAULT_WIDGET_FAST_HOURS = 16;

const toMs = (iso: string | null | undefined): number => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : 0;
};

/**
 * Null when there is nothing to write: the feature choices or the current fast
 * are not known, so the widget keeps what it has.
 */
export function buildFastingWidgetSnapshot(input: {
  featureState: FeatureOnState;
  currentFast: FastingLog | null | undefined;
  targetFastingHours: number | undefined;
  liveTimer: boolean;
  now?: number;
}): FastingWidgetSnapshot | null {
  const { featureState, currentFast, now = Date.now() } = input;
  const hours = Math.round(input.targetFastingHours ?? 0);
  const base: FastingWidgetSnapshot = {
    state: 'none',
    fastId: '',
    startMs: 0,
    targetMs: 0,
    canEnd: false,
    startHours: hours >= 1 && hours <= 72 ? hours : DEFAULT_WIDGET_FAST_HOURS,
    liveTimer: input.liveTimer,
  };
  if (featureState === 'off') return { ...base, state: 'off' };
  if (featureState === 'unknown' || currentFast === undefined) return null;
  if (currentFast?.is_eating_window) {
    // The minutes left are rounded and age in the cache; the end time does not.
    const minutes = currentFast.eating_window_remaining_minutes ?? 0;
    const endsMs = toMs(currentFast.target_end_time);
    return {
      ...base,
      state: 'eating',
      targetMs: endsMs || (minutes > 0 ? now + minutes * 60_000 : 0),
    };
  }
  const startMs = toMs(currentFast?.start_time);
  if (!currentFast || currentFast.status !== 'ACTIVE' || !startMs) return base;
  return {
    ...base,
    state: 'fasting',
    fastId: currentFast.id,
    startMs,
    targetMs: toMs(currentFast.target_end_time),
    canEnd: !currentFast.is_auto_calculated,
  };
}
