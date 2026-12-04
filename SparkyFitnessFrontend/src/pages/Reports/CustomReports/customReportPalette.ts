import { CUSTOM_REPORT_COLOR_COUNT } from '@workspace/shared';

/** Mid-tone colours that read on both the light and the dark theme. */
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

export const seriesColor = (index: number): string =>
  CUSTOM_REPORT_PALETTE[
    Math.min(Math.max(index, 0), CUSTOM_REPORT_COLOR_COUNT - 1)
  ] ?? CUSTOM_REPORT_PALETTE[0];

/** A chart row's key for a series; prefixed so a series called `date` cannot clobber the date. */
export const seriesKey = (id: string): string => `s_${id}`;
/** The fitted trend line of a series, under a prefix apart from `seriesKey` so no id can collide. */
export const trendKey = (id: string): string => `t_${id}`;
