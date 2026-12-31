import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  BOWEL_CONSISTENCIES,
  bowelCalendarDays,
  buildMonthGrid,
  todayInZone,
  type BowelConsistency,
  type BowelHistoryResponse,
} from '@workspace/shared';
import { BristolDrawing } from '@/components/bowel/BristolDrawing';
import { Button } from '@/components/ui/button';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useBowelHistory } from '@/hooks/CheckIn/useBowelTracking';
import { cn } from '@/lib/utils';
import { formatTimeOfDayString } from '@/utils/timeFormatters';

interface BowelCalendarProps {
  selectedDate: string;
  onDateChange: (day: string) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');

const DOT_CLASS: Record<BowelConsistency, string> = {
  typical: 'bg-emerald-500',
  hard: 'bg-amber-500',
  loose: 'bg-sky-500',
};
const UNTYPED_DOT = 'bg-slate-400';
/** More movements than this show as a count beside the dots. */
const MAX_DOTS = 4;

const MonthInsights = ({ history }: { history: BowelHistoryResponse }) => {
  const { timeFormat } = usePreferences();
  const hourText = (hour: number) =>
    formatTimeOfDayString(`${pad(hour)}:00`, timeFormat);
  const { t } = useTranslation();
  const { summary, usual_time: usual } = history;
  if (summary.logged_days === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('bowel.calendar.empty', 'Nothing logged this month.')}
      </p>
    );
  }
  const share = (count: number) =>
    summary.typed_movements
      ? `${Math.round((count / summary.typed_movements) * 100)}%`
      : '-';
  const stats = [
    {
      label: t('bowel.calendar.loggedDays', 'Days logged'),
      value: summary.logged_days,
    },
    {
      label: t('bowel.calendar.movements', 'Movements'),
      value: summary.movements,
    },
    {
      label: t('bowel.calendar.perDay', 'Per logged day'),
      value: summary.per_day?.toFixed(1) ?? '-',
    },
    {
      label: t('bowel.consistency.typical', 'Typical (3-4)'),
      value: share(summary.consistency.typical),
    },
    {
      label: t('bowel.consistency.hard', 'Hard (1-2)'),
      value: share(summary.consistency.hard),
    },
    {
      label: t('bowel.consistency.loose', 'Loose (5-7)'),
      value: share(summary.consistency.loose),
    },
    {
      label: t('bowel.calendar.noMovementDays', 'No-movement days'),
      value: summary.no_movement_days,
    },
    {
      label: t('bowel.calendar.usualTime', 'Usual time'),
      value: usual
        ? `${hourText(usual.start_hour)} - ${hourText(usual.end_hour)}`
        : '-',
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2">
      {stats.map((stat) => (
        <div key={stat.label} className="rounded-lg border bg-card p-3">
          <dt className="text-xs text-muted-foreground">{stat.label}</dt>
          <dd className="text-lg font-semibold tabular-nums">{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
};

/**
 * A month of bowel movements with what it adds up to. A day with nothing
 * logged is left blank: it is unknown, not a day without a movement.
 */
export default function BowelCalendar({
  selectedDate,
  onDateChange,
}: BowelCalendarProps) {
  const { t, i18n } = useTranslation();
  const [year, setYear] = useState(() => Number(selectedDate.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(selectedDate.slice(5, 7)));
  const monthKey = `${year}-${pad(month)}`;
  // Monday first; the grid's days from the neighbouring months stay empty.
  const grid = buildMonthGrid(year, month, 1).days;
  const inMonth = grid.filter((date) => date.startsWith(monthKey));
  const { timezone } = usePreferences();
  const today = todayInZone(timezone);
  const { data: history, isError } = useBowelHistory(
    inMonth[0] ?? '',
    inMonth[inMonth.length - 1] ?? ''
  );
  const marks = bowelCalendarDays(history?.entries ?? []);
  const days = new Map(history?.days.map((day) => [day.date, day]));

  const groupLabels: Record<BowelConsistency, string> = {
    hard: t('bowel.consistency.hard', 'Hard (1-2)'),
    typical: t('bowel.consistency.typical', 'Typical (3-4)'),
    loose: t('bowel.consistency.loose', 'Loose (5-7)'),
  };
  const untypedLabel = t('bowel.calendar.noType', 'No type');
  const noMovementLabel = t('bowel.stats.noMovement', 'No movement');

  const shift = (delta: number) => {
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    setYear(next.getUTCFullYear());
    setMonth(next.getUTCMonth() + 1);
  };
  const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString(i18n.language, { ...options, timeZone: 'UTC' });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section
        aria-label={t('bowel.calendar.title', 'Bowel calendar')}
        className="rounded-xl border bg-card p-4"
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-serif text-lg font-semibold">
            {format(new Date(Date.UTC(year, month - 1, 1)), {
              month: 'long',
              year: 'numeric',
            })}
          </h3>
          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={t('bowel.calendar.previous', 'Previous month')}
              onClick={() => shift(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={t('bowel.calendar.next', 'Next month')}
              onClick={() => shift(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {isError && (
          <p className="mb-2 text-sm text-destructive">
            {t('bowel.calendar.error', 'Could not load this month.')}
          </p>
        )}
        <div className="grid grid-cols-7 gap-1 text-center">
          {Array.from({ length: 7 }, (_, i) => (
            <span
              key={i}
              aria-hidden
              className="py-1 text-[10px] font-medium text-muted-foreground"
            >
              {/* 1 January 2024 was a Monday. */}
              {format(new Date(Date.UTC(2024, 0, 1 + i)), {
                weekday: 'narrow',
              })}
            </span>
          ))}
          {grid.map((date) => {
            const inMonth = date.startsWith(monthKey);
            const mark = inMonth ? marks.get(date) : undefined;
            const marked = inMonth && days.get(date)?.no_movement === true;
            const logged = mark !== undefined || marked;
            const selected = date === selectedDate;
            const several = (mark?.groups.length ?? 0) > 1;
            return (
              <button
                key={date}
                type="button"
                onClick={() => onDateChange(date)}
                aria-label={[
                  date,
                  marked ? noMovementLabel : null,
                  ...(mark?.groups.map((group) =>
                    group ? groupLabels[group] : untypedLabel
                  ) ?? []),
                ]
                  .filter(Boolean)
                  .join(', ')}
                aria-pressed={selected}
                className={cn(
                  'relative mx-auto flex h-10 w-full max-w-10 items-center justify-center rounded-md text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  inMonth
                    ? 'text-foreground hover:bg-muted'
                    : 'text-muted-foreground/40',
                  logged &&
                    'bg-[#DCE8D3] font-medium text-[#24402F] hover:bg-[#D2E1C7] dark:bg-[#263B2E] dark:text-[#CFE2D5] dark:hover:bg-[#30493A]',
                  date === today && 'ring-1 ring-[#2F4A3C] dark:ring-[#8FB09C]',
                  selected &&
                    (mark?.icon != null
                      ? 'ring-2 ring-[#1C3A2D] dark:ring-[#8FB09C]'
                      : 'bg-[#1C3A2D] font-semibold text-[#F7F2E8] hover:bg-[#1C3A2D] dark:bg-[#8FB09C] dark:text-[#14261D] dark:hover:bg-[#8FB09C]')
                )}
              >
                {mark?.icon != null ? (
                  <>
                    <span className="absolute left-1 top-0.5 text-[9px] leading-none">
                      {Number(date.slice(8))}
                    </span>
                    <BristolDrawing
                      type={mark.icon}
                      className={cn('h-6 w-8', several && '-mt-0.5')}
                    />
                  </>
                ) : (
                  Number(date.slice(8))
                )}
                {several && (
                  <span className="absolute bottom-0.5 flex items-center gap-0.5">
                    {mark?.groups.slice(0, MAX_DOTS).map((group, index) => (
                      <i
                        key={index}
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          group ? DOT_CLASS[group] : UNTYPED_DOT
                        )}
                      />
                    ))}
                    {(mark?.groups.length ?? 0) > MAX_DOTS && (
                      <span className="text-[9px] leading-none">+</span>
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="mt-3 space-y-1 text-[11px] text-muted-foreground">
          <p>
            {t(
              'bowel.calendar.legend',
              'The picture is the most unusual type of the day. Dots show a day with more than one movement.'
            )}
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {BOWEL_CONSISTENCIES.map((group) => (
              <span key={group} className="flex items-center gap-1">
                <i className={cn('h-2 w-2 rounded-full', DOT_CLASS[group])} />
                {groupLabels[group]}
              </span>
            ))}
          </div>
        </div>
      </section>
      {history && <MonthInsights history={history} />}
    </div>
  );
}
