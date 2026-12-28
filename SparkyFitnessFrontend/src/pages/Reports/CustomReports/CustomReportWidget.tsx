import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildCustomReportRows,
  customReportCategoriesUsed,
  customReportMetricsUsed,
  daysBetween,
  EXPENDITURE_RANGE_MAX_DAYS,
  type CustomReportResponse,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePreferences } from '@/contexts/PreferencesContext';
import { customReportUnitsById } from './customReportLabels';
import { useCustomReportData } from '@/hooks/Reports/useCustomReports';
import { useCustomReportMedicationMarks } from '@/hooks/Reports/useCustomReportMedicationMarks';
import { CustomReportChart } from './CustomReportChart';
import { seriesColor } from './customReportPalette';

interface CustomReportWidgetProps {
  report: CustomReportResponse;
  startDate: string;
  endDate: string;
  /** Controls beside the name, such as the Diary's day switch. */
  actions?: React.ReactNode;
}

/**
 * Compact view of a saved custom report for embedding inside other Report tabs'
 * WidgetGrid layouts (Nutrition, Measurements) and the Diary without duplicating the full-tab controls.
 */
export function CustomReportWidget({
  report,
  startDate,
  endDate,
  actions,
}: CustomReportWidgetProps) {
  const { t } = useTranslation();
  const { energyUnit, weightUnit, firstDayOfWeek } = usePreferences();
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

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="min-w-0 break-words text-base">
          {report.name}
        </CardTitle>
        {actions}
      </CardHeader>
      <CardContent className="space-y-3">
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
                  {series.axis === 'right' && (
                    <span className="opacity-70">
                      {t('reports.custom.rightAxisTag', '· right scale')}
                    </span>
                  )}
                </span>
              ))}
            </div>
            <CustomReportChart
              config={config}
              rows={rows}
              unitById={unitById}
              medicationMarks={medicationMarks}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
