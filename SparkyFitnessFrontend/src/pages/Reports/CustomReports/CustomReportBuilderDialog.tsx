import React from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronsUpDown, Plus, Trash2 } from 'lucide-react';
import {
  CUSTOM_REPORT_COLOR_COUNT,
  CUSTOM_REPORT_DEFAULT_POLY_ORDER,
  CUSTOM_REPORT_MAX_POLY_ORDER,
  CUSTOM_REPORT_MAX_SERIES,
  CUSTOM_REPORT_MAX_SMA_WINDOW,
  CUSTOM_REPORT_MIN_POLY_ORDER,
  CUSTOM_REPORT_MIN_SMA_WINDOW,
  CUSTOM_REPORT_PLACEMENTS,
  CUSTOM_REPORT_SERIES_ID_PATTERN,
  CUSTOM_REPORT_SMOOTHING_WINDOW,
  customReportCategorySeriesId,
  customReportConfigSchema,
  customReportFormulaVariables,
  customReportSourceKey,
  customReportSourceOf,
  filterByFeature,
  FORMULA_FUNCTIONS,
  isCustomReportCategory,
  isFormulaFunction,
  parseFormula,
  withoutHiddenCategories,
  type CustomReportConfig,
  type CustomReportDataSource,
  type CustomReportMetricKey,
  type CustomReportPlacement,
  type CustomReportResponse,
  type CustomReportSeries,
  type CustomReportSourceKey,
  type FeatureKey,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  customReportSaveErrorKind,
  useSaveCustomReport,
} from '@/hooks/Reports/useCustomReports';
import { useCustomCategories } from '@/hooks/CheckIn/useCheckIn';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { healthMetricLabel } from '@/utils/healthMetricLabels';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { seriesColor } from './customReportPalette';
import {
  customMetricLabel,
  metricOptionGroups,
  seriesIdFromMetric,
  type MetricOptionGroup,
} from './customReportLabels';
import { CUSTOM_REPORT_TEMPLATES } from './customReportTemplates';
import { CustomReportMedicationPicker } from './CustomReportMedicationMarks';
import { FormulaInput } from './FormulaInput';
import { formulaErrorText } from './formulaErrorText';

interface CustomReportBuilderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The report being edited; none for a new one. */
  report: CustomReportResponse | null;
  onSaved: (report: CustomReportResponse) => void;
}

const BLANK_METRIC: CustomReportMetricKey = 'weight';

