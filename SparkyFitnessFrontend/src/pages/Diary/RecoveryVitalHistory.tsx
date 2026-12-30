import { useId, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  recoveryVitalTrend,
  recoveryVitalUnits,
  sourceDisplayName,
  type RecoveryVital,
} from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';
import { SCORE_TONES } from './dailyScoreCopy';

type Props = {
  rows: Parameters<typeof recoveryVitalTrend>[0];
  showVitals: boolean;
  scoreHistory: ReactNode;
  comparison?: ReactNode;
  comparisonUnavailable?: string;
  isLoading?: boolean;
  isError?: boolean;
};

const vitalKeys = Object.keys(recoveryVitalUnits) as RecoveryVital[];
const noVitals: RecoveryVital[] = [];

export default function RecoveryVitalHistory({
  rows,
  showVitals,
  scoreHistory,
  comparison,
  comparisonUnavailable,
  isLoading,
  isError,
}: Props) {
  const { t, i18n } = useTranslation();
  const { formatDate, temperatureUnit } = usePreferences();
  const readingId = useId();
  const [selection, setSelected] = useState<
    RecoveryVital | 'score' | 'comparison'
  >('score');
  const availableVitals = showVitals ? vitalKeys : noVitals;
  const selected =
    (selection === 'comparison' && !comparison) ||
    (selection !== 'score' && selection !== 'comparison' && !showVitals)
      ? 'score'
      : selection;
  const vital =
    selected !== 'score' && selected !== 'comparison' ? selected : undefined;
  const metrics = {
    hrv: {
      short: 'HRV',
      name: t('dailyScores.hrv', 'Heart rate variability'),
    },
    rhr: {
      short: t('dailyScores.morningRecovery.restingPulseShort', 'Resting HR'),
      name: t('dailyScores.restingHeartRate', 'Resting heart rate'),
    },
    resp: {
      short: t('dailyScores.morningRecovery.respirationShort', 'Breathing'),
      name: t('dailyScores.morningRecovery.respiration', 'Breathing rate'),
    },
    spo2: {
      short: 'SpO₂',
      name: t('dailyScores.morningRecovery.oxygen', 'Blood oxygen'),
    },
    wrist: {
      short: t('dailyScores.morningRecovery.wristShort', 'Wrist temp.'),
      name: t('dailyScores.recoveryV4.fields.wrist', 'Wrist temperature'),
    },
  };
  const number = new Intl.NumberFormat(i18n?.language, {
    maximumFractionDigits: 1,
  });
  const compactDate = new Intl.DateTimeFormat(i18n?.language, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const trends = useMemo(
    () =>
      new Map(
        availableVitals.map((metric) => [
          metric,
          recoveryVitalTrend(rows, metric, temperatureUnit),
        ])
      ),
    [availableVitals, rows, temperatureUnit]
  );
  const trend = vital ? trends.get(vital) : undefined;
  const unitFor = (metric: RecoveryVital) =>
    metric === 'wrist' && temperatureUnit === 'fahrenheit'
      ? '°F'
      : recoveryVitalUnits[metric];
  const unit = vital ? unitFor(vital) : '';
  const valueLabel = (value: number, readingUnit = unit) =>
    t('dailyScores.vitalTrend.value', '{{value}} {{unit}}', {
      value: number.format(value),
      unit: readingUnit,
    });
  const dateLabel = (day: string) => compactDate.format(new Date(day));
  const measuredOn = (date: string) =>
    t('dailyScores.vitalTrend.measuredOn', 'Measured {{date}}', {
      date: formatDate(date),
    });
  const latest = trend?.latest;
  const reference = trend?.reference;
  const stroke = SCORE_TONES.recovery.highlight;
  const pill =
    'min-h-11 min-w-0 rounded-lg border px-1.5 py-1 text-center text-xs leading-snug font-medium wrap-anywhere text-muted-foreground hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-emerald-500/60 aria-pressed:bg-emerald-500/10 aria-pressed:text-foreground';

  return (
    <div className="@container/vital-history space-y-3">
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        <button
          type="button"
          className={pill}
          aria-pressed={selected === 'score'}
          onClick={() => setSelected('score')}
        >
          {t('dailyScores.recovery', 'Recovery')}
        </button>
        {comparison && (
          <button
            type="button"
            className={pill}
            aria-pressed={selected === 'comparison'}
            onClick={() => setSelected('comparison')}
          >
            {t('dailyScores.strainComparison.select', 'Compare with Strain')}
          </button>
        )}
      </div>
      {comparisonUnavailable && (
        <p className="text-xs text-muted-foreground">{comparisonUnavailable}</p>
      )}
      {showVitals && (
        <div
          role="group"
          aria-label={t(
            'dailyScores.vitalTrend.chooseMetric',
            'Choose history metric'
          )}
          className="grid grid-cols-3 gap-2 @min-[26rem]/vital-history:grid-cols-5"
        >
          <p className="col-span-full text-xs text-muted-foreground">
            {t(
              'dailyScores.vitalTrend.latestInPeriod',
              'Latest readings in this period'
            )}
          </p>
          {vitalKeys.map((metric) => {
            const { short, name } = metrics[metric];
            const accessibleName = name.startsWith(short)
              ? name
              : `${short} · ${name}`;
            const value = trends.get(metric)?.latest?.value;
            const descriptionId = `${readingId}-${metric}`;
            return (
              <button
                type="button"
                key={metric}
                className={`${pill} row-span-2 grid grid-rows-subgrid items-center gap-0.5`}
                aria-label={accessibleName}
                aria-describedby={descriptionId}
                aria-pressed={selected === metric}
                onClick={() => setSelected(metric)}
              >
                <span>{short}</span>
                <span
                  id={descriptionId}
                  className="font-semibold text-foreground tabular-nums"
                >
                  {value == null ? (
                    <>
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">
                        {t('dailyScores.noData', 'No data')}
                      </span>
                    </>
                  ) : (
                    valueLabel(value, unitFor(metric))
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {isError && (
        <p role="alert" className="text-sm text-muted-foreground">
          {rows.length
            ? t(
                'dailyScores.trend.refreshFailed',
                'Could not refresh the history. Showing the last loaded data.'
              )
            : t(
                'dailyScores.trend.loadFailed',
                'Could not load your score history.'
              )}
        </p>
      )}
      {!rows.length && isError ? null : !rows.length && isLoading ? (
        <p role="status">{t('common.loading', 'Loading...')}</p>
      ) : selected === 'score' ? (
        scoreHistory
      ) : selected === 'comparison' ? (
        comparison
      ) : vital ? (
        <section
          aria-label={metrics[vital].name}
          className="rounded-xl border bg-card px-3 py-4 @min-[32rem]/vital-history:px-5"
        >
          <div className="grid gap-4 @min-[32rem]/vital-history:grid-cols-[minmax(9rem,1fr)_minmax(0,2.25fr)]">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">{metrics[vital].name}</h4>
              {latest?.value != null && (
                <>
                  <p className="text-3xl leading-tight font-semibold tracking-tight tabular-nums">
                    {number.format(latest.value)}{' '}
                    <span className="text-base text-muted-foreground">
                      {unit}
                    </span>
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(
                      'dailyScores.vitalTrend.latestReading',
                      'Latest reading · {{date}}',
                      { date: formatDate(latest.fallbackDate ?? latest.date) }
                    )}
                    {latest.source && (
                      <> · {sourceDisplayName(latest.source)}</>
                    )}
                    <br />
                    {latest.fallbackDate
                      ? t(
                          'dailyScores.vitalTrend.dayAverages',
                          'Previous day averages · shown by recovery date'
                        )
                      : t(
                          'dailyScores.vitalTrend.nightMeasurements',
                          'Night measurements'
                        )}
                  </p>
                </>
              )}
              {reference && (
                <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                  <span
                    className="mt-1 size-2.5 shrink-0 rounded-sm bg-emerald-500/20"
                    aria-hidden="true"
                  />
                  <div>
                    {t(
                      'dailyScores.vitalTrend.personalRange',
                      'Personal range'
                    )}
                    <p className="font-medium tabular-nums text-foreground">
                      {number.format(reference.low)}–
                      {valueLabel(reference.high)}
                    </p>
                  </div>
                </div>
              )}
            </div>
            {trend && latest ? (
              <div className="min-w-0">
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      aria-label={metrics[vital].name}
                      data={trend.points}
                      margin={{ top: 8, right: 12, bottom: 4, left: 0 }}
                    >
                      <CartesianGrid
                        vertical={false}
                        stroke="hsl(var(--border))"
                        strokeDasharray="3 4"
                      />
                      <XAxis
                        dataKey="date"
                        tickFormatter={dateLabel}
                        minTickGap={24}
                        tickLine={false}
                        axisLine={false}
                        tick={{
                          fontSize: 11,
                          fill: 'hsl(var(--muted-foreground))',
                        }}
                      />
                      <YAxis
                        domain={trend.domain}
                        tickCount={5}
                        width={34}
                        tickLine={false}
                        axisLine={false}
                        tick={{
                          fontSize: 11,
                          fill: 'hsl(var(--muted-foreground))',
                        }}
                        tickFormatter={(value: number) => number.format(value)}
                      />
                      {reference && (
                        <ReferenceArea
                          y1={reference.low}
                          y2={reference.high}
                          fill={stroke}
                          fillOpacity={0.12}
                          strokeOpacity={0}
                        />
                      )}
                      <Tooltip
                        content={({ active, payload }) => {
                          const day = trend.points.find(
                            (point) =>
                              point.date === payload?.[0]?.payload?.date
                          );
                          if (!active || !day || day.value == null) return null;
                          return (
                            <div className="rounded-lg border bg-popover p-2 text-xs leading-relaxed text-popover-foreground shadow-sm">
                              <p>
                                {formatDate(day.date)} ·{' '}
                                <strong>{valueLabel(day.value)}</strong>
                              </p>
                              {day.fallbackDate && (
                                <p>{measuredOn(day.fallbackDate)}</p>
                              )}
                            </div>
                          );
                        }}
                      />
                      <Line
                        dataKey="value"
                        stroke={stroke}
                        strokeWidth={2.2}
                        dot={{ r: 2.6, fill: stroke, strokeWidth: 0 }}
                        activeDot={{ r: 5 }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer py-2">
                    {t(
                      'dailyScores.trend.showDailyValues',
                      'Show daily values'
                    )}
                  </summary>
                  <ul className="space-y-1">
                    {[...trend.points].reverse().map((day) => (
                      <li key={day.date}>
                        {formatDate(day.date)} ·{' '}
                        {day.value == null
                          ? t('dailyScores.noData', 'No data')
                          : valueLabel(day.value)}
                        {day.value != null && day.fallbackDate && (
                          <> · {measuredOn(day.fallbackDate)}</>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t(
                  'dailyScores.vitalTrend.empty',
                  'No comparable readings for this period.'
                )}
              </p>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
