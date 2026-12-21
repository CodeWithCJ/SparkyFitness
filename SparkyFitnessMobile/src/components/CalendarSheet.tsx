import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';
import DateTimePicker, { type DateType } from 'react-native-ui-datepicker';
import { useTranslation } from 'react-i18next';
import { dayToPickerDate } from '@workspace/shared';
import { toLocalDateString } from '../utils/dateUtils';
import Icon from './Icon';
import {
  sheetContainer,
  useSheetBackdrop,
  useSheetEdgeInsets,
  SheetScrollBody,
} from './ui/sheetChrome';
import { useMarkedDayComponent } from './calendarMarkedDays';
import {
  useCalendarPresentation,
  getCalendarWeekdayShortNames,
  getCalendarMonthNames,
} from '../utils/calendarLocalization';

export interface CalendarSheetRef {
  present: () => void;
  dismiss: () => void;
}

interface CalendarSheetProps {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  /**
   * Calendar days (YYYY-MM-DD) to flag with a dot, e.g. days that already have
   * a progress photo. Optional: without it the picker renders the library's own
   * day cell, so existing callers are untouched.
   */
  markedDates?: string[];
  /**
   * The first and last selectable days (YYYY-MM-DD); days outside are greyed
   * out. Optional: without them every day can be picked.
   */
  minDate?: string;
  maxDate?: string;
}

interface CalendarContentProps extends CalendarSheetProps {
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accentPrimary: string;
}

type PickerView = 'day' | 'month' | 'year';

// Reselecting the current month or year shows days without firing a change
// callback. Weekdays only mount in the day grid. Sync the header before the
// next tap so the arrows step by month as soon as the grid reappears.
function DayGridShown({ onShow }: { onShow: () => void }) {
  useLayoutEffect(onShow, [onShow]);
  return null;
}

/**
 * The keyed boundary is deliberately inside BottomSheetModal. A changed
 * selectedDate starts a fresh calendar view, while the sheet itself remains
 * mounted (and therefore does not dismiss or lose its lifecycle state).
 * Locale changes do not change this key, so manually navigated months survive
 * ordinary and language-driven rerenders.
 */
