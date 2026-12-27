import { z } from 'zod';
import { EXPENDITURE_RANGE_MAX_DAYS } from '../../constants/expenditureRange.ts';
import {
  CUSTOM_REPORT_BUCKETS,
  CUSTOM_REPORT_CHART_TYPES,
  CUSTOM_REPORT_COLOR_COUNT,
  CUSTOM_REPORT_MAX_MEDICATIONS,
  CUSTOM_REPORT_MAX_METRICS,
  CUSTOM_REPORT_MAX_POLY_ORDER,
  CUSTOM_REPORT_MAX_SMA_WINDOW,
  customReportCategoriesUsed,
  customReportFormulaVariables,
  customReportMetricsUsed,
  CUSTOM_REPORT_MAX_SERIES,
  CUSTOM_REPORT_METRIC_KEYS,
  CUSTOM_REPORT_MIN_POLY_ORDER,
  CUSTOM_REPORT_MIN_SMA_WINDOW,
  CUSTOM_REPORT_PLACEMENTS,
  CUSTOM_REPORT_SERIES_ID_PATTERN,
  CUSTOM_REPORT_SMOOTHING,
} from '../../utils/customReport.ts';
import {
  FORMULA_MAX_LENGTH,
  isFormulaFunction,
  parseFormula,
} from '../../utils/formula.ts';
import { daysBetween } from '../../utils/timezone.ts';

/**
 * Custom reports (#2275): a person's own saved chart definitions, and the daily values
 * behind them. Owner-only. The server stores a definition and checks that a formula
 * reads; it never evaluates one. The date range is not part of a report: the Reports
 * page's own range applies, like on every other tab.
 */

export const customReportMetricSchema = z.enum(CUSTOM_REPORT_METRIC_KEYS);

export const customReportSeriesSchema = z.object({
  /** What a formula calls this series. */
  id: z.string().regex(CUSTOM_REPORT_SERIES_ID_PATTERN),
  label: z.string().trim().min(1).max(60),
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('metric'), metric: customReportMetricSchema }),
    /** One of the person's own numeric measurement categories. */
    z.object({ kind: z.literal('category'), categoryId: z.uuid() }),
    z.object({
      kind: z.literal('formula'),
      expression: z.string().trim().min(1).max(FORMULA_MAX_LENGTH),
    }),
  ]),
  axis: z.enum(['left', 'right']),
  chart: z.enum(CUSTOM_REPORT_CHART_TYPES),
  /** Index into the app's chart palette. */
  color: z
    .number()
    .int()
    .min(0)
    .max(CUSTOM_REPORT_COLOR_COUNT - 1),
  smoothing: z.enum(CUSTOM_REPORT_SMOOTHING),
  smoothingWindow: z
    .number()
    .int()
    .min(CUSTOM_REPORT_MIN_SMA_WINDOW)
    .max(CUSTOM_REPORT_MAX_SMA_WINDOW)
    .optional(),
  polyOrder: z
    .number()
    .int()
    .min(CUSTOM_REPORT_MIN_POLY_ORDER)
    .max(CUSTOM_REPORT_MAX_POLY_ORDER)
    .optional(),
  showMarkers: z.boolean().optional(),
  /** Draw a fitted straight line through the series. Reports saved before it existed read as off. */
  trend: z.boolean().optional(),
});
export type CustomReportSeries = z.infer<typeof customReportSeriesSchema>;

