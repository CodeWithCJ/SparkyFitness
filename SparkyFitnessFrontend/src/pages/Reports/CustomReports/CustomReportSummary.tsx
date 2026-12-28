import { useTranslation } from 'react-i18next';
import {
  customReportSeriesStats,
  customReportTrend,
  type CustomReportConfig,
  type CustomReportRow,
} from '@workspace/shared';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { seriesColor } from './customReportPalette';

interface CustomReportSummaryProps {
  config: CustomReportConfig;
  rows: readonly CustomReportRow[];
  /** The unit text of each series by id, empty for a formula. */
  unitById: Readonly<Record<string, string>>;
}

const formatNumber = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 });

const signed = (value: number): string =>
  `${value > 0 ? '+' : ''}${formatNumber(value)}`;

/**
 * What each series did over the report: its latest bucket, average, lowest and highest bucket, how much
 * it changed from the first bucket to the last, and, for a series with a trend line, the
 * fitted change per bucket. Worked out from the same rows the chart draws.
 */
export function CustomReportSummary({
  config,
  rows,
  unitById,
}: CustomReportSummaryProps) {
  const { t } = useTranslation();
  const perBucket = (value: string) =>
    ({
      day: t('reports.custom.summary.perDay', {
        defaultValue: '{{value}} per day',
        value,
      }),
      week: t('reports.custom.summary.perWeek', {
        defaultValue: '{{value}} per week',
        value,
      }),
      month: t('reports.custom.summary.perMonth', {
        defaultValue: '{{value}} per month',
        value,
      }),
    })[config.bucket];

  const entries = config.series.map((series) => ({
    series,
    stats: customReportSeriesStats(rows, series.id),
    trend: series.trend
      ? customReportTrend(rows, series.id, config.bucket)
      : null,
  }));
  if (entries.every((entry) => entry.stats === null)) return null;
  const showTrend = config.series.some((series) => series.trend);

  return (
    <div className="rounded-md border" data-testid="custom-report-summary">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              {t('reports.custom.summary.series', 'Series')}
            </TableHead>
            <TableHead className="text-right">
              {t('reports.custom.summary.latest', 'Latest')}
            </TableHead>
            <TableHead className="text-right">
              {t('reports.custom.summary.average', 'Average')}
            </TableHead>
            <TableHead className="text-right">
              {t('reports.custom.summary.lowest', 'Lowest')}
            </TableHead>
            <TableHead className="text-right">
              {t('reports.custom.summary.highest', 'Highest')}
            </TableHead>
            <TableHead className="text-right">
              {t('reports.custom.summary.change', 'Change')}
            </TableHead>
            {showTrend && (
              <TableHead className="text-right">
                {t('reports.custom.summary.trend', 'Trend')}
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map(({ series, stats, trend }) => {
            const unit = unitById[series.id] ? ` ${unitById[series.id]}` : '';
            return (
              <TableRow key={series.id}>
                <TableCell className="whitespace-nowrap">
                  <span
                    className="mr-1.5 inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: seriesColor(series.color) }}
                  />
                  {series.label}
                </TableCell>
                {stats ? (
                  <>
                    <TableCell className="text-right">
                      {formatNumber(stats.last)}
                      {unit}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatNumber(stats.mean)}
                      {unit}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatNumber(stats.min)}
                      {unit}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatNumber(stats.max)}
                      {unit}
                    </TableCell>
                    <TableCell className="text-right">
                      {signed(stats.change)}
                      {unit}
                    </TableCell>
                  </>
                ) : (
                  <TableCell
                    colSpan={5}
                    className="text-right text-muted-foreground"
                  >
                    -
                  </TableCell>
                )}
                {showTrend && (
                  <TableCell className="text-right">
                    {series.trend
                      ? trend
                        ? perBucket(`${signed(trend.slopePerBucket)}${unit}`)
                        : t(
                            'reports.custom.summary.needsMore',
                            'Needs at least 3 points'
                          )
                      : ''}
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