const CalendarContent = ({
  selectedDate,
  onSelectDate,
  textPrimary,
  textSecondary,
  textMuted,
  accentPrimary,
  markedDates,
  minDate,
  maxDate,
}: CalendarContentProps) => {
  const { appLocale, presentation } = useCalendarPresentation();
  const { t } = useTranslation();
  const weekdayLabels = useMemo(
    () => getCalendarWeekdayShortNames(appLocale),
    [appLocale]
  );
  const monthLabels = useMemo(
    () => getCalendarMonthNames(appLocale),
    [appLocale]
  );
  const { Day } = useMarkedDayComponent({
    markedDates,
    textPrimary,
    textMuted,
    accentPrimary,
  });

  const [initialYear, initialMonth] = selectedDate.split('-').map(Number);
  const [visible, setVisible] = useState({
    year: initialYear,
    month: initialMonth - 1,
  });
  const [pickerView, setPickerView] = useState<PickerView>('day');

  const shiftVisible = useCallback(
    (delta: number) => {
      setVisible((prev) => {
        const step = pickerView === 'day' ? delta : 12 * delta;
        const date = new Date(prev.year, prev.month + step, 1);
        return { year: date.getFullYear(), month: date.getMonth() };
      });
      setPickerView('day');
    },
    [pickerView]
  );

  // Picker 3.3.0 ignores January (month 0) on mount and can reset its grid
  // to the date prop on rerender. Anchor it in the visible month, but only
  // highlight the actual selection, including on days with a photo dot.
  const monthStart = new Date(visible.year, visible.month, 1);
  const showSelection =
    visible.year === initialYear && visible.month === initialMonth - 1;
  const pickerDate = showSelection ? dayToPickerDate(selectedDate) : monthStart;

  // Bounds also move the grid to the nearest allowed date. In a month
  // entirely outside them, disable every day without moving the grid.
  const min = minDate ? dayToPickerDate(minDate) : undefined;
  const max = maxDate ? dayToPickerDate(maxDate) : undefined;
  const disabledMonth =
    pickerView === 'day' &&
    ((min && min >= new Date(visible.year, visible.month + 1, 1)) ||
      (max && max < monthStart));

  const handleChange = useCallback(
    ({ date }: { date: DateType }) => {
      if (!date) return;
      onSelectDate(toLocalDateString(new Date(date as string | number | Date)));
    },
    [onSelectDate]
  );
  const handleMonthChange = useCallback((value: number) => {
    setVisible((prev) => {
      const date = new Date(prev.year, value, 1);
      return { year: date.getFullYear(), month: date.getMonth() };
    });
    setPickerView('day');
  }, []);
  const handleYearChange = useCallback((value: number) => {
    setVisible((prev) => {
      const date = new Date(value, prev.month, 1);
      return { year: date.getFullYear(), month: date.getMonth() };
    });
    setPickerView('day');
  }, []);

  const prevLabel =
    pickerView === 'month' || pickerView === 'year'
      ? t('cycleCalendar.previousYear', { defaultValue: 'Previous year' })
      : t('cycleCalendar.previousMonth', { defaultValue: 'Previous month' });
  const nextLabel =
    pickerView === 'month' || pickerView === 'year'
      ? t('cycleCalendar.nextYear', { defaultValue: 'Next year' })
      : t('cycleCalendar.nextMonth', { defaultValue: 'Next month' });

  return (
    <SheetScrollBody className="pb-safe-or-5 px-2">
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingVertical: 8,
        }}
      >
        <Pressable
          onPress={() => shiftVisible(-1)}
          hitSlop={12}
          accessibilityLabel={prevLabel}
        >
          <Icon name="chevron-back" size={18} color={textPrimary} />
        </Pressable>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable
            onPress={() =>
              setPickerView(pickerView === 'month' ? 'day' : 'month')
            }
            hitSlop={6}
            accessibilityLabel={t('cycleCalendar.selectMonth', {
              defaultValue: 'Select month',
            })}
          >
            <Text
              style={{
                color: textPrimary,
                fontSize: 16,
                fontWeight: '600',
                textTransform: 'capitalize',
              }}
            >
              {monthLabels[visible.month] ?? ''}
            </Text>
          </Pressable>
          <Text style={{ color: textPrimary, fontSize: 16, fontWeight: '600' }}>
            {' '}
          </Text>
          <Pressable
            onPress={() =>
              setPickerView(pickerView === 'year' ? 'day' : 'year')
            }
            hitSlop={6}
            accessibilityLabel={t('cycleCalendar.selectYear', {
              defaultValue: 'Select year',
            })}
          >
            <Text
              style={{ color: textPrimary, fontSize: 16, fontWeight: '600' }}
            >
              {visible.year}
            </Text>
          </Pressable>
        </View>
        <Pressable
          onPress={() => shiftVisible(1)}
          hitSlop={12}
          accessibilityLabel={nextLabel}
        >
          <Icon name="chevron-forward" size={18} color={textPrimary} />
        </Pressable>
      </View>
      <DateTimePicker
        mode="single"
        date={pickerDate}
        onChange={handleChange}
        // Setting either control makes the picker switch to the day grid.
        month={pickerView === 'day' ? visible.month : undefined}
        year={pickerView === 'day' ? visible.year : undefined}
        onMonthChange={handleMonthChange}
        onYearChange={handleYearChange}
        initialView={pickerView}
        minDate={disabledMonth ? undefined : min}
        maxDate={disabledMonth ? undefined : max}
        disabledDates={disabledMonth ? () => true : undefined}
        hideHeader
        locale={presentation.locale}
        firstDayOfWeek={presentation.firstDayOfWeek}
        // The picker reads initialView only when it mounts.
        key={`calendar-${presentation.locale}-${presentation.firstDayOfWeek}-${visible.month}-${visible.year}-${pickerView}`}
        components={{
          Day:
            Day &&
            ((day) =>
              Day({ ...day, isSelected: showSelection && day.isSelected })),
          Weekday: (weekday) => (
            <View style={{ minWidth: 30 }}>
              {weekday.index === 0 && pickerView !== 'day' && (
                <DayGridShown onShow={() => setPickerView('day')} />
              )}
              <Text
                style={{
                  color: textSecondary,
                  fontSize: 12,
                  textAlign: 'center',
                }}
              >
                {weekdayLabels[weekday.index] ?? weekday.name.short}
              </Text>
            </View>
          ),
          Month: (month) => (
            <View style={{ paddingVertical: 4, alignItems: 'center' }}>
              <Text style={{ color: textPrimary, fontSize: 14 }}>
                {monthLabels[month.index] ?? month.name.full}
              </Text>
            </View>
          ),
        }}
        styles={{
          ...(showSelection && {
            selected: { backgroundColor: accentPrimary },
            selected_label: { color: '#FFFFFF' },
          }),
          today: { borderColor: accentPrimary, borderWidth: 1 },
          day_label: { color: textPrimary },
          weekday_label: { color: textSecondary },
          month_selector_label: { color: textPrimary, fontWeight: '600' },
          year_selector_label: { color: textPrimary, fontWeight: '600' },
          disabled_label: { color: textMuted },
          month_label: { color: textPrimary },
          year_label: { color: textPrimary },
          selected_month: { backgroundColor: accentPrimary },
          selected_month_label: { color: '#FFFFFF' },
          selected_year: { backgroundColor: accentPrimary },
          selected_year_label: { color: '#FFFFFF' },
        }}
      />
    </SheetScrollBody>
  );
};

