import type { ActivitySport, ActivityStreamMetric } from '@workspace/shared';

/** What the activity charts plot along the bottom. */
export type ActivityChartXAxis = 'time' | 'distance';

/**
 * The metric laid over each chart, remembered per sport so a run can show
 * heart rate over pace while a ride shows power over speed. A chart with no
 * entry has no overlay.
 */
export type ActivityChartOverlays = Partial<
  Record<
    ActivitySport,
    Partial<Record<ActivityStreamMetric, ActivityStreamMetric>>
  >
>;

/** The stored choices with one chart's overlay set, or cleared with null. */
export function withActivityChartOverlay(
  overlays: ActivityChartOverlays,
  sport: ActivitySport,
  primary: ActivityStreamMetric,
  overlay: ActivityStreamMetric | null
): ActivityChartOverlays {
  const { [primary]: _previous, ...rest } = overlays[sport] ?? {};
  const forSport =
    overlay != null && overlay !== primary
      ? { ...rest, [primary]: overlay }
      : rest;
  const { [sport]: _sport, ...others } = overlays;
  return Object.keys(forSport).length > 0
    ? { ...others, [sport]: forSport }
    : others;
}

/**
 * The overlay to draw on a chart: the remembered one, as long as this session
 * has that metric to show; otherwise none.
 */
export function activityChartOverlay(
  overlays: ActivityChartOverlays,
  sport: ActivitySport,
  primary: ActivityStreamMetric,
  available: readonly ActivityStreamMetric[]
): ActivityStreamMetric | null {
  const overlay = overlays[sport]?.[primary];
  return overlay != null && overlay !== primary && available.includes(overlay)
    ? overlay
    : null;
}
