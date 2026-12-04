import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Flame } from 'lucide-react';
import {
  ADAPTIVE_TDEE_MIN_CALORIE_DAYS,
  ADAPTIVE_TDEE_WEIGHT_MIN_OBSERVATIONS,
  ADAPTIVE_TDEE_WEIGHT_MIN_SPAN_DAYS,
  buildExpenditureChartPoints,
  hasNoMeasuredExpenditure,
  type ExpenditureChartPoint,
  type ExpenditureDisplayState,
  ADAPTIVE_TDEE_CLAMP_KCAL,
  EXPENDITURE_MIN_AXIS_SPAN_KCAL,
  expenditureLimit,
  widenToMinSpan,
  daysBetween,
  EXPENDITURE_RANGE_MAX_DAYS,
} from '@workspace/shared';
import { AdaptiveEstimateStatus } from '@/components/CalorieTargetBreakdown/AdaptiveEstimateStatus';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import ZoomableChart from '@/components/ZoomableChart';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useAuth } from '@/hooks/useAuth';
import {
  useAdaptiveTdeeRange,
  useCalorieBalanceRange,
} from '@/hooks/Reports/useReports';
import {
  calculateSmartYAxisDomain,
  createDateTickFormatter,
  createTimeSyncMethod,
  getTimeXAxisProps,
  prepareTimeChartData,
  REPORTS_CHART_SYNC_ID,
  type ChartDataPoint,
} from '@/utils/chartUtils';

/** Colours read on both the light and the dark theme. */
const COLORS = {
  measured: '#2563eb',
  fallback: '#94a3b8',
  intake: '#f97316',
  target: '#a855f7',
  weight: '#10b981',
  learning: '#60a5fa',
  held: '#64748b',
  fading: '#f59e0b',
  clamped: '#ef4444',
} as const;

const OVERLAYS_STORAGE_KEY = 'sparky.expenditureOverlays';

interface Overlays {
  intake: boolean;
  target: boolean;
  weight: boolean;
}
const DEFAULT_OVERLAYS: Overlays = {
  intake: true,
  target: false,
  weight: false,
};

function readOverlays(owner: string | undefined): Overlays {
  try {
    const raw = window.localStorage.getItem(`${OVERLAYS_STORAGE_KEY}.${owner}`);
    if (!raw) return DEFAULT_OVERLAYS;
    const parsed = JSON.parse(raw) as Partial<Overlays>;
    return {
      intake: parsed.intake ?? DEFAULT_OVERLAYS.intake,
      target: parsed.target ?? DEFAULT_OVERLAYS.target,
      weight: parsed.weight ?? DEFAULT_OVERLAYS.weight,
    };
  } catch {
    return DEFAULT_OVERLAYS;
  }
}

function writeOverlays(owner: string | undefined, value: Overlays): void {
  try {
    window.localStorage.setItem(
      `${OVERLAYS_STORAGE_KEY}.${owner}`,
      JSON.stringify(value)
    );
  } catch {
    // A convenience only; the choice simply is not remembered.
  }
}

interface ExpenditureRow extends ChartDataPoint {
  date: string;
  state: ExpenditureDisplayState;
  wasClamped: boolean;
  measured: number | null;
  fallback: number | null;
  intake: number | null;
  target: number | null;
  weight: number | null;
}

interface StateDotProps {
  cx?: number;
  cy?: number;
  payload?: ExpenditureRow;
}

/**
 * A marker on the measured line for every estimate that is not a plain adaptive one, so
 * a stretch the app is still learning, carrying forward or fading back never reads as a
 * settled measurement. A cap is drawn as a red ring on top.
 */
function StateDot({ cx, cy, payload }: StateDotProps) {
  if (cx === undefined || cy === undefined || !payload) return <g />;
  if (payload.measured === null) return <g />;
  const { state, wasClamped } = payload;
  if (state === 'measured' && !wasClamped) return <g />;
  return (
    <g>
      {state === 'learning' && (
        <circle
          cx={cx}
          cy={cy}
          r={3.5}
          fill="hsl(var(--background))"
          stroke={COLORS.learning}
          strokeWidth={2}
        />
      )}
      {state === 'held' && <circle cx={cx} cy={cy} r={3} fill={COLORS.held} />}
      {state === 'fading' && (
        <circle cx={cx} cy={cy} r={3.5} fill={COLORS.fading} />
      )}
      {wasClamped && (
        <circle
          cx={cx}
          cy={cy}
          r={6}
          fill="none"
          stroke={COLORS.clamped}
          strokeWidth={1.5}
        />
      )}
    </g>
  );
}

