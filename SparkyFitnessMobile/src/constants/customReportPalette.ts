import { CUSTOM_REPORT_COLOR_COUNT } from '@workspace/shared';

/**
 * The colours a saved report's `color` index picks from. Mid-tones that read on both the
 * light and the dark theme, in the same order as the web so a report looks alike on both.
 */
export const CUSTOM_REPORT_PALETTE = [
  '#2563eb',
  '#f97316',
  '#10b981',
  '#a855f7',
  '#ef4444',
  '#06b6d4',
  '#eab308',
  '#64748b',
] as const;

export const customReportSeriesColor = (index: number): string =>
  CUSTOM_REPORT_PALETTE[
    Math.min(Math.max(index, 0), CUSTOM_REPORT_COLOR_COUNT - 1)
  ] ?? CUSTOM_REPORT_PALETTE[0];
