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
  useSheetHardwareBack,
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
  const markedDayComponent = useMarkedDayComponent({
    markedDates,
    textPrimary,
    textMuted,
    accentPrimary,
  });

  // The picker resets its grid to the selection when any of these props
  // changes. Keep them stable while browsing, even if the parent rerenders.
  const selected = useMemo(() => dayToPickerDate(selectedDate), [selectedDate]);
  const min = useMemo(
    () => (minDate ? dayToPickerDate(minDate) : undefined),
    [minDate]
  );
  const max = useMemo(
    () => (maxDate ? dayToPickerDate(maxDate) : undefined),
    [maxDate]
  );
  const onSelectRef = useRef(onSelectDate);
  useLayoutEffect(() => {
    onSelectRef.current = onSelectDate;
  }, [onSelectDate]);
  const handleChange = useCallback(({ date }: { date: DateType }) => {
    if (!date) return;
    onSelectRef.current(
      toLocalDateString(new Date(date as string | number | Date))
    );
  }, []);

  const [visible, setVisible] = useState(selected);
  const [pickerView, setPickerView] = useState<PickerView>('day');
  const showingDays = pickerView === 'day';

  // The picker clamps its shortcut selection to the allowed range. Use the
  // same value if it returns to days without a change callback. A year
  // shortcut changes only the year, keeping the month the user browsed to.
  const shortcutDate =
    min && visible < min ? min : max && visible > max ? max : visible;
  const year = (showingDays ? visible : shortcutDate).getFullYear();
  const month = (pickerView === 'month' ? shortcutDate : visible).getMonth();

  const showDays = (targetYear: number, targetMonth: number) => {
    setVisible(new Date(targetYear, targetMonth, 1));
    setPickerView('day');
  };
  const shiftVisible = (delta: number) => {
    showDays(year, month + (showingDays ? delta : 12 * delta));
  };

  const prevLabel = showingDays
    ? t('cycleCalendar.previousMonth', { defaultValue: 'Previous month' })
    : t('cycleCalendar.previousYear', { defaultValue: 'Previous year' });
  const nextLabel = showingDays
    ? t('cycleCalendar.nextMonth', { defaultValue: 'Next month' })
    : t('cycleCalendar.nextYear', { defaultValue: 'Next year' });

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
              {monthLabels[month] ?? ''}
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
              {year}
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
        date={showingDays ? selected : shortcutDate}
        onChange={handleChange}
        // Setting either control makes the picker switch to the day grid.
        month={showingDays ? month : undefined}
        year={showingDays ? year : undefined}
        onMonthChange={(value) => showDays(year, value)}
        onYearChange={(value) => showDays(value, month)}
        initialView={pickerView}
        minDate={min}
        maxDate={max}
        hideHeader
        locale={presentation.locale}
        firstDayOfWeek={presentation.firstDayOfWeek}
        // The picker reads initialView only when it mounts.
        key={`calendar-${presentation.locale}-${presentation.firstDayOfWeek}-${month}-${year}-${pickerView}-${minDate}-${maxDate}`}
        components={{
          ...markedDayComponent,
          Weekday: (weekday) => (
            <View style={{ minWidth: 30 }}>
              {weekday.index === 0 && !showingDays && (
                <DayGridShown onShow={() => showDays(year, month)} />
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
          selected: { backgroundColor: accentPrimary },
          selected_label: { color: '#FFFFFF' },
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
    const [isOpen, setIsOpen] = useState(false);
    const dismissSheet = useCallback(() => {
      bottomSheetRef.current?.dismiss();
    }, []);
    // Back closes the calendar instead of the screen under it.
    useSheetHardwareBack(isOpen, dismissSheet);
    const handleAnimate = useCallback((_fromIndex: number, toIndex: number) => {
      if (toIndex >= 0) setIsOpen(true);
    }, []);
    const handleSheetChange = useCallback((index: number) => {
      if (index >= 0) setIsOpen(true);
    }, []);
    const handleDismiss = useCallback(() => setIsOpen(false), []);

    useImperativeHandle(ref, () => ({
      present: () => bottomSheetRef.current?.present(),
      dismiss: dismissSheet,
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
        onAnimate={handleAnimate}
        onChange={handleSheetChange}
        onDismiss={handleDismiss}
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
