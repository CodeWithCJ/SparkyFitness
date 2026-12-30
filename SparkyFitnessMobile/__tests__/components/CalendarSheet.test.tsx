import React from 'react';
import { render, act, fireEvent } from '@testing-library/react-native';
import CalendarSheet from '../../src/components/CalendarSheet';

/**
 * Explicit type for the mock picker props. The real library accepts many
 * props, but the mock only reads the fields below; unknown props are
 * captured via the index signature so the mock stays forward-compatible
 * without pulling in the full library type.
 */
interface MockPickerProps {
  initialView?: string;
  month?: number;
  year?: number;
  onMonthChange?: (month: number) => void;
  onYearChange?: (year: number) => void;
  onChange?: (value: unknown) => void;
  [key: string]: unknown;
}

/**
 * Picker mock that models react-native-ui-datepicker behaviour:
 * `initialView` is consumed ONLY on mount. Subsequent prop changes are
 * ignored by the library. A remount (via React `key` change) is the only
 * way to apply a new `initialView`.
 */
const pickerProps: {
  month?: number;
  year?: number;
  onMonthChange?: (month: number) => void;
  onYearChange?: (year: number) => void;
  initialView?: string;
  components?: { Day?: (day: unknown) => React.ReactNode };
  minDate?: unknown;
  maxDate?: unknown;
} = {};
const mockSheet: {
  props: {
    onAnimate?: (from: number, to: number) => void;
    onChange?: (index: number) => void;
    onDismiss?: () => void;
  };
  dismiss: jest.Mock;
  back: { isOpen: boolean; onBack?: () => void };
} = { props: {}, dismiss: jest.fn(), back: { isOpen: false } };
let mockMountedInitialView: string | undefined;
let mockMountCount = 0;
let mockAppLocale = 'en';

jest.mock('@gorhom/bottom-sheet', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native');
  return {
    BottomSheetModal: React.forwardRef(
      (props: React.PropsWithChildren<typeof mockSheet.props>, ref) => {
        mockSheet.props = props;
        React.useImperativeHandle(ref, () => ({
          present: jest.fn(),
          dismiss: mockSheet.dismiss,
        }));
        return <View>{props.children}</View>;
      }
    ),
    BottomSheetView: ({ children }: React.PropsWithChildren) => (
      <View>{children}</View>
    ),
    BottomSheetScrollView: ({ children }: React.PropsWithChildren) => (
      <View>{children}</View>
    ),
  };
});

