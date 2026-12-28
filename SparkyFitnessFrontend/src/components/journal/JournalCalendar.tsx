import { useTranslation } from 'react-i18next';
import {
  addDays,
  addMonths,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { JournalEntryResponse } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { dayToDate, todayDayString } from './journalConfig';

interface JournalCalendarProps {
  entries: JournalEntryResponse[];
  /** Any day in the shown month (YYYY-MM-DD). */
  month: string;
  selectedDate: string;
  onMonthChange: (month: string) => void;
  onSelectDate: (day: string) => void;
}

export function JournalCalendar({
  entries,
  month,
  selectedDate,
  onMonthChange,
  onSelectDate,
}: JournalCalendarProps) {
  const { t } = useTranslation();
  const monthDate = dayToDate(month);
  const first = startOfWeek(startOfMonth(monthDate), { weekStartsOn: 1 });
  const today = todayDayString();
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.is_draft) continue;
    counts.set(entry.entry_date, (counts.get(entry.entry_date) ?? 0) + 1);
  }

  const weekdays = [
    t('journal.calendar.weekdays.mon', 'M'),
    t('journal.calendar.weekdays.tue', 'T'),
    t('journal.calendar.weekdays.wed', 'W'),
    t('journal.calendar.weekdays.thu', 'T'),
    t('journal.calendar.weekdays.fri', 'F'),
    t('journal.calendar.weekdays.sat', 'S'),
    t('journal.calendar.weekdays.sun', 'S'),
  ];

  return (
    <section
      aria-label={t('journal.calendar.title', 'Journal calendar')}
      className="rounded-xl border bg-card p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-serif text-lg font-semibold">
          {format(monthDate, 'MMMM yyyy')}
        </h3>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label={t('journal.calendar.previousMonth', 'Previous month')}
            onClick={() =>
              onMonthChange(format(addMonths(monthDate, -1), 'yyyy-MM-dd'))
            }
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label={t('journal.calendar.nextMonth', 'Next month')}
            onClick={() =>
              onMonthChange(format(addMonths(monthDate, 1), 'yyyy-MM-dd'))
            }
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {weekdays.map((day, index) => (
          <span
            key={`${day}-${index}`}
            className="py-1 text-[10px] font-medium text-muted-foreground"
            aria-hidden
          >
            {day}
          </span>
        ))}
        {Array.from({ length: 42 }, (_, index) => {
          const date = addDays(first, index);
          const key = format(date, 'yyyy-MM-dd');
          const count = counts.get(key) ?? 0;
          const inMonth = isSameMonth(date, monthDate);
          const isToday = key === today;
          const isSelected = selectedDate === key;
          const label =
            format(date, 'MMMM d, yyyy') +
            (count
              ? `, ${count === 1 ? t('journal.entryCountOne', '1 entry') : t('journal.entryCountMany', '{{count}} entries', { count })}`
              : '');
          return (
            <button
              key={key}
              type="button"
              aria-label={label}
              aria-pressed={isSelected}
              onClick={() => onSelectDate(key)}
              className={cn(
                'mx-auto flex h-8 w-8 items-center justify-center rounded-md text-xs transition-colors sm:h-9 sm:w-9',
                !inMonth && 'text-muted-foreground/40',
                inMonth && 'text-foreground hover:bg-muted',
                count > 0 &&
                  'bg-[#DCE8D3] font-medium text-[#24402F] hover:bg-[#D2E1C7] dark:bg-[#263B2E] dark:text-[#CFE2D5] dark:hover:bg-[#30493A]',
                isToday && 'ring-1 ring-[#2F4A3C] dark:ring-[#8FB09C]',
                isSelected &&
                  'bg-[#1C3A2D] font-semibold text-[#F7F2E8] hover:bg-[#1C3A2D] dark:bg-[#8FB09C] dark:text-[#14261D] dark:hover:bg-[#8FB09C]'
              )}
            >
              {format(date, 'd')}
            </button>
          );
        })}
      </div>
    </section>
  );
}
