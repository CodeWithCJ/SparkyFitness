import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import {
  buildMonthGrid,
  calendarItemsByDay,
  customProgramId,
  dayMarks,
  todayInZone,
  type CompletedItem,
  type DayMark,
  type PlannedItem,
} from '@workspace/shared';
import MonthCalendar, { type DayCellRender } from '@/components/MonthCalendar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useCustomRunPrograms } from '@/hooks/Exercises/useRunProgram';
import { useTrainingCalendar } from '@/hooks/Reports/useReports';
import { useTrainingTips } from '@/hooks/Reports/useTrainingTips';
import { formatDayLabel, programName, weekdayLabel } from '@/utils/runPrograms';
import BetterWeek from './BetterWeek';
import {
  MARK_COLORS,
  conflictText,
  markStatusLabel,
  sportGroupLabel,
} from '@/utils/trainingCalendar';

/** Most dots drawn on a day; its text always names every session. */
const MAX_DOTS = 3;
const EMPTY_DAY = { planned: [], completed: [] };

/**
 * Runs and lifting on one calendar: what is planned, what was done, and the
 * days that work against each other. A delegate sees the lifting plans only,
 * since the run program is personal.
 */
const TrainingCalendar = () => {
  const { t } = useTranslation();
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  const { timezone, firstDayOfWeek, distanceUnit, convertDistance } =
    usePreferences();
  const locale = t('i18n.locale', 'en-US');
  const today = todayInZone(timezone);
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [selected, setSelected] = useState(today);

  // The detail panel must stay on a day the loaded range covers, so a new
  // month selects today when it is in it and the 1st otherwise.
  const changeMonth = (next: string) => {
    setMonth(next);
    setSelected(today.startsWith(next) ? today : `${next}-01`);
  };

  const range = useMemo(() => {
    const [year, m] = month.split('-').map(Number) as [number, number];
    return buildMonthGrid(year, m, firstDayOfWeek);
  }, [month, firstDayOfWeek]);
  const { data, isLoading, isError, refetch } = useTrainingCalendar(
    range.gridStart,
    range.gridEnd,
    activeUserId
  );
  const { programs: customPrograms } = useCustomRunPrograms(!isActingOnBehalf);
  const { tips, dismissTip, restoreTips, hasHidden } = useTrainingTips(
    data?.conflicts
  );
  const days = useMemo(() => calendarItemsByDay(data), [data]);

  const plannedTitle = (item: PlannedItem): string => {
    if (item.programId === null) {
      return (
        item.label ?? t('trainingCalendar.workoutPlanFallback', 'Workout plan')
      );
    }
    const own = customPrograms.find(
      (p) => customProgramId(p.id) === item.programId
    );
    return t(
      'trainingCalendar.programWorkout',
      '{{name}} · workout {{number}}',
      {
        name: own?.name ?? programName(t, item.programId),
        number: item.workoutNumber ?? 1,
      }
    );
  };
  const minutesText = (minutes: number) =>
    t('trainingCalendar.minutes', '{{minutes}} min', {
      minutes: Math.round(minutes),
    });
  const completedDetail = (item: CompletedItem) =>
    [
      sportGroupLabel(t, item.sport),
      item.minutes > 0 ? minutesText(item.minutes) : null,
      item.distanceKm
        ? `${convertDistance(
            item.distanceKm,
            'km',
            distanceUnit
          ).toLocaleString(locale, { maximumFractionDigits: 1 })} ${
            distanceUnit === 'miles'
              ? t('trainingCalendar.miles', 'mi')
              : t('trainingCalendar.km', 'km')
          }`
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const markText = (mark: DayMark) =>
    `${sportGroupLabel(t, mark.sport)}, ${markStatusLabel(t, mark.status)}`;

  const renderDay = (day: string): DayCellRender => {
    const marks = dayMarks(days.get(day) ?? EMPTY_DAY);
    const dayTips = tips.filter((tip) => tip.day === day);
    const lines = [
      ...marks.map(markText),
      ...dayTips.map((tip) => conflictText(t, tip, locale).title),
    ];
    return {
      title: lines.join('\n') || undefined,
      ariaLabel: [formatDayLabel(day, locale, 'long'), ...lines].join('; '),
      content: (
        <>
          <span className="absolute bottom-1 flex gap-0.5" aria-hidden>
            {marks.slice(0, MAX_DOTS).map((mark) => (
              <span
                key={mark.key}
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: MARK_COLORS[mark.status] }}
              />
            ))}
          </span>
          {dayTips.length > 0 ? (
            <AlertTriangle
              aria-hidden
              data-testid={`calendar-tip-${day}`}
              className={`absolute -right-0.5 -top-0.5 h-3.5 w-3.5 ${
                dayTips.some((tip) => tip.level === 'warning')
                  ? 'text-amber-500'
                  : 'text-muted-foreground'
              }`}
            />
          ) : null}
        </>
      ),
    };
  };

  const detail = days.get(selected) ?? EMPTY_DAY;
  const selectedTips = tips.filter((tip) => tip.days.includes(selected));
  const nothing = detail.planned.length === 0 && detail.completed.length === 0;

  return (
    <div className="space-y-6">
      <Link
        to="/exercises"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        {t('trainingCalendar.back', 'Exercises')}
      </Link>
      <div>
        <h1 className="text-2xl font-bold">
          {t('trainingCalendar.title', 'Training calendar')}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t(
            'trainingCalendar.intro',
            'Your training program and workout plans on one calendar, next to what you did.'
          )}
        </p>
      </div>

      {isError ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
            {t(
              'trainingCalendar.loadFailed',
              'Could not load your training calendar.'
            )}
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t('trainingCalendar.retry', 'Try again')}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {isActingOnBehalf ? null : <BetterWeek hasTips={tips.length > 0} />}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <MonthCalendar
          month={month}
          onMonthChange={changeMonth}
          weekdayLabels={Array.from({ length: 7 }, (_, i) =>
            weekdayLabel((firstDayOfWeek + i) % 7, locale)
          )}
          selectedDate={selected}
          onDayClick={setSelected}
          renderDay={renderDay}
          monthLabelLocale={locale}
          legend={(
            ['done', 'partial', 'missed', 'upcoming', 'extra'] as const
          ).map((status) => ({
            label: markStatusLabel(t, status),
            color: MARK_COLORS[status],
          }))}
        />

        <Card data-testid="training-day-detail">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg">
              {formatDayLabel(selected, locale, 'long')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <p className="text-sm text-muted-foreground">
                {t('common.loading', 'Loading...')}
              </p>
            ) : nothing && !isError ? (
              <p className="text-sm text-muted-foreground">
                {t('trainingCalendar.nothing', 'Nothing planned or logged.')}
              </p>
            ) : null}
            {detail.planned.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div>
                  <p className="text-sm font-medium">{plannedTitle(item)}</p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      sportGroupLabel(t, item.sport),
                      item.plannedMinutes
                        ? minutesText(item.plannedMinutes)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <Badge variant="outline" className="gap-1.5">
                  <span
                    aria-hidden
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: MARK_COLORS[item.status] }}
                  />
                  {markStatusLabel(t, item.status)}
                </Badge>
              </div>
            ))}
            {selectedTips.map((tip) => {
              const text = conflictText(t, tip, locale);
              return (
                <div
                  key={`${tip.kind}-${tip.day}`}
                  className="flex gap-3 rounded-lg bg-muted p-3"
                  data-testid={`training-tip-${tip.kind}`}
                >
                  <AlertTriangle
                    aria-hidden
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      tip.level === 'warning'
                        ? 'text-amber-500'
                        : 'text-muted-foreground'
                    }`}
                  />
                  <div>
                    <p className="text-sm font-medium">{text.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {text.detail}
                    </p>
                    <Button
                      variant="link"
                      size="sm"
                      className="h-auto p-0 pt-1 text-xs"
                      onClick={() => dismissTip(tip.kind)}
                    >
                      {t(
                        'trainingCalendar.tips.dismiss',
                        'Hide tips like this'
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
            {detail.completed.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase text-muted-foreground">
                  {t('trainingCalendar.completed', 'Completed')}
                </p>
                {detail.completed.map((item) => (
                  <div key={item.id}>
                    <p className="text-sm font-medium">
                      {item.name ?? sportGroupLabel(t, item.sport)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {completedDetail(item)}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
            {hasHidden ? (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={restoreTips}
              >
                {t('trainingCalendar.tips.restore', 'Show hidden tips')}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default TrainingCalendar;