export const customReportConfigSchema = z
  .object({
    version: z.literal(1),
    bucket: z.enum(CUSTOM_REPORT_BUCKETS),
    series: z
      .array(customReportSeriesSchema)
      .min(1)
      .max(CUSTOM_REPORT_MAX_SERIES),
    placements: z
      .array(z.enum(CUSTOM_REPORT_PLACEMENTS))
      .max(CUSTOM_REPORT_PLACEMENTS.length)
      .refine((arr) => new Set(arr).size === arr.length, {
        message: 'Duplicate tab placements are not allowed',
      })
      .optional(),
    /**
     * Medications whose start, dose changes and last dose are marked on the chart. On an
     * update an omitted key keeps the stored list; an empty one clears it.
     */
    medicationIds: z
      .array(z.uuid())
      .max(CUSTOM_REPORT_MAX_MEDICATIONS)
      .refine((arr) => new Set(arr).size === arr.length, {
        message: 'Duplicate medications are not allowed',
      })
      .optional(),
  })
  .superRefine((config, ctx) => {
    const seen = new Set<string>();
    config.series.forEach((series, index) => {
      if (seen.has(series.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Two series are both called "${series.id}"`,
          path: ['series', index, 'id'],
        });
      }
      seen.add(series.id);
      if (isFormulaFunction(series.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `"${series.id}" is the name of a formula function`,
          path: ['series', index, 'id'],
        });
      }
    });

    const variables = customReportFormulaVariables(config);
    config.series.forEach((series, index) => {
      if (series.source.kind !== 'formula') return;
      const parsed = parseFormula(series.source.expression, variables);
      if (!parsed.ok) {
        ctx.addIssue({
          code: 'custom',
          message: parsed.error,
          path: ['series', index, 'source', 'expression'],
        });
      } else if (parsed.variables.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'A formula must use at least one metric',
          path: ['series', index, 'source', 'expression'],
        });
      }
    });
    if (
      customReportMetricsUsed(config).length +
        customReportCategoriesUsed(config).length >
      CUSTOM_REPORT_MAX_METRICS
    ) {
      ctx.addIssue({
        code: 'custom',
        message: `A report can read at most ${CUSTOM_REPORT_MAX_METRICS} metrics`,
        path: ['series'],
      });
    }
  });
export type CustomReportConfig = z.infer<typeof customReportConfigSchema>;

export const customReportNameSchema = z.string().trim().min(1).max(80);

export const saveCustomReportBodySchema = z.object({
  name: customReportNameSchema,
  config: customReportConfigSchema,
});
export type SaveCustomReportBody = z.infer<typeof saveCustomReportBodySchema>;

export const customReportResponseSchema = z.object({
  id: z.uuid(),
  name: customReportNameSchema,
  config: customReportConfigSchema,
  created_at: z.string(),
  updated_at: z.string(),
});
export type CustomReportResponse = z.infer<typeof customReportResponseSchema>;

export const customReportListResponseSchema = z.object({
  reports: z.array(customReportResponseSchema),
});
export type CustomReportListResponse = z.infer<
  typeof customReportListResponseSchema
>;

const commaSeparated = z.string().transform((text) => [
  ...new Set(
    text
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
  ),
]);

/** `GET /api/v2/custom-reports/data?metrics=a,b&categories=id,id&startDate=&endDate=` */
export const customReportDataQuerySchema = z
  .object({
    metrics: commaSeparated
      .prefault('')
      .pipe(z.array(customReportMetricSchema).max(CUSTOM_REPORT_MAX_METRICS)),
    /** The person's own measurement categories, by id. */
    categories: commaSeparated
      .pipe(z.array(z.uuid()).max(CUSTOM_REPORT_MAX_SERIES))
      .optional(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
  })
  .refine((q) => q.metrics.length + (q.categories?.length ?? 0) > 0, {
    message: 'Ask for at least one metric or category',
    path: ['metrics'],
  })
  .refine((q) => q.startDate <= q.endDate, {
    message: 'startDate must not be after endDate',
    path: ['startDate'],
  })
  .refine(
    (q) =>
      daysBetween(q.startDate, q.endDate) + 1 <= EXPENDITURE_RANGE_MAX_DAYS,
    {
      message: `Date range must not exceed ${EXPENDITURE_RANGE_MAX_DAYS} days`,
      path: ['endDate'],
    }
  );
export type CustomReportDataQuery = z.infer<typeof customReportDataQuerySchema>;

/** Each requested metric's stored value by day (mood 10-100, energy in kcal, weights in kg); a day with none is absent. */
export const customReportDataResponseSchema = z.object({
  metrics: z.partialRecord(
    customReportMetricSchema,
    z.record(z.iso.date(), z.number())
  ),
  /** Each requested category's unit and values by day, as recorded. */
  categories: z
    .record(
      z.uuid(),
      z.object({
        unit: z.string(),
        days: z.record(z.iso.date(), z.number()),
      })
    )
    .optional(),
});
export type CustomReportDataResponse = z.infer<
  typeof customReportDataResponseSchema
>;
