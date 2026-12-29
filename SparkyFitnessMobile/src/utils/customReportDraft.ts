import {
  CUSTOM_REPORT_COLOR_COUNT,
  CUSTOM_REPORT_MAX_SERIES,
  CUSTOM_REPORT_SERIES_ID_PATTERN,
  customReportCategorySeriesId,
  customReportFormulaName,
  customReportMetricMeta,
  customReportFormulaVariables,
  isFormulaFunction,
  parseFormula,
  saveCustomReportBodySchema,
  type CustomReportBucket,
  type CustomReportConfig,
  type CustomReportDataSource,
  type CustomReportSeries,
  type SaveCustomReportBody,
} from '@workspace/shared';

/** A series id is at most this long (`CUSTOM_REPORT_SERIES_ID_PATTERN`). */
const SERIES_ID_MAX = 24;

/** The most series a report can have; the editor stops offering "Add" there. */
export const MAX_REPORT_SERIES = CUSTOM_REPORT_MAX_SERIES;

function isUsableId(id: string, taken: ReadonlySet<string>): boolean {
  return (
    CUSTOM_REPORT_SERIES_ID_PATTERN.test(id) &&
    !isFormulaFunction(id) &&
    !taken.has(id)
  );
}

/**
 * A series id nobody else in the report has: the base name, else the base with a
 * number, kept inside the id length. A formula calls a metric series by this id.
 */
export function uniqueSeriesId(
  base: string,
  taken: ReadonlySet<string>
): string {
  const cleaned =
    base
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/^[^a-z]+/, '')
      .slice(0, SERIES_ID_MAX) || 'series';
  if (isUsableId(cleaned, taken)) return cleaned;
  for (let n = 2; n < 100; n += 1) {
    const suffix = `_${n}`;
    const candidate = `${cleaned.slice(0, SERIES_ID_MAX - suffix.length)}${suffix}`;
    if (isUsableId(candidate, taken)) return candidate;
  }
  return cleaned;
}

/** The lowest palette index no series uses yet, wrapping when all are in use. */
export function nextSeriesColor(series: readonly CustomReportSeries[]): number {
  const used = new Set(series.map((s) => s.color));
  for (let i = 0; i < CUSTOM_REPORT_COLOR_COUNT; i += 1) {
    if (!used.has(i)) return i;
  }
  return series.length % CUSTOM_REPORT_COLOR_COUNT;
}

function takenIds(series: readonly CustomReportSeries[]): Set<string> {
  return new Set(series.map((s) => s.id));
}

/** The unit two series must share to go on one scale; `categoryUnits` is by category id. */
function sourceUnit(
  source: CustomReportSeries['source'],
  categoryUnits: Readonly<Record<string, string>>
): string | undefined {
  if (source.kind === 'metric')
    return customReportMetricMeta(source.metric).unit;
  return source.kind === 'category'
    ? categoryUnits[source.categoryId]
    : undefined;
}

/**
 * A new series for a metric or one of the person's own categories. It goes on the right axis when its unit differs from the
 * first series' (so a weight and a calorie line do not share a scale), else on the left.
 */
export function newDataSeries(
  source: CustomReportDataSource,
  label: string,
  existing: readonly CustomReportSeries[],
  categoryUnits: Readonly<Record<string, string>> = {}
): CustomReportSeries {
  const first = existing[0];
  const firstUnit = first && sourceUnit(first.source, categoryUnits);
  const axis =
    firstUnit !== undefined && firstUnit !== sourceUnit(source, categoryUnits)
      ? 'right'
      : 'left';
  return {
    id: uniqueSeriesId(
      source.kind === 'metric'
        ? customReportFormulaName(source.metric)
        : customReportCategorySeriesId(label),
      takenIds(existing)
    ),
    label,
    source,
    axis,
    chart: 'line',
    color: nextSeriesColor(existing),
    smoothing: 'none',
  };
}

export function newFormulaSeries(
  label: string,
  existing: readonly CustomReportSeries[]
): CustomReportSeries {
  return {
    id: uniqueSeriesId('formula', takenIds(existing)),
    label,
    source: { kind: 'formula', expression: '' },
    axis: 'left',
    chart: 'line',
    color: nextSeriesColor(existing),
    smoothing: 'none',
  };
}

/** Swaps what a series plots, keeping its id (formulas may name it) and settings. */
export function withSeriesSource(
  series: CustomReportSeries,
  source: CustomReportDataSource,
  label: string
): CustomReportSeries {
  return { ...series, label, source };
}

export type DraftCheck =
  | { ok: true; body: SaveCustomReportBody }
  /** `message` is the schema's own wording; null when it gave none. */
  | { ok: false; message: string | null };

/**
 * Checks a draft with the same schema the server uses and returns the body to save.
 * `base` is the report being edited, so what the editor does not show (tab placements,
 * smoothing and the like on series) is sent back as it was.
 */
export function checkReportDraft(
  name: string,
  bucket: CustomReportBucket,
  series: readonly CustomReportSeries[],
  base?: CustomReportConfig,
  medicationIds?: readonly string[]
): DraftCheck {
  const parsed = saveCustomReportBodySchema.safeParse({
    name,
    config: {
      ...base,
      version: 1,
      bucket,
      series,
      ...(medicationIds ? { medicationIds } : {}),
    },
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  return { ok: false, message: parsed.error.issues[0]?.message ?? null };
}

export type FormulaProblem =
  /** The parser's own wording for what is wrong. */
  { kind: 'syntax'; message: string } | { kind: 'noMetric' };

/** What is wrong with a formula, or null when it reads (or is still empty). */
export function formulaProblem(
  expression: string,
  series: readonly CustomReportSeries[]
): FormulaProblem | null {
  if (expression.trim() === '') return null;
  const variables = customReportFormulaVariables({
    version: 1,
    bucket: 'day',
    series: [...series],
  });
  const parsed = parseFormula(expression, variables);
  if (!parsed.ok) return { kind: 'syntax', message: parsed.error };
  return parsed.variables.length === 0 ? { kind: 'noMetric' } : null;
}
