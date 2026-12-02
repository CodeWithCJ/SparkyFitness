import React from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import {
  CUSTOM_REPORT_COLOR_COUNT,
  CUSTOM_REPORT_MAX_SERIES,
  CUSTOM_REPORT_SERIES_ID_PATTERN,
  customReportConfigSchema,
  customReportFormulaVariables,
  FORMULA_FUNCTIONS,
  isFormulaFunction,
  parseFormula,
  type CustomReportConfig,
  type CustomReportMetricKey,
  type CustomReportResponse,
  type CustomReportSeries,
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  customReportSaveErrorKind,
  useSaveCustomReport,
} from '@/hooks/Reports/useCustomReports';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { seriesColor } from './customReportPalette';
import {
  customMetricLabel,
  metricOptionGroups,
  seriesIdFromMetric,
} from './customReportLabels';
import { CUSTOM_REPORT_TEMPLATES } from './customReportTemplates';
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

export function CustomReportBuilderDialog({
  open,
  onOpenChange,
  report,
  onSaved,
}: CustomReportBuilderDialogProps) {
  const { t } = useTranslation();
  const { isShown } = useWebFeatures();
  const save = useSaveCustomReport();

  const [name, setName] = React.useState('');
  const [config, setConfig] = React.useState<CustomReportConfig>(() =>
    blankConfig('')
  );
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);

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
  const formulaVariables = customReportFormulaVariables(config);
  // The report's own series first, then every metric the names do not already cover.
  const ownFields = config.series
    .filter((s) => s.source.kind === 'metric')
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

  const removeSeries = (index: number) =>
    setConfig((current) => ({
      ...current,
      series: current.series.filter((_, i) => i !== index),
    }));

  const chooseMetric = (index: number, metric: CustomReportMetricKey) => {
    const series = config.series[index];
    if (!series) return;
    // A series still named after its old metric follows the new pick.
    const followsMetric =
      series.source.kind === 'metric' &&
      series.label === customMetricLabel(series.source.metric, t);
    const taken = config.series.filter((_, i) => i !== index).map((s) => s.id);
    const followsId =
      series.source.kind === 'metric' &&
      series.id === seriesIdFromMetric(series.source.metric);
    updateSeries(index, {
      source: { kind: 'metric', metric },
      ...(followsMetric ? { label: customMetricLabel(metric, t) } : {}),
      ...(followsId ? { id: uniqueId(seriesIdFromMetric(metric), taken) } : {}),
    });
  };

  const chooseKind = (index: number, kind: 'metric' | 'formula') => {
    const series = config.series[index];
    if (!series || series.source.kind === kind) return;
    if (kind === 'formula') {
      const first = config.series.find((s) => s.source.kind === 'metric');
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
    bar: t('reports.custom.chartBar', 'Bars'),
    area: t('reports.custom.chartArea', 'Area'),
  };
  const smoothingText = {
    none: t('reports.custom.smoothingNone', 'No smoothing'),
    sma: t('reports.custom.smoothingSma', '7-point average'),
    ema: t('reports.custom.smoothingEma', 'Exponential average'),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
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
                      value={series.source.kind}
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

                {series.source.kind === 'metric' ? (
                  <div className="space-y-1">
                    <Label htmlFor={`series-metric-${index}`}>
                      {t('reports.custom.metric', 'Metric')}
                    </Label>
                    <Select
                      value={series.source.metric}
                      onValueChange={(value) =>
                        chooseMetric(index, value as CustomReportMetricKey)
                      }
                    >
                      <SelectTrigger id={`series-metric-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {groups.map((group) => (
                          <SelectGroup key={group.group}>
                            <SelectLabel>{group.label}</SelectLabel>
                            {group.metrics.map((metric) => (
                              <SelectItem key={metric.key} value={metric.key}>
                                {metric.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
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
                      <Select
                        value=""
                        onValueChange={(value) =>
                          appendToFormula(
                            index,
                            seriesIdFromMetric(value as CustomReportMetricKey)
                          )
                        }
                      >
                        <SelectTrigger
                          className="h-7 w-auto gap-1 text-xs"
                          aria-label={t(
                            'reports.custom.insertMetric',
                            'Insert a metric'
                          )}
                        >
                          <SelectValue
                            placeholder={t(
                              'reports.custom.insertMetric',
                              'Insert a metric'
                            )}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {groups.map((group) => (
                            <SelectGroup key={group.group}>
                              <SelectLabel>{group.label}</SelectLabel>
                              {group.metrics.map((metric) => (
                                <SelectItem key={metric.key} value={metric.key}>
                                  {`${metric.label} (${seriesIdFromMetric(metric.key)})`}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          ))}
                        </SelectContent>
                      </Select>
                      {config.series
                        .filter((other) => other.source.kind === 'metric')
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
                        <SelectItem value="bar">{chartText.bar}</SelectItem>
                        <SelectItem value="area">{chartText.area}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`series-smoothing-${index}`}>
                      {t('reports.custom.smoothing', 'Smoothing')}
                    </Label>
                    <Select
                      value={series.smoothing}
                      onValueChange={(value) =>
                        updateSeries(index, {
                          smoothing: value as CustomReportSeries['smoothing'],
                        })
                      }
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
