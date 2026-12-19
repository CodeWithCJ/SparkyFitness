import { useState } from 'react';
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
import { useDailyScoresRange } from '@/hooks/Reports/useReports';
import { usePreferences } from '@/contexts/PreferencesContext';
import { cn } from '@/lib/utils';
import { SCORE_TONES, type ScoreTone } from './dailyScoreCopy';

type TrendRange = 7 | 30;

const RANGES: TrendRange[] = [7, 30];

interface DailyScoresTrendProps {
  tone: ScoreTone;
  /** The last day shown: the day the dialog was opened on. */
  end: string;
  userId?: string | null;
}

/**
 * One score over the last 7 or 30 days, ending on the dialog's day. A day with
 * no score is a gap, never a 0; each scored day gets a dot so a day between two
 * gaps still shows.
 */
const DailyScoresTrend = ({ tone, end, userId }: DailyScoresTrendProps) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const [range, setRange] = useState<TrendRange>(7);
  const { data, isLoading, isError } = useDailyScoresRange(end, range, userId);
  const color = SCORE_TONES[tone].ring;
  const toneLabel = {
    recovery: t('dailyScores.recovery', 'Recovery'),
    strain: t('dailyScores.strain', 'Strain'),
    sleep: t('dailyScores.sleep', 'Sleep'),
  }[tone];

  const points = (data?.days ?? []).map((day) => ({
    date: day.date,
    score: day[tone].score === null ? null : Math.round(day[tone].score),
  }));
  const hasScore = points.some((point) => point.score !== null);

  const message = isLoading
    ? t('common.loading', 'Loading...')
    : isError
      ? t('dailyScores.trend.loadFailed', 'Could not load your score history.')
      : !hasScore
        ? t('dailyScores.trend.empty', 'No scores for this period yet.')
        : null;

  return (
    <section
      className="rounded-xl border bg-card p-4"
      data-testid="daily-scores-trend"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">
          {t('dailyScores.trend.title', 'History')}
        </h3>
        <div
          className="inline-flex rounded-md border p-0.5"
          role="group"
          aria-label={t('dailyScores.trend.rangeLabel', 'Days shown')}
        >
          {RANGES.map((days) => (
            <button
              key={days}
              type="button"
              aria-pressed={range === days}
              onClick={() => setRange(days)}
              className={cn(
                'rounded px-2 py-0.5 text-xs font-medium',
                range === days
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {days === 7
                ? t('dailyScores.trend.sevenDays', '7 days')
                : t('dailyScores.trend.thirtyDays', '30 days')}
            </button>
          ))}
        </div>
      </div>
      {message ? (
        <p className="flex h-40 items-center justify-center text-sm text-muted-foreground">
          {message}
        </p>
      ) : (
        <div className="h-40" data-testid="daily-scores-trend-chart">
          <ResponsiveContainer width="100%" height="100%" debounce={100}>
            <LineChart
              data={points}
              margin={{ top: 8, right: 8, bottom: 0, left: -20 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(day: string) => formatDate(day)}
                tick={{ fontSize: 11 }}
                minTickGap={16}
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tick={{ fontSize: 11 }}
              />
              <Tooltip
                labelFormatter={(day) => formatDate(String(day))}
                formatter={(value) => [
                  value ?? t('dailyScores.noData', 'No data'),
                  toneLabel,
                ]}
              />
              <Line
                type="linear"
                dataKey="score"
                stroke={color}
                strokeWidth={2}
                dot={{ r: 3, fill: color, stroke: color }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};

export default DailyScoresTrend;