interface ExpenditureCardProps {
  startDate: string;
  endDate: string;
  /** The weight trend by day in kg, smoothed the way the weight chart is. */
  weightTrendKgByDate: ReadonlyMap<string, number>;
}

/**
 * How the estimate of daily energy burn (the adaptive TDEE) has moved over the range.
 *
 * Every day is the estimate as it would have been worked out that day, from the weight
 * and food logged before it and the calorie settings then in force; nothing is stored,
 * so fixing an old log redraws the past. A day with no learning behind it is the
 * formula baseline and is drawn apart, dashed and muted, never on the measured line.
 */
export default function ExpenditureCard({
  startDate,
  endDate,
  weightTrendKgByDate,
}: ExpenditureCardProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const userId = user?.activeUserId;
  const {
    energyUnit,
    convertEnergy,
    getEnergyUnitString,
    weightUnit,
    convertWeight,
    chartScaleMode,
    formatDateInUserTimezone,
  } = usePreferences();

  const [overlays, setOverlays] = React.useState<Overlays>(() =>
    readOverlays(userId)
  );
  const [overlayOwner, setOverlayOwner] = React.useState(userId);
  if (overlayOwner !== userId) {
    // Another profile took over: show its own choices, not the previous one's.
    setOverlayOwner(userId);
    setOverlays(readOverlays(userId));
  }
  const toggle =
    (key: keyof Overlays) => (checked: boolean | 'indeterminate') => {
      const next = { ...overlays, [key]: checked === true };
      setOverlays(next);
      writeOverlays(userId, next);
    };

  // The server answers up to 1,830 days; a longer span (the date picker has no limit)
  // gets a message that says so instead of a failed request.
  const rangeTooLong =
    daysBetween(startDate, endDate) + 1 > EXPENDITURE_RANGE_MAX_DAYS;
  const { data, isLoading, isError } = useAdaptiveTdeeRange(
    startDate,
    endDate,
    userId ?? null,
    !rangeTooLong
  );
  const { data: balanceByDate } = useCalorieBalanceRange(
    startDate,
    endDate,
    userId ?? null,
    overlays.target
  );

  const energyUnitText = getEnergyUnitString(energyUnit);
  const clampBound = Math.round(
    convertEnergy(ADAPTIVE_TDEE_CLAMP_KCAL, 'kcal', energyUnit)
  );
  const displayWeightUnit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;
  const syncMethod = React.useMemo(() => createTimeSyncMethod(), []);

  const days = data?.days;
  const points = React.useMemo(
    () => buildExpenditureChartPoints(days ?? []),
    [days]
  );

  const rows = React.useMemo(() => {
    const toEnergy = (kcal: number | null) =>
      kcal === null
        ? null
        : Math.round(convertEnergy(kcal, 'kcal', energyUnit));
    const built: ExpenditureRow[] = points.map(
      (point: ExpenditureChartPoint) => {
        const goal = balanceByDate?.[point.date]?.goal;
        const trendKg = weightTrendKgByDate.get(point.date);
        return {
          date: point.date,
          state: point.state,
          wasClamped: point.wasClamped,
          measured: toEnergy(point.measured),
          fallback: toEnergy(point.fallback),
          intake: toEnergy(point.avgIntake),
          target: goal === undefined ? null : toEnergy(goal),
          weight:
            trendKg === undefined
              ? null
              : Number(
                  convertWeight(trendKg, 'kg', displayWeightUnit).toFixed(1)
                ),
        };
      }
    );
    return prepareTimeChartData(built, chartScaleMode);
  }, [
    points,
    balanceByDate,
    weightTrendKgByDate,
    convertEnergy,
    convertWeight,
    energyUnit,
    displayWeightUnit,
    chartScaleMode,
  ]);

  const yDomain = React.useMemo(() => {
    const fitted = calculateSmartYAxisDomain(rows, 'measured', {
      additionalKeys: [
        'fallback',
        ...(overlays.intake ? ['intake'] : []),
        ...(overlays.target ? ['target'] : []),
      ],
      marginPercent: 0.08,
    });
    if (!fitted || typeof fitted[1] !== 'number') return fitted;
    return widenToMinSpan(
      fitted[0],
      fitted[1],
      convertEnergy(EXPENDITURE_MIN_AXIS_SPAN_KCAL, 'kcal', energyUnit)
    );
  }, [rows, overlays.intake, overlays.target, convertEnergy, energyUnit]);
  const weightDomain = React.useMemo(
    () =>
      overlays.weight
        ? calculateSmartYAxisDomain(rows, 'weight', { marginPercent: 0.1 })
        : undefined,
    [rows, overlays.weight]
  );

  const stateText: Record<ExpenditureDisplayState, string> = {
    measured: t('reports.expenditure.state.measured', 'Adaptive estimate'),
    learning: t('reports.expenditure.state.learning', 'Still learning'),
    held: t(
      'reports.expenditure.state.held',
      'Carried forward (no recent weigh-in)'
    ),
    fading: t(
      'reports.expenditure.state.fading',
      'Fading back toward the formula'
    ),
    fallback: t(
      'reports.expenditure.state.fallback',
      'Formula estimate (not measured)'
    ),
  };

  const dateLabel = createDateTickFormatter(
    formatDateInUserTimezone,
    'MMM dd, yyyy'
  );
  const xAxisProps = getTimeXAxisProps({
    chartScaleMode,
    formatDate: formatDateInUserTimezone,
  });

  const title = t('reports.expenditure.title', 'Expenditure');
  const lastRow = days && days.length > 0 ? days[days.length - 1] : undefined;
  const lastMeasured = [...points].reverse().find((p) => p.measured !== null);
  const nothingToShow = !!days && hasNoMeasuredExpenditure(days);
  const statesPresent = new Set(points.map((p) => p.state));
  const anyClamped = points.some((p) => p.wasClamped);
  // About the newest day only: that is the figure shown as "Now".
  const newestDay = days?.[days.length - 1];
  const limit = newestDay ? expenditureLimit(newestDay) : null;

  const numberText = (value: number) => value.toLocaleString();

  interface TooltipProps {
    active?: boolean;
    payload?: readonly { payload?: ExpenditureRow }[];
  }
  const renderTooltip = ({ active, payload }: TooltipProps) => {
    const row = payload?.[0]?.payload;
    if (!active || !row) return null;
    const line = (label: string, value: number | null, unit: string) =>
      value === null ? null : (
        <div className="flex justify-between gap-4">
          <span>{label}</span>
          <span className="font-medium">
            {numberText(value)} {unit}
          </span>
        </div>
      );
    return (
      <div className="rounded-md border bg-background p-2 text-xs shadow-md space-y-1">
        <div className="font-semibold">{dateLabel(row.date)}</div>
        {line(
          t('reports.expenditure.estimate', 'Estimated burn'),
          row.measured,
          energyUnitText
        )}
        {line(
          t('reports.expenditure.formulaEstimate', 'Formula estimate'),
          row.fallback,
          energyUnitText
        )}
        <div className="text-muted-foreground">{stateText[row.state]}</div>
        {row.wasClamped && (
          <div className="text-muted-foreground">
            {t('reports.expenditure.capped', {
              defaultValue:
                'Held to within {{value}} {{unit}} of the formula estimate',
              value: clampBound,
              unit: energyUnitText,
            })}
          </div>
        )}
        {overlays.intake &&
          line(
            t('reports.expenditure.avgIntake', 'Average intake'),
            row.intake,
            energyUnitText
          )}
        {overlays.target &&
          line(
            t('reports.expenditure.target', 'Calorie target'),
            row.target,
            energyUnitText
          )}
        {overlays.weight &&
          line(
            t('reports.expenditure.weightTrend', 'Weight trend'),
            row.weight,
            displayWeightUnit
          )}
      </div>
    );
  };

  const header = (
    <CardHeader className="pb-2">
      <CardTitle className="flex items-center text-base">
        <Flame className="w-5 h-5 mr-2" />
        {title}
      </CardTitle>
      <p className="text-sm text-muted-foreground">
        {t(
          'reports.expenditure.subtitle',
          'Your estimated daily energy burn, worked out from your weight and food logs. An estimate, not a measurement.'
        )}
      </p>
    </CardHeader>
  );

  if (isLoading) {
    return (
      <Card>
        {header}
        <CardContent>
          <div className="h-64 flex items-center justify-center text-sm text-muted-foreground">
            {t('common.loading', 'Loading...')}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (rangeTooLong) {
    return (
      <Card>
        {header}
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {t('reports.expenditure.rangeTooLong', {
              defaultValue:
                'Pick a range of up to {{days}} days to see the expenditure estimate.',
              days: EXPENDITURE_RANGE_MAX_DAYS,
            })}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (isError || !days) {
    return (
      <Card>
        {header}
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {t(
              'reports.expenditure.loadFailed',
              "Couldn't load your expenditure estimate."
            )}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (nothingToShow) {
    return (
      <Card>
        {header}
        <CardContent className="space-y-2 text-sm">
          <p className="font-medium">
            {t(
              'reports.expenditure.emptyTitle',
              'Not enough data in this range yet'
            )}
          </p>
          <p className="text-muted-foreground">
            {t('reports.expenditure.emptyBody', {
              defaultValue:
                'A personal estimate needs at least {{weighIns}} weigh-ins spread over {{span}} days and {{calorieDays}} days of food logged. Until then the app uses a formula based on your profile.',
              weighIns: ADAPTIVE_TDEE_WEIGHT_MIN_OBSERVATIONS,
              span: ADAPTIVE_TDEE_WEIGHT_MIN_SPAN_DAYS,
              calorieDays: ADAPTIVE_TDEE_MIN_CALORIE_DAYS,
            })}
          </p>
          {lastRow && (
            <p className="text-muted-foreground">
              {t('reports.expenditure.emptyProgress', {
                defaultValue:
                  'Counted so far: {{weighIns}} weigh-ins and {{calorieDays}} days of food.',
                weighIns: lastRow.observedWeightDays ?? 0,
                calorieDays: lastRow.daysOfData,
              })}
            </p>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <ZoomableChart title={title}>
      {(isMaximized, zoomLevel) => (
        <Card className={isMaximized ? 'h-full flex flex-col' : ''}>
          {header}
          <CardContent
            className={`grow min-h-0 space-y-3 ${isMaximized ? 'flex flex-col' : ''}`}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {lastMeasured?.measured != null && (
                <span className="font-medium">
                  {t('reports.expenditure.now', {
                    defaultValue: 'Now: {{value}} {{unit}} a day',
                    value: numberText(
                      Math.round(
                        convertEnergy(lastMeasured.measured, 'kcal', energyUnit)
                      )
                    ),
                    unit: energyUnitText,
                  })}
                </span>
              )}
              {lastRow &&
                lastRow.daysSinceLastWeight !== undefined &&
                lastRow.daysSinceLastWeight > 7 && (
                  <span className="text-muted-foreground">
                    {t('reports.expenditure.lastWeighIn', {
                      defaultValue: 'Last weigh-in {{days}} days ago',
                      days: lastRow.daysSinceLastWeight,
                    })}
                  </span>
                )}
            </div>
            {lastRow && (
              <div className="text-xs text-muted-foreground">
                <AdaptiveEstimateStatus
                  compact
                  adaptiveTdeeData={{
                    ...lastRow,
                    lastCalculated: lastRow.date,
                  }}
                />
              </div>
            )}

            {limit && (
              <p
                className="text-xs text-amber-600 dark:text-amber-400"
                data-testid="expenditure-limit"
              >
                {limit === 'above'
                  ? t('reports.expenditure.limitAbove', {
                      defaultValue:
                        'Held at the limit: your logs point higher, but the estimate may sit at most {{value}} {{unit}} from the formula for your profile. Check that your activity level is not set too low.',
                      value: clampBound,
                      unit: energyUnitText,
                    })
                  : limit === 'below'
                    ? t('reports.expenditure.limitBelow', {
                        defaultValue:
                          'Held at the limit: your logs point lower, but the estimate may sit at most {{value}} {{unit}} from the formula for your profile. Check that your activity level is not set too high.',
                        value: clampBound,
                        unit: energyUnitText,
                      })
                    : t('reports.expenditure.limitUnknown', {
                        defaultValue:
                          'Held at the limit: the estimate may sit at most {{value}} {{unit}} from the formula for your profile. Check your activity level.',
                        value: clampBound,
                        unit: energyUnitText,
                      })}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={overlays.intake}
                  onCheckedChange={toggle('intake')}
                />
                <span
                  className="inline-block h-0.5 w-4"
                  style={{ backgroundColor: COLORS.intake }}
                />
                {t('reports.expenditure.avgIntake', 'Average intake')}
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={overlays.target}
                  onCheckedChange={toggle('target')}
                />
                <span
                  className="inline-block h-0.5 w-4"
                  style={{ backgroundColor: COLORS.target }}
                />
                {t('reports.expenditure.target', 'Calorie target')}
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={overlays.weight}
                  onCheckedChange={toggle('weight')}
                />
                <span
                  className="inline-block h-0.5 w-4"
                  style={{ backgroundColor: COLORS.weight }}
                />
                {t('reports.expenditure.weightTrend', 'Weight trend')}
              </label>
            </div>

            <div
              className={(isMaximized ? 'grow min-h-0' : 'h-80') + ' min-w-0'}
              data-testid="expenditure-chart"
            >
              <ResponsiveContainer
                width={isMaximized ? `${100 * zoomLevel}%` : '100%'}
                height="100%"
                minWidth={0}
                minHeight={0}
                debounce={100}
              >
                <ComposedChart
                  data={rows}
                  syncId={REPORTS_CHART_SYNC_ID}
                  syncMethod={syncMethod}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <YearBoundaryLines points={rows} mode={chartScaleMode} />
                  <XAxis {...xAxisProps} />
                  <YAxis
                    yAxisId="energy"
                    domain={yDomain ?? ['auto', 'auto']}
                    tickFormatter={(value) => numberText(Math.round(value))}
                    width={56}
                  />
                  {overlays.weight && (
                    <YAxis
                      yAxisId="weight"
                      orientation="right"
                      domain={weightDomain ?? ['auto', 'auto']}
                      tickFormatter={(value) => String(Math.round(value))}
                      width={44}
                    />
                  )}
                  <Tooltip content={renderTooltip} />
                  {overlays.target && (
                    <Line
                      yAxisId="energy"
                      dataKey="target"
                      name={t('reports.expenditure.target', 'Calorie target')}
                      stroke={COLORS.target}
                      strokeWidth={1.5}
                      strokeDasharray="2 3"
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  )}
                  {overlays.intake && (
                    <Line
                      yAxisId="energy"
                      dataKey="intake"
                      name={t(
                        'reports.expenditure.avgIntake',
                        'Average intake'
                      )}
                      stroke={COLORS.intake}
                      strokeWidth={1.5}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  )}
                  {overlays.weight && (
                    <Line
                      yAxisId="weight"
                      dataKey="weight"
                      name={t(
                        'reports.expenditure.weightTrend',
                        'Weight trend'
                      )}
                      stroke={COLORS.weight}
                      strokeWidth={1.5}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  )}
                  <Line
                    yAxisId="energy"
                    dataKey="fallback"
                    name={stateText.fallback}
                    stroke={COLORS.fallback}
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    dot={false}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="energy"
                    dataKey="measured"
                    name={t('reports.expenditure.estimate', 'Estimated burn')}
                    stroke={COLORS.measured}
                    strokeWidth={2.5}
                    dot={<StateDot />}
                    activeDot={{ r: 4 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <div
              className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
              data-testid="expenditure-legend"
            >
              <span className="flex items-center gap-1">
                <span
                  className="inline-block h-0.5 w-4"
                  style={{ backgroundColor: COLORS.measured }}
                />
                {stateText.measured}
              </span>
              {statesPresent.has('learning') && (
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full border-2 bg-background"
                    style={{ borderColor: COLORS.learning }}
                  />
                  {stateText.learning}
                </span>
              )}
              {statesPresent.has('held') && (
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: COLORS.held }}
                  />
                  {stateText.held}
                </span>
              )}
              {statesPresent.has('fading') && (
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: COLORS.fading }}
                  />
                  {stateText.fading}
                </span>
              )}
              {statesPresent.has('fallback') && (
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block w-4 border-t-2 border-dashed"
                    style={{ borderColor: COLORS.fallback }}
                  />
                  {stateText.fallback}
                </span>
              )}
              {anyClamped && (
                <span className="flex items-center gap-1">
                  <span
                    className="inline-block h-3 w-3 rounded-full border"
                    style={{ borderColor: COLORS.clamped }}
                  />
                  {t('reports.expenditure.cappedLegend', {
                    defaultValue:
                      'Held within {{value}} {{unit}} of the formula',
                    value: clampBound,
                    unit: energyUnitText,
                  })}
                </span>
              )}
            </div>

            <p className="text-xs text-muted-foreground">
              {data?.granularity === 'weekly'
                ? t(
                    'reports.expenditure.weeklyNote',
                    'One point a week for a range this long. The estimate cannot change much faster than that. It is worked out again each time from your logs and the calorie settings you had then, so fixing an old entry redraws the past.'
                  )
                : t(
                    'reports.expenditure.dailyNote',
                    'Each day is worked out again from your logs and the calorie settings you had then, so fixing an old entry redraws the past.'
                  )}
            </p>
          </CardContent>
        </Card>
      )}
    </ZoomableChart>
  );
}
