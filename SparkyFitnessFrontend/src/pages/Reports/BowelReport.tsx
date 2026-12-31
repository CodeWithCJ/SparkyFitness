import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  addDays,
  BOWEL_CONSISTENCIES,
  knownBowelCount,
  needsBowelWarning,
  type BowelHistoryResponse,
  formatRaceTime,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { BowelWarning } from '@/components/bowel/BowelWarning';
import { consistencyLabel } from '@/components/bowel/bowelLabels';
import { usePreferences } from '@/contexts/PreferencesContext';
import { formatTimeOfDayString } from '@/utils/timeFormatters';
import { useBowelHistory } from '@/hooks/CheckIn/useBowelTracking';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { dateAxisPoints } from '@/utils/yearBoundaryLines';
import { toCsvLine } from '@/utils/csvLine';

interface BowelReportProps {
  startDate: string;
  endDate: string;
}

/** The history endpoint answers at most this many days. */
const MAX_DAYS = 366;

function downloadCsv(data: BowelHistoryResponse, fileName: string) {
  const header = [
    'Date',
    'Time',
    'Bristol type',
    'Amount',
    'Colour',
    'Urgency',
    'Pain',
    'Straining',
    'Incomplete',
    'Blood',
    'Mucus',
    'Duration',
    'Notes',
  ];
  const rows = data.entries.map((m) => [
    m.entry_date,
    m.occurred_at,
    m.bristol_type,
    m.amount,
    m.colour,
    m.urgency,
    m.pain,
    m.straining === 2 ? 'severe' : m.straining === 1 ? 'mild' : '',
    m.incomplete ? 'yes' : '',
    m.blood ? 'yes' : '',
    m.mucus ? 'yes' : '',
    m.duration_seconds === null ? '' : formatRaceTime(m.duration_seconds),
    m.notes,
  ]);
  const marked = data.days
    .filter((d) => d.no_movement)
    .map((d) => [d.date, 'No movement']);
  const csv = [header, ...rows, ...marked].map(toCsvLine).join('\n');
  const url = URL.createObjectURL(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** Reports → Bowel: how often, what kind and at what time. */
const BowelReport = ({ startDate, endDate }: BowelReportProps) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone, timeFormat } = usePreferences();
  const hourText = (hour: number) =>
    formatTimeOfDayString(`${String(hour).padStart(2, '0')}:00`, timeFormat);

  const earliest = addDays(endDate, -(MAX_DAYS - 1));
  const from = startDate < earliest ? earliest : startDate;
  const { data, isLoading, isError, refetch } = useBowelHistory(from, endDate);

  // A day with nothing logged has no bar; only a marked day is a real zero.
  const chartData = useMemo(
    () =>
      (data?.days ?? []).map((d) => ({
        date: d.date,
        movements: knownBowelCount(d),
      })),
    [data?.days]
  );
  const datePoints = useMemo(
    () => dateAxisPoints(chartData.map((row) => row.date)),
    [chartData]
  );

  if (isLoading) {
    return (
      <div className="text-sm text-muted-foreground">
        {t('bowel.loading', 'Loading...')}
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="flex flex-col items-start gap-2 py-4">
        <p className="text-sm text-destructive">
          {t('bowel.report.loadError', 'Failed to load the bowel report.')}
        </p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          {t('common.retry', 'Retry')}
        </Button>
      </div>
    );
  }

  const { summary, usual_time: usual } = data;
  const share = (count: number) =>
    summary.typed_movements
      ? Math.round((count / summary.typed_movements) * 100)
      : 0;
  const noData = t('bowel.report.noData', '-');

  const tiles = [
    {
      label: t('bowel.report.perDay', 'Per day'),
      value: summary.per_day === null ? noData : summary.per_day.toFixed(1),
      hint: t(
        'bowel.report.perDayHint',
        '{{movements}} over {{count}} logged days',
        { movements: summary.movements, count: summary.logged_days }
      ),
    },
    {
      label: consistencyLabel(t, 'typical'),
      value: summary.typed_movements
        ? `${share(summary.consistency.typical)}%`
        : noData,
      hint: t('bowel.report.ofTotal', '{{count}} of {{total}}', {
        count: summary.consistency.typical,
        total: summary.typed_movements,
      }),
    },
    {
      label: t('bowel.report.daysSince', 'Days since last'),
      value:
        data.days_since_last === null ? noData : String(data.days_since_last),
      hint: t(
        'bowel.report.longestRun',
        'Most days in a row marked none: {{count}}',
        { count: summary.longest_no_movement_run }
      ),
    },
    {
      label: t('bowel.report.usualTime', 'Usual time'),
      value: usual
        ? `${hourText(usual.start_hour)} - ${hourText(usual.end_hour)}`
        : noData,
      hint: usual
        ? t('bowel.report.ofTotal', '{{count}} of {{total}}', {
            count: usual.count,
            total: usual.total,
          })
        : t('bowel.report.needMore', 'Needs a few more entries'),
    },
  ];

  const anyWarning = data.entries.some(needsBowelWarning);

  return (
    <div className="space-y-6">
      {from !== startDate && (
        <p className="text-xs text-muted-foreground">
          {t('bowel.report.clamped', 'Showing the last 366 days of the range.')}
        </p>
      )}
      {anyWarning && <BowelWarning />}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map((tile) => (
          <Card key={tile.label}>
            <CardContent className="p-4">
              <div className="text-xs text-muted-foreground">{tile.label}</div>
              <div className="text-xl font-semibold mt-1">{tile.value}</div>
              <div className="text-xs text-muted-foreground mt-1">
                {tile.hint}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">
            {t('bowel.report.chart', 'Movements per day')}
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            className="gap-1"
            disabled={
              data.entries.length === 0 && !data.days.some((d) => d.no_movement)
            }
            onClick={() =>
              downloadCsv(data, `bowel-movements-${from}-to-${endDate}.csv`)
            }
          >
            <Download className="h-4 w-4" />
            {t('bowel.report.export', 'Export CSV')}
          </Button>
        </CardHeader>
        <CardContent>
          <div className="h-72">
            <ResponsiveContainer
              width="100%"
              height="100%"
              minWidth={0}
              minHeight={0}
              debounce={100}
            >
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <YearBoundaryLines points={datePoints} mode="point" />
                <XAxis
                  dataKey="date"
                  tickFormatter={(date: string) =>
                    formatDateInUserTimezone(date, 'MMM d')
                  }
                  minTickGap={16}
                />
                <YAxis allowDecimals={false} />
                <Tooltip
                  labelFormatter={(value) =>
                    formatDateInUserTimezone(String(value), 'MMM d, yyyy')
                  }
                />
                <Bar
                  dataKey="movements"
                  name={t('bowel.report.movements', 'Movements')}
                  fill="#0ea5e9"
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            {t(
              'bowel.report.chartNote',
              'Days with nothing logged are left blank, not counted as zero.'
            )}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('bowel.report.consistency', 'Consistency')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {BOWEL_CONSISTENCIES.map((group) => (
            <div key={group} className="space-y-1">
              <div className="flex justify-between text-sm">
                <span>{consistencyLabel(t, group)}</span>
                <span className="text-muted-foreground">
                  {summary.consistency[group]} (
                  {share(summary.consistency[group])}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-muted">
                <div
                  className="h-2 rounded-full bg-sky-500"
                  style={{ width: `${share(summary.consistency[group])}%` }}
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
};

export default BowelReport;
