import * as React from 'react';
import { addDays, format, parseISO, subYears } from 'date-fns';
import { DateRange } from 'react-day-picker';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { CalendarIcon } from 'lucide-react';
import { usePreferences } from '@/contexts/PreferencesContext';

import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
const PRESETS = [
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.last7Days', 'Last 7 days');
    },
    days: 7,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.last14Days', 'Last 14 days');
    },
    days: 14,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.last30Days', 'Last 30 days');
    },
    days: 30,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.last90Days', 'Last 90 days');
    },
    days: 90,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.n6Months', '6 months');
    },
    days: 180,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.n1Year', '1 year');
    },
    days: 365,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.n2Years', '2 years');
    },
    years: 2,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.n3Years', '3 years');
    },
    years: 3,
  },
  {
    get label() {
      return i18n.t('ui.dateRangeWithPresets.n5Years', '5 years');
    },
    years: 5,
  },
];

interface Props {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  /** First day on record (YYYY-MM-DD). When given, an "All time" preset runs from it to today. */
  allTimeStart?: string | null;
}

export const DateRangePickerWithPresets = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  allTimeStart,
}: Props) => {
  const { t } = useTranslation();
  const { formatDate, formatDateInUserTimezone } = usePreferences();
  const [open, setOpen] = React.useState(false);
  const [activePreset, setActivePreset] = React.useState<string | null>(null);
  const [range, setRange] = React.useState<DateRange | undefined>({
    from: new Date(`${startDate}T00:00:00`),
    to: new Date(`${endDate}T00:00:00`),
  });
  const [currentMonth, setCurrentMonth] = React.useState<Date>(
    new Date(`${startDate}T00:00:00`)
  );

  // The calendar only reaches back ten years by default; keep an older first day
  // reachable, and an older selected start too (an "All time" range carried to a
  // tab that does not offer it).
  const earliestYear = Math.min(
    ...[allTimeStart, startDate]
      .filter((day): day is string => !!day)
      .map((day) => parseISO(day).getFullYear())
  );
  const reach = new Date().getFullYear() - earliestYear;
  const yearsRange = reach > 10 ? reach : allTimeStart ? 10 : undefined;

  const handleSelect = (newRange: DateRange | undefined) => {
    setRange(newRange);
    setActivePreset(null);
    if (newRange?.from)
      onStartDateChange(formatDateInUserTimezone(newRange.from, 'yyyy-MM-dd'));
    if (newRange?.to && newRange?.from && newRange.to > newRange.from) {
      onEndDateChange(formatDateInUserTimezone(newRange.to, 'yyyy-MM-dd'));
      setOpen(false);
    }
  };

  const applyPreset = (label: string, startFor: (end: Date) => Date) => {
    const today = formatDateInUserTimezone(new Date(), 'yyyy-MM-dd');
    const end = parseISO(today);
    const start = startFor(end);
    const newRange = { from: start, to: end };
    setRange(newRange);
    setActivePreset(label);
    setCurrentMonth(new Date(start.getFullYear(), start.getMonth(), 1));
    onStartDateChange(format(start, 'yyyy-MM-dd'));
    onEndDateChange(today);
    setOpen(false);
  };

  const handlePreset = (preset: (typeof PRESETS)[number]) =>
    applyPreset(preset.label, (end) =>
      preset.years !== undefined
        ? subYears(end, preset.years)
        : addDays(end, -preset.days)
    );

  const allTimeLabel = t('ui.dateRangeWithPresets.allTime', 'All time');
  const presetClass = (label: string) => `
                  text-left text-sm px-2.5 py-1.5 rounded-lg transition-colors w-full
                  ${
                    activePreset === label
                      ? 'bg-primary text-primary-foreground font-medium'
                      : 'text-foreground/80 hover:bg-accent hover:text-accent-foreground'
                  }
                `;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="gap-2 font-normal rounded-md px-4 text-sm h-9 border-border/60 hover:border-border transition-colors"
        >
          <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
          <span>
            {formatDate(startDate)}
            <span className="mx-1.5 text-muted-foreground">–</span>
            {formatDate(endDate)}
          </span>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        className="w-auto p-0 rounded-md shadow-lg border-border/60 overflow-hidden"
        align="end"
        sideOffset={8}
      >
        <div className="flex">
          {/* Presets sidebar */}
          <div className="flex max-h-[min(80vh,500px)] flex-col gap-0.5 overflow-y-auto p-2 border-r border-border/40 bg-muted/30 min-w-[130px]">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground px-2 pt-1 pb-2">
              {t('ui.dateRangeWithPresets.quickSelect', 'Quick select')}
            </p>
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                onClick={() => handlePreset(preset)}
                className={presetClass(preset.label)}
              >
                {preset.label}
              </button>
            ))}
            {allTimeStart && (
              <button
                onClick={() =>
                  applyPreset(allTimeLabel, (end) => {
                    const first = parseISO(allTimeStart);
                    return first < end ? first : end;
                  })
                }
                className={presetClass(allTimeLabel)}
              >
                {allTimeLabel}
              </button>
            )}
          </div>

          {/* Calendar */}
          <div className="">
            <Calendar
              mode="range"
              selected={range}
              captionLayout="dropdown"
              numberOfMonths={1}
              yearsRange={yearsRange}
              onSelect={handleSelect}
              month={currentMonth}
              onMonthChange={setCurrentMonth}
              fixedWeeks
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};