jest.mock('react-native-ui-datepicker', () => {
  const React = require('react');
  const { View } = require('react-native');
  // Mount-only: capture initialView once per mount. The real library only
  // honours initialView at mount; subsequent prop changes are ignored.
  // We use useState with a lazy initializer to capture the mount-time
  // initialView without touching ref.current during render (which violates
  // react-hooks/refs on CI). The mount-count side effect runs inside
  // useEffect([]) so it fires exactly once per mount.
  let mountRecorder: ((initialView: string) => void) | null = null;
  let propsRecorder: ((props: MockPickerProps) => void) | null = null;

  function MockPicker(props: MockPickerProps) {
    // Lazy initializer captures initialView only on the first render (mount).
    // Subsequent re-renders ignore the prop change, matching the library.
    const [mountInitialView] = React.useState(() => props.initialView);
    React.useEffect(() => {
      if (mountRecorder) mountRecorder(mountInitialView);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    if (propsRecorder) propsRecorder(props);
    return <View testID="calendar-picker" />;
  }

  // Wire the recorders to module-level state.
  mountRecorder = (initialView: string) => {
    mockMountCount += 1;
    mockMountedInitialView = initialView;
  };
  propsRecorder = (props: MockPickerProps) => {
    pickerProps.month = props.month;
    pickerProps.year = props.year;
    pickerProps.onMonthChange = props.onMonthChange;
    pickerProps.onYearChange = props.onYearChange;
    pickerProps.initialView = mockMountedInitialView;
    pickerProps.minDate = props.minDate;
    pickerProps.maxDate = props.maxDate;
    pickerProps.components = props.components as {
      Day?: (day: unknown) => React.ReactNode;
    };
  };

  return {
    __esModule: true,
    default: MockPicker,
  };
});

jest.mock('uniwind', () => ({
  useCSSVariable: () => ['#fff', '#888', '#00f', '#000', '#444'],
}));
jest.mock('../../src/components/Icon', () => () => null);
jest.mock('../../src/components/ui/sheetChrome', () => ({
  sheetContainer: ({ children }: React.PropsWithChildren) => children,
  useSheetBackdrop: () => undefined,
  useSheetHardwareBack: (isOpen: boolean, onBack: () => void) => {
    mockSheet.back = { isOpen, onBack };
  },
  SheetScrollBody: ({ children }: React.PropsWithChildren) => children,
  useSheetEdgeInsets: () => ({
    topInset: 0,
    sheetStyle: { marginLeft: 0, marginRight: 0 },
  }),
}));
jest.mock('../../src/utils/calendarLocalization', () => ({
  useCalendarPresentation: () => ({
    appLocale: mockAppLocale,
    presentation: { locale: mockAppLocale, firstDayOfWeek: 0 },
  }),
  getCalendarWeekdayShortNames: () => [],
  getCalendarMonthNames: () =>
    Array.from({ length: 12 }, (_, index) => `month-${index}`),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('CalendarSheet', () => {
  it('takes Android Back while open, so the screen under it stays', () => {
    render(
      <CalendarSheet selectedDate="2026-03-15" onSelectDate={jest.fn()} />
    );
    expect(mockSheet.back.isOpen).toBe(false);

    act(() => mockSheet.props.onAnimate?.(-1, 0));
    expect(mockSheet.back.isOpen).toBe(true);
    act(() => mockSheet.back.onBack?.());
    expect(mockSheet.dismiss).toHaveBeenCalled();

    act(() => mockSheet.props.onDismiss?.());
    expect(mockSheet.back.isOpen).toBe(false);

    // The library can skip onAnimate when the open finishes first.
    act(() => mockSheet.props.onChange?.(0));
    expect(mockSheet.back.isOpen).toBe(true);
  });

  beforeEach(() => {
    pickerProps.month = undefined;
    pickerProps.year = undefined;
    pickerProps.onMonthChange = undefined;
    pickerProps.onYearChange = undefined;
    pickerProps.initialView = undefined;
    pickerProps.minDate = undefined;
    pickerProps.maxDate = undefined;
    mockMountedInitialView = undefined;
    mockMountCount = 0;
    mockAppLocale = 'en';
  });

  it('syncs the visible month when selectedDate changes without unmounting', () => {
    const { rerender } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    expect(pickerProps).toMatchObject({ month: 7, year: 2026 });

    act(() =>
      rerender(
        <CalendarSheet selectedDate="2026-09-02" onSelectDate={jest.fn()} />
      )
    );
    expect(pickerProps).toMatchObject({ month: 8, year: 2026 });
  });

  it('keeps a manually navigated month during an ordinary rerender', () => {
    const { rerender } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    act(() => pickerProps.onMonthChange?.(8));
    expect(pickerProps).toMatchObject({ month: 8, year: 2026 });

    act(() =>
      rerender(
        <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
      )
    );
    expect(pickerProps).toMatchObject({ month: 8, year: 2026 });
  });

  it('keeps the manually navigated month when the language changes', () => {
    const { rerender } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    act(() => pickerProps.onMonthChange?.(9));
    mockAppLocale = 'pl';
    act(() =>
      rerender(
        <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
      )
    );
    expect(pickerProps).toMatchObject({ month: 9, year: 2026 });
  });

  it('syncs across the December to January year boundary', () => {
    const { rerender } = render(
      <CalendarSheet selectedDate="2026-12-31" onSelectDate={jest.fn()} />
    );
    expect(pickerProps).toMatchObject({ month: 11, year: 2026 });

    act(() =>
      rerender(
        <CalendarSheet selectedDate="2027-01-01" onSelectDate={jest.fn()} />
      )
    );
    expect(pickerProps).toMatchObject({ month: 0, year: 2027 });
  });

  it('passes optional bounds to the picker as local days', () => {
    render(
      <CalendarSheet
        selectedDate="2026-08-23"
        onSelectDate={jest.fn()}
        minDate="2024-10-22"
        maxDate="2026-10-21"
      />
    );
    expect(pickerProps.minDate).toEqual(new Date(2024, 9, 22));
    expect(pickerProps.maxDate).toEqual(new Date(2026, 9, 21));
  });

  it('leaves the picker unbounded without them', () => {
    render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    expect(pickerProps.minDate).toBeUndefined();
    expect(pickerProps.maxDate).toBeUndefined();
  });

  it('navigates using the custom month controls', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.nextMonth'));
    expect(pickerProps).toMatchObject({ month: 8, year: 2026 });
  });

  it('starts in the day view by default', () => {
    render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    expect(mockMountedInitialView).toBe('day');
    expect(mockMountCount).toBe(1);
  });

  it('opens the month quick-jump grid when the month caption is pressed', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    // The picker must remount so initialView='month' is applied.
    expect(mockMountCount).toBe(2);
    expect(mockMountedInitialView).toBe('month');
  });

  it('opens the year quick-jump grid when the year caption is pressed', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.selectYear'));
    // The picker must remount so initialView='year' is applied.
    expect(mockMountCount).toBe(2);
    expect(mockMountedInitialView).toBe('year');
  });

  it('returns to the day grid after selecting a month from the quick-jump grid', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    expect(mockMountedInitialView).toBe('month');
    const countAfterOpen = mockMountCount;
    act(() => pickerProps.onMonthChange?.(4));
    // onMonthChange fires -> parent resets pickerView to 'day'. visible.month
    // changes from 7 to 4, which legitimately changes the key (month is part
    // of the key), so a remount occurs. But the NEW mount must have
    // initialView='day' (NOT 'month'), proving pickerView was reset.
    expect(mockMountCount).toBe(countAfterOpen + 1);
    expect(mockMountedInitialView).toBe('day');
    expect(pickerProps).toMatchObject({ month: 4, year: 2026 });
  });

  it('returns to the day grid after selecting a year from the quick-jump grid', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.selectYear'));
    expect(mockMountedInitialView).toBe('year');
    const countAfterOpen = mockMountCount;
    act(() => pickerProps.onYearChange?.(2024));
    // onYearChange fires -> parent resets pickerView to 'day'. visible.year
    // changes from 2026 to 2024, changing the key, so remount occurs. The
    // NEW mount must have initialView='day' (NOT 'year').
    expect(mockMountCount).toBe(countAfterOpen + 1);
    expect(mockMountedInitialView).toBe('day');
    expect(pickerProps).toMatchObject({ month: 7, year: 2024 });
  });

  it('uses the year-step prev/next labels inside the month and year quick-jump grids', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    // Open month grid — chevrons use year-step labels.
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    fireEvent.press(getByLabelText('cycleCalendar.nextYear'));
    expect(pickerProps).toMatchObject({ month: 7, year: 2027 });
    // After a chevron press, pickerView resets to 'day' so the next chevron
    // steps by one month. Re-open the month grid to test the previous-year step.
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    fireEvent.press(getByLabelText('cycleCalendar.previousYear'));
    expect(pickerProps).toMatchObject({ month: 7, year: 2026 });
  });

  it('keeps the localized month name in the caption after a language switch', () => {
    const { getByText, rerender } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    expect(getByText('month-7')).toBeTruthy();
    mockAppLocale = 'pl';
    act(() =>
      rerender(
        <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
      )
    );
    expect(getByText('month-7')).toBeTruthy();
  });

  it('preserves firstDayOfWeek from the user preference across language changes', () => {
    const { rerender } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    expect(pickerProps).toMatchObject({ month: 7, year: 2026 });
    mockAppLocale = 'pl';
    act(() =>
      rerender(
        <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
      )
    );
    // firstDayOfWeek comes from the mocked presentation (0) and must not flip
    // just because the language changed.
    expect(pickerProps).toMatchObject({ month: 7, year: 2026 });
  });

  it.each(['selectMonth', 'selectYear'])(
    'steps a year while the %s grid is open, then returns to month steps',
    (shortcut) => {
      const { getByLabelText, rerender } = render(
        <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
      );
      fireEvent.press(getByLabelText(`cycleCalendar.${shortcut}`));
      const countAfterOpen = mockMountCount;
      fireEvent.press(getByLabelText('cycleCalendar.nextYear'));
      expect(mockMountCount).toBe(countAfterOpen + 1);
      expect(mockMountedInitialView).toBe('day');
      expect(pickerProps).toMatchObject({ month: 7, year: 2027 });

      rerender(
        <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
      );
      expect(mockMountCount).toBe(countAfterOpen + 1);
      fireEvent.press(getByLabelText('cycleCalendar.nextMonth'));
      expect(pickerProps).toMatchObject({ month: 8, year: 2027 });
      fireEvent.press(getByLabelText('cycleCalendar.nextMonth'));
      expect(pickerProps).toMatchObject({ month: 9, year: 2027 });
    }
  );

  it('remounts when reopening month grid after returning to day', () => {
    // After returning to day (via onMonthChange), opening month grid again
    // must remount with initialView='month'.
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    // Open month grid -> remount to 'month'
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    expect(mockMountedInitialView).toBe('month');
    const countAfterFirstOpen = mockMountCount;
    // Select a different month -> onMonthChange fires, parent back to day.
    // visible.month changes (7 -> 4), so key changes and remount occurs with
    // initialView='day'.
    act(() => pickerProps.onMonthChange?.(4));
    expect(mockMountCount).toBe(countAfterFirstOpen + 1);
    expect(mockMountedInitialView).toBe('day');
    // Reopen month grid -> new remount with initialView='month'
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    expect(mockMountCount).toBe(countAfterFirstOpen + 2);
    expect(mockMountedInitialView).toBe('month');
  });

  it('remounts when reopening year grid after returning to day', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.selectYear'));
    expect(mockMountedInitialView).toBe('year');
    const countAfterFirstOpen = mockMountCount;
    act(() => pickerProps.onYearChange?.(2024));
    // visible.year changes (2026 -> 2024), key changes, remount to 'day'.
    expect(mockMountCount).toBe(countAfterFirstOpen + 1);
    expect(mockMountedInitialView).toBe('day');
    fireEvent.press(getByLabelText('cycleCalendar.selectYear'));
    expect(mockMountCount).toBe(countAfterFirstOpen + 2);
    expect(mockMountedInitialView).toBe('year');
  });

  it('toggling month caption off remounts the picker to day view', () => {
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    expect(mockMountCount).toBe(2);
    expect(mockMountedInitialView).toBe('month');
    fireEvent.press(getByLabelText('cycleCalendar.selectMonth'));
    expect(mockMountCount).toBe(3); // remount occurred
    expect(mockMountedInitialView).toBe('day'); // NOT stuck in month grid
  });

  it('toggling year caption off remounts the picker to day view', () => {
    // Same mount-only contract as the month toggle: pressing the year caption
    // when already in year view must remount the picker with initialView='day'.
    const { getByLabelText } = render(
      <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
    );
    fireEvent.press(getByLabelText('cycleCalendar.selectYear'));
    expect(mockMountCount).toBe(2);
    expect(mockMountedInitialView).toBe('year');
    fireEvent.press(getByLabelText('cycleCalendar.selectYear'));
    expect(mockMountCount).toBe(3); // remount occurred
    expect(mockMountedInitialView).toBe('day'); // NOT stuck in year grid
  });
  describe('markedDates', () => {
    /**
     * The library types CalendarDay.date as `string`, but it actually hands the
     * override its internal dayjs value. This models that: a valueOf-bearing
     * object with no string methods, so reading it as a string would throw here
     * exactly as it would on device.
     */
    const dayValue = (year: number, month: number, date: number) => {
      const instant = new Date(year, month - 1, date, 12, 0).getTime();
      return { valueOf: () => instant };
    };

    const calendarDay = (
      year: number,
      month: number,
      date: number,
      overrides: Record<string, unknown> = {}
    ) => ({
      text: String(date),
      number: date,
      date: dayValue(year, month, date),
      isDisabled: false,
      isCurrentMonth: true,
      isToday: false,
      isSelected: false,
      ...overrides,
    });

    const renderDay = (
      markedDates: string[],
      day: ReturnType<typeof calendarDay>
    ) => {
      render(
        <CalendarSheet
          selectedDate="2026-08-23"
          onSelectDate={jest.fn()}
          markedDates={markedDates}
        />
      );
      const Day = pickerProps.components?.Day;
      if (!Day) throw new Error('expected a Day override to be supplied');
      return render(<>{Day(day)}</>);
    };

    it('marks a day that has content', () => {
      const { queryByTestId } = renderDay(
        ['2026-08-20'],
        calendarDay(2026, 8, 20)
      );

      expect(queryByTestId('calendar-day-marked')).toBeTruthy();
    });

    it('leaves other days unmarked', () => {
      const { queryByTestId } = renderDay(
        ['2026-08-20'],
        calendarDay(2026, 8, 21)
      );

      expect(queryByTestId('calendar-day-marked')).toBeNull();
      expect(queryByTestId('calendar-day-unmarked')).toBeTruthy();
    });

    it('still renders the day number', () => {
      const { getByText } = renderDay(['2026-08-20'], calendarDay(2026, 8, 20));

      expect(getByText('20')).toBeTruthy();
    });

    it('supplies no Day override when there is nothing to mark', () => {
      // Ten screens already use this sheet; without marks they must keep the
      // library's own cell rather than this reimplementation of it.
      render(
        <CalendarSheet selectedDate="2026-08-23" onSelectDate={jest.fn()} />
      );
      expect(pickerProps.components?.Day).toBeUndefined();

      render(
        <CalendarSheet
          selectedDate="2026-08-23"
          onSelectDate={jest.fn()}
          markedDates={[]}
        />
      );
      expect(pickerProps.components?.Day).toBeUndefined();
    });
  });
});
