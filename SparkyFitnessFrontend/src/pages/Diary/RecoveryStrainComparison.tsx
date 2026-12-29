import { recoveryStrainTrend } from '@workspace/shared';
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
import { usePreferences } from '@/contexts/PreferencesContext';
import { useDailyScoresRange } from '@/hooks/Reports/useReports';
import { SCORE_TONES } from './dailyScoreCopy';
import RecoveryDailyValues from './RecoveryDailyValues';

type Props = {
  end: string;
  range: 7 | 30;
  userId: string;
  recovery: readonly {
    day: string;
    score: number | null;
    stateLabel: string;
  }[];
};

export default function RecoveryStrainComparison({
  end,
  range,
  userId,
  recovery,
}: Props) {
  const { t, i18n } = useTranslation();
  const { formatDate } = usePreferences();
  const { data, isLoading, isError } = useDailyScoresRange(end, range, userId);
  const points = recoveryStrainTrend(recovery, data?.days ?? []);
  const hasRecovery = points.some(({ recovery }) => recovery != null);
  const hasStrain = points.some(({ strain }) => strain != null);
  const statesByDay = new Map(
    recovery
      .filter(({ score }) => score != null)
      .map(({ day, stateLabel }) => [day, stateLabel])
  );
  const series = [
    {
      key: 'recovery',
      label: t('dailyScores.morningRecovery.title', 'Morning recovery'),
      stroke: SCORE_TONES.recovery.highlight,
      dash: undefined,
    },
    {
      key: 'strain',
      label: t('dailyScores.strainComparison.dailyStrain', 'Daily Strain'),
      stroke: SCORE_TONES.strain.highlight,
      dash: '5 3',
    },
  ] as const;
  const visibleSeries = series.filter(({ key }) =>
    key === 'recovery' ? hasRecovery : hasStrain
  );
  const title = t(
    'dailyScores.strainComparison.title',
    'Morning recovery and daily Strain'
  );
  const shortDate = new Intl.DateTimeFormat(i18n?.language, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

  const strainStatus = isError ? (
    <p role="alert" className="text-sm text-muted-foreground">
      {data
        ? t(
            'dailyScores.strainComparison.refreshFailed',
            'Could not refresh daily Strain.'
          )
        : t(
            'dailyScores.strainComparison.loadFailed',
            'Could not load daily Strain.'
          )}
    </p>
  ) : isLoading ? (
    <p role="status" className="text-sm text-muted-foreground">
      {t('dailyScores.strainComparison.loading', 'Loading daily Strain…')}
    </p>
  ) : null;
  if (!visibleSeries.length) {
    return (
      strainStatus ?? (
        <p className="text-sm text-muted-foreground">
          {t('dailyScores.trend.empty', 'No scores for this period yet.')}
        </p>
      )
    );
  }

  return (
    <section
      aria-label={title}
      className="space-y-2 rounded-xl border bg-card p-3"
    >
      <h4 className="text-sm font-semibold">{title}</h4>
      {strainStatus}
      {hasRecovery && hasStrain ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'dailyScores.strainComparison.scale',
            'Both scores use a 0–100 scale and are calculated separately.'
          )}
        </p>
      ) : !hasRecovery ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'dailyScores.strainComparison.noRecovery',
            'No morning recovery scores for this period.'
          )}
        </p>
      ) : data && !strainStatus ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'dailyScores.strainComparison.noStrain',
            'No daily Strain scores for this period.'
          )}
        </p>
      ) : null}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {visibleSeries.map(({ key, label, stroke, dash }) => (
          <li key={key} className="flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line
                x1="0"
                y1="4"
                x2="20"
                y2="4"
                stroke={stroke}
                strokeWidth={2}
                strokeDasharray={dash}
              />
            </svg>
            {label}
          </li>
        ))}
      </ul>
      <div className="h-44 min-w-0 sm:h-52">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            aria-label={title}
            data={points}
            margin={{ top: 8, right: 12 }}
          >
            <CartesianGrid
              vertical={false}
              stroke="hsl(var(--border))"
              strokeDasharray="3 4"
            />
            <XAxis
              dataKey="day"
              tickFormatter={(day: string) => shortDate.format(new Date(day))}
              minTickGap={24}
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              width={32}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
            />
            <Tooltip
              itemStyle={{ color: 'hsl(var(--popover-foreground))' }}
              labelFormatter={(day) => {
                const date = formatDate(String(day));
                const state = statesByDay.get(String(day));
                return state ? `${date} · ${state}` : date;
              }}
              contentStyle={{
                backgroundColor: 'hsl(var(--popover))',
                borderColor: 'hsl(var(--border))',
                color: 'hsl(var(--popover-foreground))',
                borderRadius: 'var(--radius)',
                fontSize: 12,
              }}
            />
            {visibleSeries.map(({ key, label, stroke, dash }) => (
              <Line
                key={key}
                dataKey={key}
                name={label}
                stroke={stroke}
                strokeWidth={2}
                strokeDasharray={dash}
                dot={{ r: 2.5, fill: stroke, strokeWidth: 0 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <RecoveryDailyValues
        title={title}
        points={points.map((point) => ({
          ...point,
          stateLabel: statesByDay.get(point.day),
        }))}
        showRecovery={hasRecovery}
        showStrain={hasStrain}
      />
    </section>
  );
}