const CalendarSheet = React.forwardRef<CalendarSheetRef, CalendarSheetProps>(
  ({ selectedDate, onSelectDate, markedDates, minDate, maxDate }, ref) => {
    const bottomSheetRef = useRef<BottomSheetModal>(null);
    const { sheetStyle } = useSheetEdgeInsets();
    const [surfaceBg, textMuted, accentPrimary, textPrimary, textSecondary] =
      useCSSVariable([
        '--color-surface',
        '--color-text-muted',
        '--color-accent-primary',
        '--color-text-primary',
        '--color-text-secondary',
      ]) as [string, string, string, string, string];
    const renderBackdrop = useSheetBackdrop();

    useImperativeHandle(ref, () => ({
      present: () => bottomSheetRef.current?.present(),
      dismiss: () => bottomSheetRef.current?.dismiss(),
    }));
    useEffect(() => {
      const sheetRef = bottomSheetRef.current;
      return () => sheetRef?.dismiss();
    }, []);

    return (
      <BottomSheetModal
        ref={bottomSheetRef}
        style={sheetStyle}
        enableDynamicSizing
        enableContentPanningGesture={Platform.OS !== 'android'}
        backdropComponent={renderBackdrop}
        containerComponent={sheetContainer}
        backgroundStyle={{ backgroundColor: surfaceBg }}
        handleIndicatorStyle={{ backgroundColor: textMuted }}
      >
        <CalendarContent
          key={selectedDate}
          selectedDate={selectedDate}
          onSelectDate={(date) => {
            onSelectDate(date);
            bottomSheetRef.current?.dismiss();
          }}
          textPrimary={textPrimary}
          textSecondary={textSecondary}
          textMuted={textMuted}
          accentPrimary={accentPrimary}
          markedDates={markedDates}
          minDate={minDate}
          maxDate={maxDate}
        />
      </BottomSheetModal>
    );
  }
);

CalendarSheet.displayName = 'CalendarSheet';
export default CalendarSheet;