function uniqueId(base: string, taken: readonly string[]): string {
  const stem = base || 'series';
  if (!taken.includes(stem)) return stem;
  for (let n = 2; n < 100; n++) {
    const candidate = `${stem.slice(0, 21)}_${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
  return `${stem.slice(0, 18)}_${Date.now() % 1000}`;
}

/** A new report starts with one series so the form is never empty. */
function blankConfig(label: string): CustomReportConfig {
  return {
    version: 1,
    bucket: 'week',
    series: [
      {
        id: seriesIdFromMetric(BLANK_METRIC),
        label,
        source: { kind: 'metric', metric: BLANK_METRIC },
        axis: 'left',
        chart: 'line',
        color: 0,
        smoothing: 'none',
      },
    ],
  };
}

function SmaWindowInput({
  id,
  value,
  onCommit,
}: {
  id: string;
  value: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);

  const clamp = (n: number) =>
    Math.min(
      CUSTOM_REPORT_MAX_SMA_WINDOW,
      Math.max(CUSTOM_REPORT_MIN_SMA_WINDOW, n)
    );

  return (
    <Input
      id={id}
      type="number"
      className="w-24"
      min={CUSTOM_REPORT_MIN_SMA_WINDOW}
      max={CUSTOM_REPORT_MAX_SMA_WINDOW}
      value={draft ?? String(value)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const trimmed = raw.trim();
        if (trimmed === '') return;
        const parsed = Number(trimmed);
        if (
          Number.isInteger(parsed) &&
          parsed >= CUSTOM_REPORT_MIN_SMA_WINDOW &&
          parsed <= CUSTOM_REPORT_MAX_SMA_WINDOW
        ) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        if (draft === null) return;
        const trimmed = draft.trim();
        const parsed = trimmed === '' ? Number.NaN : Number(trimmed);
        const next = Number.isInteger(parsed) ? clamp(parsed) : value;
        setDraft(null);
        if (next !== value) onCommit(next);
      }}
    />
  );
}

function MetricPicker<Key extends CustomReportSourceKey>({
  id,
  value,
  groups,
  selectedLabelOverride,
  placeholder,
  searchPlaceholder,
  emptyText,
  showFormulaId = false,
  triggerClassName,
  ariaLabel,
  onSelect,
}: {
  id?: string;
  value: Key | '';
  groups: readonly MetricOptionGroup<Key>[];
  selectedLabelOverride?: string;
  placeholder: string;
  searchPlaceholder: string;
  emptyText: string;
  showFormulaId?: boolean;
  triggerClassName?: string;
  ariaLabel?: string;
  onSelect: (metric: Key) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');

  const selectedLabel = React.useMemo(() => {
    if (!value) return null;
    for (const group of groups) {
      const match = group.metrics.find((m) => m.key === value);
      if (match) return match.label;
    }
    return null;
  }, [groups, value]);

  const filteredGroups = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((group) => ({
        ...group,
        metrics: group.metrics.filter(
          (m) =>
            m.label.toLowerCase().includes(q) ||
            group.label.toLowerCase().includes(q) ||
            Boolean(m.formulaName?.includes(q))
        ),
      }))
      .filter((group) => group.metrics.length > 0);
  }, [groups, query]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          className={triggerClassName ?? 'w-full justify-between font-normal'}
        >
          <span className="truncate">
            {selectedLabel ?? selectedLabelOverride ?? placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0"
      >
        <div className="border-b p-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="h-8 text-sm"
            autoFocus
          />
        </div>
        <div className="max-h-64 overflow-y-auto p-1">
          {filteredGroups.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              {emptyText}
            </p>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.group} className="mb-1 last:mb-0">
                <div className="sticky top-0 z-10 border-y bg-muted/80 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground backdrop-blur-sm first:border-t-0">
                  {group.label}
                </div>
                <div className="py-1">
                  {group.metrics.map((metric) => {
                    const isSelected = value === metric.key;
                    return (
                      <button
                        key={metric.key}
                        type="button"
                        className="flex w-full items-center justify-between rounded-sm py-1.5 pl-5 pr-3 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                        onClick={() => {
                          onSelect(metric.key);
                          setOpen(false);
                          setQuery('');
                        }}
                      >
                        <span className="truncate">
                          {showFormulaId && metric.formulaName
                            ? `${metric.label} (${metric.formulaName})`
                            : metric.label}
                        </span>
                        {isSelected && (
                          <Check className="ml-2 h-4 w-4 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function CustomReportBuilderDialog({
  open,
  onOpenChange,
  report,
  onSaved,
}: CustomReportBuilderDialogProps) {
  const { t } = useTranslation();
  const { isShown, hiddenCustomCategories } = useWebFeatures();
  const { activeUserId } = useActiveUser();
  const { data: categories } = useCustomCategories(open ? activeUserId : null);
  const save = useSaveCustomReport();

  const [name, setName] = React.useState('');
  const [config, setConfig] = React.useState<CustomReportConfig>(() =>
    blankConfig('')
  );
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [categoryFilterByIndex, setCategoryFilterByIndex] = React.useState<
    Record<number, string>
  >({});

  // Start fresh each time the dialog opens, for the report being edited or a new one.
  const [openedFor, setOpenedFor] = React.useState<string | null>(null);
  // Counts the times the dialog was opened or closed, so a save that finishes after the
  // person moved on to another draft can tell and leave that draft alone.
  const [session, setSession] = React.useState(0);
  const sessionRef = React.useRef(session);
  React.useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const openKey = open ? (report?.id ?? 'new') : null;
  if (openKey !== openedFor) {
    setOpenedFor(openKey);
    setSession((value) => value + 1);
    if (openKey !== null) {
      setName(report?.name ?? '');
      setConfig(
        report
          ? (JSON.parse(JSON.stringify(report.config)) as CustomReportConfig)
          : blankConfig(customMetricLabel(BLANK_METRIC, t))
      );
      setNameError(null);
      setFormError(null);
      setCategoryFilterByIndex({});
    }
  }

  const usedMetrics = config.series.flatMap((s) =>
    s.source.kind === 'metric' ? [s.source.metric] : []
  );
  const usedMetricsKey = usedMetrics.join(',');
  const groups = React.useMemo(
    () =>
      metricOptionGroups(
        t,
        isShown,
        usedMetricsKey
          ? (usedMetricsKey.split(',') as CustomReportMetricKey[])
          : []
      ),
    [t, isShown, usedMetricsKey]
  );
  // The person's own measurements; one of a feature turned off stays if a series uses it.
  const usedCategoryIds = config.series.flatMap((s) =>
    s.source.kind === 'category' ? [s.source.categoryId] : []
  );
  const ownCategories = (categories ?? []).filter(isCustomReportCategory);
  const visibleCategoryIds = new Set(
    withoutHiddenCategories(ownCategories, hiddenCustomCategories).map(
      (category) => category.id
    )
  );
  const categoryOptions = ownCategories
    .filter(
      (category) =>
        visibleCategoryIds.has(category.id) ||
        usedCategoryIds.includes(category.id)
    )
    .map((category) => ({
      key: customReportSourceKey({ kind: 'category', categoryId: category.id }),
      label: healthMetricLabel(category.name, category.display_name, t),
    }));
  const sourceGroups: MetricOptionGroup<CustomReportSourceKey>[] = [
    ...groups,
    ...(categoryOptions.length > 0
      ? [
          {
            group: 'custom' as const,
            label: t('reports.custom.ownMeasurements', 'Your measurements'),
            metrics: categoryOptions,
          },
        ]
      : []),
  ];
  /** Null for a category that was deleted. */
  const sourceLabel = (source: CustomReportDataSource): string | null =>
    source.kind === 'metric'
      ? customMetricLabel(source.metric, t)
      : (categoryOptions.find((o) => o.key === customReportSourceKey(source))
          ?.label ?? null);
  const sourceSeriesId = (source: CustomReportDataSource): string =>
    source.kind === 'metric'
      ? seriesIdFromMetric(source.metric)
      : customReportCategorySeriesId(sourceLabel(source) ?? '');
  const formulaVariables = customReportFormulaVariables(config);
  // The report's own series first, then every metric the names do not already cover.
  const ownFields = config.series
    .filter((s) => s.source.kind !== 'formula')
    .map((s) => ({
      name: s.id,
      label: s.label,
      group: t('reports.custom.inThisReport', 'In this report'),
    }));
  const formulaFields = [
    ...ownFields,
    ...groups.flatMap((group) =>
      group.metrics
        .map((metric) => ({
          name: seriesIdFromMetric(metric.key),
          label: metric.label,
          group: group.label,
        }))
        .filter((field) => !ownFields.some((own) => own.name === field.name))
    ),
  ];

  const appendToFormula = (index: number, name: string) => {
    const series = config.series[index];
    if (!series || series.source.kind !== 'formula') return;
    const current = series.source.expression.trimEnd();
    updateSeries(index, {
      source: {
        kind: 'formula',
        expression: current ? `${current} ${name}` : name,
      },
    });
  };

  const updateSeries = (index: number, patch: Partial<CustomReportSeries>) =>
    setConfig((current) => ({
      ...current,
      series: current.series.map((s, i) =>
        i === index ? ({ ...s, ...patch } as CustomReportSeries) : s
      ),
    }));

  const addSeries = () =>
    setConfig((current) => {
      if (current.series.length >= CUSTOM_REPORT_MAX_SERIES) return current;
      const taken = current.series.map((s) => s.id);
      const used = new Set(current.series.map((s) => s.color));
      const color = [...Array(CUSTOM_REPORT_COLOR_COUNT).keys()].find(
        (c) => !used.has(c)
      );
      const metric: CustomReportMetricKey = 'calories';
      return {
        ...current,
        series: [
          ...current.series,
          {
            id: uniqueId(seriesIdFromMetric(metric), taken),
            label: customMetricLabel(metric, t),
            source: { kind: 'metric', metric },
            axis: 'left',
            chart: 'line',
            color: color ?? 0,
            smoothing: 'none',
          },
        ],
      };
    });

  const removeSeries = (index: number) => {
    setConfig((current) => ({
      ...current,
      series: current.series.filter((_, i) => i !== index),
    }));
    setCategoryFilterByIndex((prev) => {
      const next: Record<number, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        const idx = Number(k);
        if (idx < index) next[idx] = v;
        else if (idx > index) next[idx - 1] = v;
      }
      return next;
    });
  };

  const chooseSource = (index: number, key: CustomReportSourceKey) => {
    const series = config.series[index];
    if (!series || series.source.kind === 'formula') return;
    const source = customReportSourceOf(key);
    // A series still named after its old metric follows the new pick.
    const oldLabel = sourceLabel(series.source);
    const followsMetric =
      oldLabel !== null && series.label === oldLabel.slice(0, 60);
    const taken = config.series.filter((_, i) => i !== index).map((s) => s.id);
    // An id a formula names stays, or that formula would lose its variable.
    // The id is a draft the person may still be typing, so only a valid one is searched for.
    const named = CUSTOM_REPORT_SERIES_ID_PATTERN.test(series.id)
      ? new RegExp(`(?<![\\w.])${series.id}(?![\\w.])`)
      : null;
    const usedByFormula = config.series.some(
      (s) =>
        s.source.kind === 'formula' && named?.test(s.source.expression) === true
    );
    const followsId =
      series.id === sourceSeriesId(series.source) && !usedByFormula;
    updateSeries(index, {
      source,
      ...(followsMetric
        ? { label: (sourceLabel(source) ?? series.label).slice(0, 60) }
        : {}),
      ...(followsId ? { id: uniqueId(sourceSeriesId(source), taken) } : {}),
    });
  };

  const chooseKind = (index: number, kind: 'metric' | 'formula') => {
    const series = config.series[index];
    if (!series || (series.source.kind === 'formula') === (kind === 'formula'))
      return;
    if (kind === 'formula') {
      const first = config.series.find((s) => s.source.kind !== 'formula');
      updateSeries(index, {
        source: { kind: 'formula', expression: first ? first.id : '' },
        label: t('reports.custom.formulaDefaultLabel', 'Formula'),
        id: uniqueId(
          'formula',
          config.series.filter((_, i) => i !== index).map((s) => s.id)
        ),
      });
    } else {
      const metric = BLANK_METRIC;
      updateSeries(index, {
        source: { kind: 'metric', metric },
        label: customMetricLabel(metric, t),
        id: uniqueId(
          seriesIdFromMetric(metric),
          config.series.filter((_, i) => i !== index).map((s) => s.id)
        ),
      });
    }
  };

  const idError = (
    series: CustomReportSeries,
    index: number
  ): string | null => {
    if (!CUSTOM_REPORT_SERIES_ID_PATTERN.test(series.id)) {
      return t(
        'reports.custom.idInvalid',
        'Use lower case letters, digits and underscores, starting with a letter (up to 24).'
      );
    }
    if (isFormulaFunction(series.id)) {
      return t('reports.custom.idIsFunction', {
        defaultValue: '"{{id}}" is the name of a formula function.',
        id: series.id,
      });
    }
    if (config.series.some((s, i) => i !== index && s.id === series.id)) {
      return t('reports.custom.idDuplicate', {
        defaultValue: 'Two series are both called "{{id}}".',
        id: series.id,
      });
    }
    return null;
  };

  const formulaError = (series: CustomReportSeries): string | null => {
    if (series.source.kind !== 'formula') return null;
    const parsed = parseFormula(series.source.expression, formulaVariables);
    if (!parsed.ok) return formulaErrorText(t, parsed, parsed.error);
    if (parsed.variables.length === 0) {
      return t(
        'reports.custom.formulaNeedsMetricName',
        'A formula must use at least one metric.'
      );
    }
    return null;
  };

  const labelError = (series: CustomReportSeries): string | null =>
    series.label.trim().length === 0
      ? t('reports.custom.labelRequired', 'Give this series a name.')
      : null;

  const trimmedName = name.trim();
  const anyRowError = config.series.some(
    (s, i) => idError(s, i) || formulaError(s) || labelError(s)
  );
  const schemaOk = customReportConfigSchema.safeParse(config).success;
  const canSave =
    trimmedName.length > 0 &&
    trimmedName.length <= 80 &&
    !anyRowError &&
    schemaOk &&
    !save.isPending;

  const applyTemplate = (
    id: (typeof CUSTOM_REPORT_TEMPLATES)[number]['id']
  ) => {
    const template = CUSTOM_REPORT_TEMPLATES.find((tpl) => tpl.id === id);
    if (!template) return;
    setName(template.name(t));
    setConfig(template.config(t));
    setNameError(null);
    setFormError(null);
    setCategoryFilterByIndex({});
    setNameError(null);
    setFormError(null);
  };

  const submit = async () => {
    setNameError(null);
    setFormError(null);
    const startedIn = sessionRef.current;
    try {
      const saved = await save.mutateAsync({
        body: { name: trimmedName, config },
        id: report?.id,
      });
      // The report is saved either way (the list refreshes); only close and select it
      // when this dialog is still the one the save was made from.
      if (sessionRef.current !== startedIn) return;
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      if (sessionRef.current !== startedIn) return;
      const kind = customReportSaveErrorKind(error);
      if (kind === 'nameTaken') {
        setNameError(
          t(
            'reports.custom.nameTaken',
            'You already have a report with this name.'
          )
        );
      } else if (kind === 'limit') {
        setFormError(
          t(
            'reports.custom.limitReached',
            'You can save up to 50 reports. Delete one to make room.'
          )
        );
      } else {
        setFormError(
          t('reports.custom.saveFailed', "Couldn't save this report.")
        );
      }
    }
  };

  const axisText = {
    left: t('reports.custom.axisLeft', 'Left scale'),
    right: t('reports.custom.axisRight', 'Right scale'),
  };
  const chartText = {
    line: t('reports.custom.chartLine', 'Line'),
    smooth: t('reports.custom.chartSmooth', 'Smooth line'),
    step: t('reports.custom.chartStep', 'Step line'),
    bar: t('reports.custom.chartBar', 'Bars'),
    area: t('reports.custom.chartArea', 'Area'),
    scatter: t('reports.custom.chartScatter', 'Scatter points'),
  };
  const smoothingText = {
    none: t('reports.custom.smoothingNone', 'No smoothing'),
    sma: t('reports.custom.smoothingSma', 'Simple moving average'),
    ema: t('reports.custom.smoothingEma', 'Exponential average'),
    polynomial: t('reports.custom.smoothingPolynomial', 'Polynomial curve'),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // Escape closes the formula suggestions first, not the whole builder.
          if (
            document.activeElement?.getAttribute('data-suggesting') === 'true'
          )
            event.preventDefault();
        }}
        className="max-h-[90vh] max-w-3xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {report
              ? t('reports.custom.editTitle', 'Edit report')
              : t('reports.custom.newTitle', 'New report')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'reports.custom.builderIntro',
              'Pick what to plot, how to group the days, and optionally add a formula built from your other series. The date range is the one chosen at the top of Reports.'
            )}
          </DialogDescription>
        </DialogHeader>

        {!report && (
          <div className="space-y-2">
            <Label>
              {t('reports.custom.startFromExample', 'Start from an example')}
            </Label>
            <div className="flex flex-wrap gap-2">
              {CUSTOM_REPORT_TEMPLATES.map((template) => (
                <Button
                  key={template.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  title={template.description(t)}
                  onClick={() => applyTemplate(template.id)}
                >
                  {template.name(t)}
                </Button>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="custom-report-name">
              {t('reports.custom.name', 'Report name')}
            </Label>
            <Input
              id="custom-report-name"
              value={name}
              maxLength={80}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(null);
              }}
              aria-invalid={nameError !== null}
            />
            {nameError && (
              <p className="text-sm text-destructive">{nameError}</p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="custom-report-bucket">
              {t('reports.custom.groupBy', 'Group by')}
            </Label>
            <Select
              value={config.bucket}
              onValueChange={(value) =>
                setConfig((c) => ({
                  ...c,
                  bucket: value as CustomReportConfig['bucket'],
                }))
              }
            >
              <SelectTrigger id="custom-report-bucket">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="day">
                  {t('reports.custom.groupDay', 'Day')}
                </SelectItem>
                <SelectItem value="week">
                  {t('reports.custom.groupWeek', 'Week')}
                </SelectItem>
                <SelectItem value="month">
                  {t('reports.custom.groupMonth', 'Month')}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t(
                'reports.custom.groupHint',
                'A week or month combines its days: minutes and volume add up, levels such as weight or mood are averaged.'
              )}
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {config.series.map((series, index) => {
            const rowIdError = idError(series, index);
            const rowFormulaError = formulaError(series);
            const rowLabelError = labelError(series);
            return (
              <div
                key={index}
                className="space-y-3 rounded-md border p-3"
                data-testid={`custom-report-series-${index}`}
              >
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                  <div className="space-y-1">
                    <Label htmlFor={`series-label-${index}`}>
                      {t('reports.custom.seriesName', 'Name')}
                    </Label>
                    <Input
                      id={`series-label-${index}`}
                      value={series.label}
                      maxLength={60}
                      onChange={(e) =>
                        updateSeries(index, { label: e.target.value })
                      }
                    />
                    {rowLabelError && (
                      <p className="text-sm text-destructive">
                        {rowLabelError}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`series-kind-${index}`}>
                      {t('reports.custom.seriesSource', 'Plots')}
                    </Label>
                    <Select
                      value={
                        series.source.kind === 'formula' ? 'formula' : 'metric'
                      }
                      onValueChange={(value) =>
                        chooseKind(index, value as 'metric' | 'formula')
                      }
                    >
                      <SelectTrigger id={`series-kind-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="metric">
                          {t('reports.custom.sourceMetric', 'A metric')}
                        </SelectItem>
                        <SelectItem value="formula">
                          {t('reports.custom.sourceFormula', 'A formula')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeSeries(index)}
                      disabled={config.series.length <= 1}
                      aria-label={t(
                        'reports.custom.removeSeries',
                        'Remove this series'
                      )}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {series.source.kind !== 'formula' ? (
                  <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
                    <div className="space-y-1">
                      <Label htmlFor={`series-category-${index}`}>
                        {t('reports.custom.category', 'Category')}
                      </Label>
                      <Select
                        value={categoryFilterByIndex[index] ?? 'all'}
                        onValueChange={(value) =>
                          setCategoryFilterByIndex((prev) => ({
                            ...prev,
                            [index]: value,
                          }))
                        }
                      >
                        <SelectTrigger id={`series-category-${index}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">
                            {t(
                              'reports.custom.allCategories',
                              'All categories'
                            )}
                          </SelectItem>
                          {sourceGroups.map((group) => (
                            <SelectItem key={group.group} value={group.group}>
                              {group.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`series-metric-${index}`}>
                        {t('reports.custom.metric', 'Metric')}
                      </Label>
                      <MetricPicker
                        id={`series-metric-${index}`}
                        value={customReportSourceKey(series.source)}
                        selectedLabelOverride={
                          sourceLabel(series.source) ?? series.label
                        }
                        groups={
                          (categoryFilterByIndex[index] ?? 'all') === 'all'
                            ? sourceGroups
                            : sourceGroups.filter(
                                (g) => g.group === categoryFilterByIndex[index]
                              )
                        }
                        placeholder={t(
                          'reports.custom.selectMetric',
                          'Select a metric...'
                        )}
                        searchPlaceholder={t(
                          'reports.custom.searchMetrics',
                          'Search metrics...'
                        )}
                        emptyText={t(
                          'reports.custom.noMatchingMetrics',
                          'No matching metrics.'
                        )}
                        onSelect={(key) => chooseSource(index, key)}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <Label htmlFor={`series-formula-${index}`}>
                      {t('reports.custom.formula', 'Formula')}
                    </Label>
                    <FormulaInput
                      id={`series-formula-${index}`}
                      value={series.source.expression}
                      fields={formulaFields}
                      invalid={rowFormulaError !== null}
                      onChange={(expression) =>
                        updateSeries(index, {
                          source: { kind: 'formula', expression },
                        })
                      }
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <MetricPicker
                        value=""
                        groups={groups}
                        placeholder={t(
                          'reports.custom.insertMetric',
                          'Insert a metric'
                        )}
                        searchPlaceholder={t(
                          'reports.custom.searchMetrics',
                          'Search metrics...'
                        )}
                        emptyText={t(
                          'reports.custom.noMatchingMetrics',
                          'No matching metrics.'
                        )}
                        showFormulaId
                        ariaLabel={t(
                          'reports.custom.insertMetric',
                          'Insert a metric'
                        )}
                        triggerClassName="h-7 w-auto gap-1 px-2.5 text-xs font-normal"
                        onSelect={(metric) =>
                          appendToFormula(index, seriesIdFromMetric(metric))
                        }
                      />
                      {config.series
                        .filter((other) => other.source.kind !== 'formula')
                        .map((other) => (
                          <Button
                            key={other.id}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 font-mono text-xs"
                            title={other.label}
                            onClick={() => appendToFormula(index, other.id)}
                          >
                            {other.id}
                          </Button>
                        ))}
                    </div>
                    {rowFormulaError ? (
                      <p className="text-sm text-destructive">
                        {rowFormulaError}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {t('reports.custom.formulaHint', {
                          defaultValue:
                            "Start typing a metric's name to see matches, for example protein / weight. Use numbers, + - * / ^ and ( ). Functions: {{functions}}. It is worked out for each day, week or month from that period's own values.",
                          functions: Object.keys(FORMULA_FUNCTIONS).join(', '),
                        })}
                      </p>
                    )}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="space-y-1">
                    <Label htmlFor={`series-axis-${index}`}>
                      {t('reports.custom.axis', 'Scale')}
                    </Label>
                    <Select
                      value={series.axis}
                      onValueChange={(value) =>
                        updateSeries(index, {
                          axis: value as CustomReportSeries['axis'],
                        })
                      }
                    >
                      <SelectTrigger id={`series-axis-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="left">{axisText.left}</SelectItem>
                        <SelectItem value="right">{axisText.right}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`series-chart-${index}`}>
                      {t('reports.custom.chartType', 'Drawn as')}
                    </Label>
                    <Select
                      value={series.chart}
                      onValueChange={(value) =>
                        updateSeries(index, {
                          chart: value as CustomReportSeries['chart'],
                        })
                      }
                    >
                      <SelectTrigger id={`series-chart-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="line">{chartText.line}</SelectItem>
                        <SelectItem value="smooth">
                          {chartText.smooth}
                        </SelectItem>
                        <SelectItem value="step">{chartText.step}</SelectItem>
                        <SelectItem value="bar">{chartText.bar}</SelectItem>
                        <SelectItem value="area">{chartText.area}</SelectItem>
                        <SelectItem value="scatter">
                          {chartText.scatter}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`series-smoothing-${index}`}>
                      {t('reports.custom.smoothing', 'Smoothing')}
                    </Label>
                    <Select
                      value={series.smoothing}
                      onValueChange={(value) => {
                        const next = value as CustomReportSeries['smoothing'];
                        updateSeries(index, {
                          smoothing: next,
                          ...(next === 'sma' && series.smoothingWindow == null
                            ? {
                                smoothingWindow: CUSTOM_REPORT_SMOOTHING_WINDOW,
                              }
                            : {}),
                          ...(next === 'polynomial' && series.polyOrder == null
                            ? { polyOrder: CUSTOM_REPORT_DEFAULT_POLY_ORDER }
                            : {}),
                        });
                      }}
                    >
                      <SelectTrigger id={`series-smoothing-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          {smoothingText.none}
                        </SelectItem>
                        <SelectItem value="sma">{smoothingText.sma}</SelectItem>
                        <SelectItem value="ema">{smoothingText.ema}</SelectItem>
                        <SelectItem value="polynomial">
                          {smoothingText.polynomial}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`series-id-${index}`}>
                      {t('reports.custom.idInFormulas', 'Name in formulas')}
                    </Label>
                    <Input
                      id={`series-id-${index}`}
                      className="font-mono"
                      value={series.id}
                      maxLength={24}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(e) =>
                        updateSeries(index, { id: e.target.value })
                      }
                      aria-invalid={rowIdError !== null}
                    />
                  </div>
                </div>
                {rowIdError && (
                  <p className="text-sm text-destructive">{rowIdError}</p>
                )}

                {series.smoothing === 'sma' && (
                  <div className="flex items-center gap-3">
                    <Label
                      htmlFor={`series-sma-window-${index}`}
                      className="text-sm"
                    >
                      {t(
                        'reports.custom.smaWindow',
                        'Points in moving average'
                      )}
                    </Label>
                    <SmaWindowInput
                      id={`series-sma-window-${index}`}
                      value={
                        series.smoothingWindow ?? CUSTOM_REPORT_SMOOTHING_WINDOW
                      }
                      onCommit={(smoothingWindow) =>
                        updateSeries(index, { smoothingWindow })
                      }
                    />
                  </div>
                )}

                {series.smoothing === 'polynomial' && (
                  <div className="flex items-center gap-3">
                    <Label
                      htmlFor={`series-poly-order-${index}`}
                      className="text-sm"
                    >
                      {t('reports.custom.polyOrder', 'Polynomial order')}
                    </Label>
                    <Select
                      value={String(
                        series.polyOrder ?? CUSTOM_REPORT_DEFAULT_POLY_ORDER
                      )}
                      onValueChange={(value) =>
                        updateSeries(index, {
                          polyOrder: Number.parseInt(value, 10),
                        })
                      }
                    >
                      <SelectTrigger
                        id={`series-poly-order-${index}`}
                        className="w-24"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Array.from(
                          {
                            length:
                              CUSTOM_REPORT_MAX_POLY_ORDER -
                              CUSTOM_REPORT_MIN_POLY_ORDER +
                              1,
                          },
                          (_, offset) => CUSTOM_REPORT_MIN_POLY_ORDER + offset
                        ).map((order) => (
                          <SelectItem key={order} value={String(order)}>
                            {order}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`series-trend-${index}`}
                      checked={series.trend === true}
                      onCheckedChange={(checked) =>
                        updateSeries(index, { trend: checked === true })
                      }
                    />
                    <Label htmlFor={`series-trend-${index}`}>
                      {t(
                        'reports.custom.showTrend',
                        'Draw a straight trend line through this series'
                      )}
                    </Label>
                  </div>
                  {series.chart !== 'bar' && series.chart !== 'scatter' && (
                    <div className="flex items-center gap-2">
                      <Label
                        htmlFor={`series-markers-${index}`}
                        className="text-sm"
                      >
                        {t('reports.custom.markersLabel', 'Data points')}
                      </Label>
                      <Select
                        value={
                          series.showMarkers === true
                            ? 'always'
                            : series.showMarkers === false
                              ? 'hide'
                              : 'auto'
                        }
                        onValueChange={(value) =>
                          updateSeries(index, {
                            showMarkers:
                              value === 'always'
                                ? true
                                : value === 'hide'
                                  ? false
                                  : undefined,
                          })
                        }
                      >
                        <SelectTrigger
                          id={`series-markers-${index}`}
                          className="h-8 w-40 text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">
                            {t(
                              'reports.custom.markersAuto',
                              'Auto (≤ 40 points)'
                            )}
                          </SelectItem>
                          <SelectItem value="always">
                            {t('reports.custom.markersAlways', 'Always show')}
                          </SelectItem>
                          <SelectItem value="hide">
                            {t('reports.custom.markersHide', 'Hide')}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>

                <div
                  className="flex flex-wrap items-center gap-2"
                  role="radiogroup"
                  aria-label={t('reports.custom.colour', 'Colour')}
                >
                  {[...Array(CUSTOM_REPORT_COLOR_COUNT).keys()].map((color) => (
                    <button
                      key={color}
                      type="button"
                      role="radio"
                      aria-checked={series.color === color}
                      aria-label={t('reports.custom.colourN', {
                        defaultValue: 'Colour {{n}}',
                        n: color + 1,
                      })}
                      className={`h-6 w-6 rounded-full border-2 ${
                        series.color === color
                          ? 'border-foreground'
                          : 'border-transparent'
                      }`}
                      style={{ backgroundColor: seriesColor(color) }}
                      onClick={() => updateSeries(index, { color })}
                    />
                  ))}
                </div>
              </div>
            );
          })}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addSeries}
            disabled={config.series.length >= CUSTOM_REPORT_MAX_SERIES}
          >
            <Plus className="mr-1 h-4 w-4" />
            {t('reports.custom.addSeries', 'Add a series')}
          </Button>

          {isShown('medications') && (
            <CustomReportMedicationPicker
              value={config.medicationIds}
              onChange={(medicationIds) =>
                setConfig((current) => ({ ...current, medicationIds }))
              }
            />
          )}

          <fieldset className="space-y-2 border-t pt-3">
            <legend className="text-sm font-medium leading-none">
              {t('reports.custom.alsoShowIn', 'Also show in report tabs')}
            </legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
              {filterByFeature(
                CUSTOM_REPORT_PLACEMENTS.map((placement) => ({
                  placement,
                  feature: (
                    {
                      fasting: 'fasting',
                      oralCare: 'oralCare',
                      medications: 'medications',
                      symptoms: 'symptoms',
                    } as Partial<Record<CustomReportPlacement, FeatureKey>>
                  )[placement],
                })),
                isShown
              ).map(({ placement }) => {
                const checked = config.placements?.includes(placement) ?? false;
                const label = (
                  {
                    nutrition: t('reports.nutrientsTab', 'Nutrients'),
                    measurements: t('reports.measurementsTab', 'Measurements'),
                    heartRate: t('reports.heartRateTab', 'Heart Rate'),
                    fasting: t('reports.fasting.insightsTab', 'Fasting'),
                    oralCare: t('reports.oralCareTab', 'Oral care'),
                    exercise: t('reports.exerciseProgressTab', 'Exercise'),
                    sleep: t('reports.sleepTab', 'Sleep'),
                    stress: t('reports.stressTab', 'Stress'),
                    medications: t('reports.medicationsTab', 'Medications'),
                    symptoms: t('reports.symptomsTab', 'Symptoms'),
                  } satisfies Record<CustomReportPlacement, string>
                )[placement];
                return (
                  <div key={placement} className="flex items-center gap-2">
                    <Checkbox
                      id={`report-placement-${placement}`}
                      checked={checked}
                      onCheckedChange={(next) => {
                        setConfig((current) => {
                          const existing = current.placements ?? [];
                          const updated: CustomReportPlacement[] =
                            next === true
                              ? existing.includes(placement)
                                ? existing
                                : [...existing, placement]
                              : existing.filter((p) => p !== placement);
                          return {
                            ...current,
                            placements:
                              updated.length > 0 ? updated : undefined,
                          };
                        });
                      }}
                    />
                    <Label htmlFor={`report-placement-${placement}`}>
                      {label}
                    </Label>
                  </div>
                );
              })}
            </div>
          </fieldset>
        </div>

        {formError && <p className="text-sm text-destructive">{formError}</p>}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button type="button" onClick={submit} disabled={!canSave}>
            {save.isPending
              ? t('common.saving', 'Saving...')
              : t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
