import { useRef, useState } from 'react';
import { sourceDisplayName, todayInZone } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { morningRecoveryAssessment, SCORE_TONES } from './dailyScoreCopy';
import DailyScoreSummary from './DailyScoreSummary';
import RecoveryDailyValues from './RecoveryDailyValues';
import RecoveryMeasurements from './RecoveryMeasurements';
import RecoveryStrainComparison from './RecoveryStrainComparison';
import RecoveryVitalHistory from './RecoveryVitalHistory';

const windows = [7, 30, 90] as const;

type HistoryState = 'fixed' | 'provisional' | 'recalculated';

const markerStyle = {
  fixed: { fill: SCORE_TONES.recovery.ring },
  provisional: { fill: 'hsl(var(--background))', strokeDasharray: '2 1' },
  recalculated: { fill: 'hsl(var(--background))' },
} satisfies Record<HistoryState, React.SVGProps<SVGCircleElement>>;

type Props = { end: string; userId?: string | null };

export default function RecoveryV4Panel({ end, userId }: Props) {
  const { t, i18n } = useTranslation();
  const formatNumber = new Intl.NumberFormat(i18n?.language, {
    maximumFractionDigits: 1,
  });
  const formatValue = (value: number | null | undefined) =>
    value == null ? '—' : formatNumber.format(value);
  const { formatDate, formatTime, timezone } = usePreferences();
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  const showVitals = !activeUserId || !isActingOnBehalf;
  const [range, setRange] = useState<(typeof windows)[number]>(7);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const today = todayInZone(timezone);
  const eligible = end <= today;
  const recent = useRecoveryV4(end, 7, userId, eligible, {
    watchMorning: end === today,
  });
  // Keep the other range caches subscribed without fetching until selected.
  const month = useRecoveryV4(end, 30, userId, eligible && range === 30);
  const quarter = useRecoveryV4(end, 90, userId, eligible && range === 90);
  const { data, isLoading, isError } =
    range === 7 ? recent : range === 30 ? month : quarter;
  const endpointRows = [recent, month, quarter]
    .sort((a, b) => b.dataUpdatedAt - a.dataUpdatedAt)
    .map((query) => query.data?.rows.find((row) => row.date === end));
  const current = endpointRows.find((row) => row !== undefined);
  // A fixed score may come from an older response than the recalculation.
  const fixed = endpointRows.find(
    (row) => row?.morning?.state === 'fixed'
  )?.morning;
  const morning = fixed ?? current?.morning;
  const displayPoint = fixed ? fixed.point : current;
  const displayScore = fixed ? fixed.score : current?.score;
  const rows = (data?.rows ?? []).map((row) =>
    row.date === end ? { ...(current ?? row), morning } : row
  );
  const points = rows.map((row) => {
    const state: HistoryState =
      row.morning?.state === 'fixed'
        ? 'fixed'
        : row.morning?.state === 'provisional'
          ? 'provisional'
          : 'recalculated';
    return {
      date: row.date,
      score: state === 'fixed' ? row.morning?.score : row.score,
      state,
    };
  });
  const pointStates = new Set(
    points.filter((point) => point.score != null).map((point) => point.state)
  );
  const stateLabels: Record<HistoryState, string> = {
    fixed: t('dailyScores.morningRecovery.saved', 'Saved morning score'),
    provisional: t('dailyScores.morningRecovery.provisional', 'Provisional'),
    recalculated: t(
      'dailyScores.morningRecovery.fromLatestData',
      'Calculated from latest data'
    ),
  };
  const historyTitle = t(
    'dailyScores.recoveryV4.chart',
    'Morning recovery history, 0 to 100'
  );
  const historyValues = points.map(({ date, score, state }) => ({
    day: date,
    score: score ?? null,
    stateLabel: stateLabels[state],
  }));
  const color = SCORE_TONES.recovery.ring;
  const measurements = showVitals ? displayPoint?.nightInputs : undefined;
  const scoreParts = [
    [
      t('dailyScores.recoveryV4.heart', 'Heart score'),
      formatValue(displayPoint?.core),
    ],
    [
      t('dailyScores.recoveryV4.sleepDeduction', 'Sleep deduction'),
      formatValue(displayPoint?.sleepLoss),
    ],
    [
      t('dailyScores.recoveryV4.vitalDeduction', 'Vitals deduction'),
      formatValue(displayPoint?.vitalLoss),
    ],
    [
      t('dailyScores.recoveryV4.checkIn', 'Check-in contribution'),
      formatValue(displayPoint?.feelingDelta),
    ],
  ];
  const nightContext = [
    ...(displayPoint?.source
      ? [
          [
            t('dailyScores.morningRecovery.sleepSource', 'Sleep source'),
            sourceDisplayName(displayPoint.source),
          ],
        ]
      : []),
    ...(measurements
      ? [
          [
            t('dailyScores.morningRecovery.sleepEnd', 'Sleep ended'),
            formatTime(measurements.wakeAt, { asInstant: true }),
          ],
        ]
      : []),
  ];

  return (
    <div className="mt-3 space-y-4">
      <DailyScoreSummary
        tone="recovery"
        value={displayScore ?? null}
        center={formatValue(displayScore)}
        label={t('dailyScores.morningRecovery.title', 'Morning recovery')}
        context={
          displayScore == null
            ? null
            : morningRecoveryAssessment(t, displayScore)
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {displayScore != null && (
          <p className="text-sm text-muted-foreground">
            {t(
              'dailyScores.morningRecovery.scaleShort',
              'Around 50 is normal for you.'
            )}
          </p>
        )}
        <button
          type="button"
          className="min-h-8 rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => {
            historyHeading.current?.focus({ preventScroll: true });
            historyHeading.current?.scrollIntoView?.({ block: 'start' });
          }}
        >
          {t('dailyScores.trend.viewHistory', 'View history')}
        </button>
      </div>
      {showVitals && (
        <RecoveryMeasurements
          inputs={measurements}
          latest={
            fixed && current?.source && fixed.point?.source === current.source
              ? current.nightInputs
              : undefined
          }
          temperatureDeviation={
            !fixed || fixed.point?.source === current?.source
              ? current?.skinTempDeviationC
              : undefined
          }
        />
      )}
      <section className="@container/recovery-history space-y-3 border-t border-border/70 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            ref={historyHeading}
            tabIndex={-1}
            className="scroll-mt-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring"
          >
            {t('dailyScores.trend.title', 'History')}
          </h3>
          <div
            className="grid w-full grid-cols-3 gap-1 rounded-lg bg-muted p-1 @min-[24rem]/recovery-history:w-auto"
            role="group"
            aria-label={t('dailyScores.trend.rangeLabel', 'Days shown')}
          >
            {windows.map((days) => (
              <button
                key={days}
                type="button"
                className="min-h-8 rounded-md px-3 py-1 text-xs font-medium text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-background aria-pressed:text-foreground"
                aria-pressed={range === days}
                onClick={() => setRange(days)}
              >
                {t('dailyScores.recoveryV4.days', '{{count}} days', {
                  count: days,
                })}
              </button>
            ))}
          </div>
        </div>
        <RecoveryVitalHistory
          comparison={
            eligible && userId && range !== 90 ? (
              <RecoveryStrainComparison
                end={end}
                range={range}
                userId={userId}
                recovery={historyValues}
              />
            ) : undefined
          }
          comparisonUnavailable={
            eligible && userId && range === 90
              ? t(
                  'dailyScores.strainComparison.rangeLimit',
                  'Choose 7 or 30 days to compare with Strain.'
                )
              : undefined
          }
          isError={isError}
          isLoading={isLoading}
          rows={rows}
          showVitals={showVitals}
          scoreHistory={
            pointStates.size > 0 ? (
              <div className="space-y-2">
                <div className="h-44 sm:h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      aria-label={historyTitle}
                      data={points}
                      margin={{ top: 8, right: 10 }}
                    >
                      <CartesianGrid
                        stroke="hsl(var(--border))"
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(day) => formatDate(String(day))}
                        minTickGap={24}
                        axisLine={false}
                        tickLine={false}
                        tick={{
                          fontSize: 11,
                          fill: 'hsl(var(--muted-foreground))',
                        }}
                        padding={{ left: 5, right: 5 }}
                      />
                      <YAxis
                        width={35}
                        domain={[0, 100]}
                        allowDataOverflow
                        ticks={[0, 25, 50, 75, 100]}
                        padding={{ top: 5, bottom: 5 }}
                        tickFormatter={formatValue}
                        axisLine={false}
                        tickLine={false}
                        tick={{
                          fontSize: 11,
                          fill: 'hsl(var(--muted-foreground))',
                        }}
                      />
                      <Tooltip
                        itemStyle={{ color: 'hsl(var(--popover-foreground))' }}
                        contentStyle={{
                          backgroundColor: 'hsl(var(--popover))',
                          borderColor: 'hsl(var(--border))',
                          color: 'hsl(var(--popover-foreground))',
                          borderRadius: 'var(--radius)',
                          fontSize: 12,
                        }}
                        labelFormatter={(day) => {
                          const state = points.find(
                            (point) => point.date === day
                          )?.state;
                          const date = formatDate(String(day));
                          return state
                            ? `${date} · ${stateLabels[state]}`
                            : date;
                        }}
                      />
                      <Line
                        dataKey="score"
                        name={t(
                          'dailyScores.morningRecovery.title',
                          'Morning recovery'
                        )}
                        stroke={color}
                        strokeWidth={2}
                        dot={({ cx, cy, index }) => {
                          const point = points[index];
                          if (point?.score == null || cx == null || cy == null)
                            return null;
                          return (
                            <circle
                              cx={cx}
                              cy={cy}
                              r={range <= 30 ? 4 : 3}
                              stroke={color}
                              strokeWidth={1.5}
                              {...markerStyle[point.state]}
                            />
                          );
                        }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {[...pointStates].map((state) => (
                    <li key={state} className="flex items-center gap-1">
                      <svg width="12" height="12" aria-hidden="true">
                        <circle
                          cx="6"
                          cy="6"
                          r="4"
                          stroke={color}
                          strokeWidth="1.5"
                          {...markerStyle[state]}
                        />
                      </svg>
                      {stateLabels[state]}
                    </li>
                  ))}
                </ul>
                <RecoveryDailyValues
                  title={historyTitle}
                  points={historyValues.map(({ day, score, stateLabel }) => ({
                    day,
                    recovery: score,
                    stateLabel,
                  }))}
                />
              </div>
            ) : (
              <p>
                {t('dailyScores.trend.empty', 'No scores for this period yet.')}
              </p>
            )
          }
        />
      </section>
      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">
          {t('dailyScores.morningRecovery.details', 'Morning recovery details')}
        </summary>
        <div className="mt-3 space-y-3">
          {displayScore != null && (
            <p className="max-w-prose text-sm text-muted-foreground">
              {t(
                'dailyScores.morningRecovery.scaleExplanation',
                'Around 50 is normal for you. Higher scores indicate better recovery than usual, and lower scores indicate less recovery than usual.'
              )}
            </p>
          )}
          {morning?.state === 'provisional' ? (
            <p role="status">
              {t(
                'dailyScores.recoveryV4.provisional',
                'Provisional morning recovery. It can change as sleep data syncs.'
              )}
            </p>
          ) : fixed?.fixedAt ? (
            <p>
              {t(
                'dailyScores.morningRecovery.savedAt',
                'Morning score saved at {{time}}',
                { time: formatTime(fixed.fixedAt, { asInstant: true }) }
              )}
            </p>
          ) : morning?.state === 'historical' && displayScore != null ? (
            <p>{stateLabels.recalculated}</p>
          ) : null}
          {fixed &&
            current?.score != null &&
            current.score !== displayScore && (
              <p className="text-sm text-muted-foreground">
                {t(
                  'dailyScores.morningRecovery.laterSync',
                  'Later sleep updates would give {{score}}. Your morning score is saved.',
                  { score: formatValue(current.score) }
                )}
              </p>
            )}
          {nightContext.length > 0 && (
            <dl className="grid gap-1 text-sm">
              {nightContext.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {displayPoint && displayScore != null && (
            <dl className="grid gap-1 text-sm">
              {scoreParts.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {displayPoint?.status === 'learning' && (
            <p className="text-sm text-muted-foreground">
              {t(
                'dailyScores.recoveryV4.learning',
                'Building your personal reference ({{count}} nights).',
                { count: displayPoint.referenceNights }
              )}
            </p>
          )}
          {displayPoint?.missing.length ? (
            <p className="text-sm text-muted-foreground">
              {t(
                'dailyScores.recoveryV4.missing',
                'Missing data: {{metrics}}',
                {
                  metrics: displayPoint.missing
                    .map((metric) =>
                      t(`dailyScores.recoveryV4.fields.${metric}`, metric)
                    )
                    .join(', '),
                }
              )}
            </p>
          ) : null}
        </div>
      </details>
    </div>
  );
}
