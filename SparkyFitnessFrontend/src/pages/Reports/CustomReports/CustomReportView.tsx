import React from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Pencil, Trash2 } from 'lucide-react';
import {
  buildCustomReportRows,
  customReportDailyToCsv,
  customReportToCsv,
  customReportCategoriesUsed,
  customReportMetricsUsed,
  daysBetween,
  EXPENDITURE_RANGE_MAX_DAYS,
  type CustomReportResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { usePreferences } from '@/contexts/PreferencesContext';
import { customReportUnitsById } from './customReportLabels';
import { useCustomReportData } from '@/hooks/Reports/useCustomReports';
import { useCustomReportMedicationMarks } from '@/hooks/Reports/useCustomReportMedicationMarks';
import { CustomReportChart } from './CustomReportChart';
import { CustomReportSummary } from './CustomReportSummary';
import { seriesColor } from './customReportPalette';
import { downloadTextFile, fileNameStem } from '@/utils/downloadFile';

interface CustomReportViewProps {
  report: CustomReportResponse;
  startDate: string;
  endDate: string;
  onEdit: () => void;
  onDelete: () => void;
}

const formatNumber = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 });

export function CustomReportView({
  report,
  startDate,
  endDate,
  onEdit,
  onDelete,
}: CustomReportViewProps) {
  const { t } = useTranslation();
  const { energyUnit, weightUnit, firstDayOfWeek, formatDateInUserTimezone } =
    usePreferences();
  const { config } = report;

  const metrics = React.useMemo(
    () => customReportMetricsUsed(config),
    [config]
  );
  const categories = React.useMemo(
    () => customReportCategoriesUsed(config),
    [config]
  );

  const rangeTooLong =
    daysBetween(startDate, endDate) + 1 > EXPENDITURE_RANGE_MAX_DAYS;
  const { data, isLoading, isError } = useCustomReportData(
    metrics,
    startDate,
    endDate,
    !rangeTooLong,
    categories
  );

  const medicationMarks = useCustomReportMedicationMarks(
    config,
    startDate,
    endDate
  );

  const units = React.useMemo(
    () => ({
      energyUnit,
      weightUnit: weightUnit === 'kg' ? ('kg' as const) : ('lbs' as const),
    }),
    [energyUnit, weightUnit]
  );
  const rows = React.useMemo(
    () =>
      data
        ? buildCustomReportRows(config, data.metrics, {
            firstDayOfWeek,
            units,
            categories: data.categories,
          })
        : [],
    [data, config, firstDayOfWeek, units]
  );
  const unitById = React.useMemo(
    () => customReportUnitsById(config, units, data?.categories, t),
    [config, units, data, t]
  );

  const bucketText = {
    day: t('reports.custom.bucket.day', 'Day'),
    week: t('reports.custom.bucket.week', 'Week starting'),
    month: t('reports.custom.bucket.month', 'Month'),
  }[config.bucket];
  const dateCell = (date: string) =>
    formatDateInUserTimezone(
      date,
      config.bucket === 'month' ? 'MMM yyyy' : 'MMM dd, yyyy'
    );

  const stem = fileNameStem(report.name);
  const exportTable = () =>
    downloadTextFile(`${stem}.csv`, customReportToCsv(config, rows));
  const exportDaily = () =>
    data &&
    downloadTextFile(
      `${stem}-daily.csv`,
      customReportDailyToCsv(
        metrics,
        data.metrics,
        units,
        categories.flatMap((id) => {
          const category = data.categories?.[id];
          const series = config.series.find(
            (s) => s.source.kind === 'category' && s.source.categoryId === id
          );
          return category && series
            ? [{ ...category, label: series.label }]
            : [];
        })
      )
    );

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{report.name}</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={exportTable}
              disabled={rows.length === 0}
            >
              <Download className="mr-1 h-4 w-4" />
              {t('reports.custom.exportTable', 'Export table (CSV)')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={exportDaily}
              disabled={rows.length === 0}
            >
              <Download className="mr-1 h-4 w-4" />
              {t('reports.custom.exportDaily', 'Export daily values (CSV)')}
            </Button>
            <Button variant="outline" size="sm" onClick={onEdit}>
              <Pencil className="mr-1 h-4 w-4" />
              {t('common.edit', 'Edit')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={onDelete}
              aria-label={t('reports.custom.deleteReport', 'Delete report')}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {t('reports.custom.groupedBy', {
            defaultValue:
              'Grouped by {{bucket}}. Showing the dates chosen above.',
            bucket: {
              day: t('reports.custom.byDay', 'day'),
              week: t('reports.custom.byWeek', 'week'),
              month: t('reports.custom.byMonth', 'month'),
            }[config.bucket],
          })}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {rangeTooLong ? (
          <p className="text-sm text-muted-foreground">
            {t('reports.custom.rangeTooLong', {
              defaultValue:
                'This range is longer than {{days}} days. Pick a shorter one to see the report.',
              days: EXPENDITURE_RANGE_MAX_DAYS,
            })}
          </p>
        ) : isLoading ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            {t('common.loading', 'Loading...')}
          </div>
        ) : isError ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'reports.custom.loadDataFailed',
              "Couldn't load the data for this report."
            )}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'reports.custom.noData',
              'Nothing to show for these metrics in this date range.'
            )}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {config.series.map((series) => (
                <span key={series.id} className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: seriesColor(series.color) }}
                  />
                  {series.label}
                  {unitById[series.id] ? ` (${unitById[series.id]})` : ''}
                  <span className="opacity-70">
                    {series.axis === 'right'
                      ? t('reports.custom.rightAxisTag', '· right scale')
                      : ''}
                  </span>
                </span>
              ))}
            </div>
            <CustomReportChart
              config={config}
              rows={rows}
              unitById={unitById}
              medicationMarks={medicationMarks}
            />
            <CustomReportSummary
              config={config}
              rows={rows}
              unitById={unitById}
            />
            <div className="max-h-72 overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{bucketText}</TableHead>
                    {config.series.map((series) => (
                      <TableHead key={series.id} className="text-right">
                        {series.label}
                        {unitById[series.id] ? ` (${unitById[series.id]})` : ''}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...rows].reverse().map((row) => (
                    <TableRow key={row.date}>
                      <TableCell className="whitespace-nowrap">
                        {dateCell(row.date)}
                      </TableCell>
                      {config.series.map((series) => {
                        const value = row.values[series.id];
                        return (
                          <TableCell key={series.id} className="text-right">
                            {typeof value === 'number'
                              ? formatNumber(value)
                              : '–'}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
