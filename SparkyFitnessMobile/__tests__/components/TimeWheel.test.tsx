import React from 'react';
import { FlatList, ScrollView } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import TimeWheel, {
  HOUR12_MID_OFFSET,
  HOUR12_TOTAL,
  HOUR24_MID_OFFSET,
  HOUR24_TOTAL,
  MINUTE_MID_OFFSET,
  MINUTE_TOTAL,
  TIME_WHEEL_ITEM_HEIGHT,
  TIME_WHEEL_VISIBLE_REST,
  applyTimeToDate,
  mergeCalendarDate,
} from '../../src/components/TimeWheel';
import WheelPicker from '../../src/components/ui/wheel-picker';
import i18n from '../../src/localization/i18n';

function scrollWheel(
  list: { props: Record<string, any> },
  index: number,
  itemHeight = TIME_WHEEL_ITEM_HEIGHT
) {
  act(() => {
    fireEvent(list as any, 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { y: index * itemHeight } },
    });
  });
}

describe('TimeWheel', () => {
  it('renders 24-hour wrapping hours (240) and minutes (600) with no period column', () => {
    const { getByTestId, queryByTestId } = render(
      <TimeWheel value="09:05" onChange={jest.fn()} testID="time-wheel" />
    );

    const root = getByTestId('time-wheel');
    expect(root.props.style.width).toBe('100%');
    expect(root.props.style.alignSelf).toBe('stretch');
    expect(root.props.style.height).toBe(
      TIME_WHEEL_ITEM_HEIGHT * (1 + TIME_WHEEL_VISIBLE_REST * 2)
    );

    const hoursList = getByTestId('time-wheel-hours-list');
    const minutesList = getByTestId('time-wheel-minutes-list');

    expect(queryByTestId('time-wheel-period-list')).toBeNull();
    // Padded with visibleRest (2) null sentinels on top and bottom.
    expect(hoursList.props.data).toHaveLength(HOUR24_TOTAL + 4);
    expect(minutesList.props.data).toHaveLength(MINUTE_TOTAL + 4);
    expect(hoursList.props.initialScrollIndex).toBe(HOUR24_MID_OFFSET + 9);
    expect(minutesList.props.initialScrollIndex).toBe(MINUTE_MID_OFFSET + 5);
  });

  it('wraps minutes upward from 05 to 59 and downward from 59 to 00 without changing the hour', () => {
    const onChange = jest.fn();
    const { getByTestId, rerender } = render(
      <TimeWheel value="14:05" onChange={onChange} />
    );

    const minutesList = getByTestId('time-wheel-minutes-list');
    // Previous repetition's 59 sits at MINUTE_MID_OFFSET - 1 = 299.
    scrollWheel(minutesList, MINUTE_MID_OFFSET - 1);
    expect(onChange).toHaveBeenLastCalledWith('14:59');

    rerender(<TimeWheel value="14:59" onChange={onChange} />);
    // Keep raw index in the lower repetition (no snap-back to 359).
    expect(
      getByTestId('time-wheel-minutes-list').props.initialScrollIndex
    ).toBe(MINUTE_MID_OFFSET - 1);

    // Cross back across the boundary upward/downward to 00 at index 300.
    scrollWheel(getByTestId('time-wheel-minutes-list'), MINUTE_MID_OFFSET);
    expect(onChange).toHaveBeenLastCalledWith('14:00');

    // Also verify crossing from 359 (59) → 360 (00) stays at 360 and keeps hour 14.
    rerender(<TimeWheel value="14:59" onChange={onChange} />);
    scrollWheel(getByTestId('time-wheel-minutes-list'), MINUTE_MID_OFFSET + 60);
    expect(onChange).toHaveBeenLastCalledWith('14:00');
    expect(
      getByTestId('time-wheel-minutes-list').props.initialScrollIndex
    ).toBe(MINUTE_MID_OFFSET + 60);
  });

  it('wraps 24-hour hours across 00 ↔ 23 without changing minutes', () => {
    const onChange = jest.fn();
    const { getByTestId, rerender } = render(
      <TimeWheel value="00:42" onChange={onChange} />
    );

    // Scroll up from 00 (index 120) to 23 (index 119).
    scrollWheel(getByTestId('time-wheel-hours-list'), HOUR24_MID_OFFSET - 1);
    expect(onChange).toHaveBeenLastCalledWith('23:42');

    rerender(<TimeWheel value="23:42" onChange={onChange} />);
    // Scroll down across 23 (143) → 00 (144) on a freshly centered wheel.
    const { getByTestId: getFresh, rerender: rerenderFresh } = render(
      <TimeWheel value="23:42" onChange={onChange} />
    );
    scrollWheel(getFresh('time-wheel-hours-list'), HOUR24_MID_OFFSET + 24);
    expect(onChange).toHaveBeenLastCalledWith('00:42');
    rerenderFresh(<TimeWheel value="00:42" onChange={onChange} />);
    expect(getFresh('time-wheel-hours-list').props.initialScrollIndex).toBe(
      HOUR24_MID_OFFSET + 24
    );
  });

  it('renders 12-hour wrapping hours (12, 01–11), wrapping minutes, and non-wrapping AM/PM', () => {
    const onChange = jest.fn();
    const { getByTestId, rerender } = render(
      <TimeWheel value="00:30" onChange={onChange} use12Hours />
    );

    const hoursList = getByTestId('time-wheel-hours-list');
    const periodList = getByTestId('time-wheel-period-list');

    expect(hoursList.props.data).toHaveLength(HOUR12_TOTAL + 4);
    expect(hoursList.props.initialScrollIndex).toBe(HOUR12_MID_OFFSET + 0);
    // 12-hour slot 0 displays "12".
    expect(hoursList.props.data[HOUR12_MID_OFFSET + 2]?.text).toBe('12');
    // Period wheel is bounded (AM, PM + 4 null sentinels).
    expect(periodList.props.data).toHaveLength(2 + 4);
    expect(periodList.props.initialScrollIndex).toBe(0);

    // 12:30 AM (index 120) wraps up to 11:30 AM (index 119 → '11:30').
    scrollWheel(hoursList, HOUR12_MID_OFFSET - 1);
    expect(onChange).toHaveBeenLastCalledWith('11:30');

    // 12:30 PM (hour24=12) wraps up to 11:30 PM ('23:30').
    rerender(<TimeWheel value="12:30" onChange={onChange} use12Hours />);
    expect(getByTestId('time-wheel-period-list').props.initialScrollIndex).toBe(
      1
    );
    scrollWheel(getByTestId('time-wheel-hours-list'), HOUR12_MID_OFFSET - 1);
    expect(onChange).toHaveBeenLastCalledWith('23:30');

    // 01:05 AM → 12:05 AM ('00:05') and 01:05 PM → 12:05 PM ('12:05').
    rerender(<TimeWheel value="01:05" onChange={onChange} use12Hours />);
    scrollWheel(getByTestId('time-wheel-hours-list'), HOUR12_MID_OFFSET);
    expect(onChange).toHaveBeenLastCalledWith('00:05');

    rerender(<TimeWheel value="13:05" onChange={onChange} use12Hours />);
    scrollWheel(getByTestId('time-wheel-hours-list'), HOUR12_MID_OFFSET);
    expect(onChange).toHaveBeenLastCalledWith('12:05');
  });

  it('toggles AM ↔ PM without modifying minutes or rebasing the hour wheel', () => {
    const onChange = jest.fn();
    const { getByTestId, rerender } = render(
      <TimeWheel value="00:30" onChange={onChange} use12Hours />
    );

    scrollWheel(getByTestId('time-wheel-period-list'), 1);
    expect(onChange).toHaveBeenLastCalledWith('12:30');

    rerender(<TimeWheel value="12:30" onChange={onChange} use12Hours />);
    expect(getByTestId('time-wheel-hours-list').props.initialScrollIndex).toBe(
      HOUR12_MID_OFFSET
    );

    rerender(<TimeWheel value="21:15" onChange={onChange} use12Hours />);
    const prevHourIndex = getByTestId('time-wheel-hours-list').props
      .initialScrollIndex;
    scrollWheel(getByTestId('time-wheel-period-list'), 0);
    expect(onChange).toHaveBeenLastCalledWith('09:15');

    rerender(<TimeWheel value="09:15" onChange={onChange} use12Hours />);
    expect(getByTestId('time-wheel-hours-list').props.initialScrollIndex).toBe(
      prevHourIndex
    );
  });

  it('recenters on external value updates and handles switching 24h ↔ 12h cleanly', () => {
    const onChange = jest.fn();
    const { getByTestId, queryByTestId, rerender } = render(
      <TimeWheel value="10:15" onChange={onChange} use12Hours={false} />
    );

    expect(getByTestId('time-wheel-hours-list').props.initialScrollIndex).toBe(
      HOUR24_MID_OFFSET + 10
    );

    // External update to 22:45 re-centers both wheels.
    rerender(
      <TimeWheel value="22:45" onChange={onChange} use12Hours={false} />
    );
    expect(getByTestId('time-wheel-hours-list').props.initialScrollIndex).toBe(
      HOUR24_MID_OFFSET + 22
    );
    expect(
      getByTestId('time-wheel-minutes-list').props.initialScrollIndex
    ).toBe(MINUTE_MID_OFFSET + 45);

    // Switching to 12-hour mode preserves 22:45 as 10:45 PM.
    rerender(<TimeWheel value="22:45" onChange={onChange} use12Hours />);
    expect(getByTestId('time-wheel-hours-list').props.initialScrollIndex).toBe(
      HOUR12_MID_OFFSET + 10
    );
    expect(getByTestId('time-wheel-period-list').props.initialScrollIndex).toBe(
      1
    );

    // Switching back to 24-hour mode hides period and restores 22.
    rerender(
      <TimeWheel value="22:45" onChange={onChange} use12Hours={false} />
    );
    expect(queryByTestId('time-wheel-period-list')).toBeNull();
    expect(getByTestId('time-wheel-hours-list').props.initialScrollIndex).toBe(
      HOUR24_MID_OFFSET + 22
    );
  });

  it('applyTimeToDate and mergeCalendarDate preserve date and time-of-day respectively', () => {
    const base = new Date(2026, 11, 16, 10, 15, 30, 500);
    const updatedTime = applyTimeToDate(base, '23:59');
    expect(updatedTime.getFullYear()).toBe(2026);
    expect(updatedTime.getMonth()).toBe(11);
    expect(updatedTime.getDate()).toBe(16);
    expect(updatedTime.getHours()).toBe(23);
    expect(updatedTime.getMinutes()).toBe(59);
    expect(updatedTime.getSeconds()).toBe(0);

    const pickedDay = new Date(2026, 11, 10, 0, 0, 0, 0);
    const merged = mergeCalendarDate(base, pickedDay);
    expect(merged.getFullYear()).toBe(2026);
    expect(merged.getMonth()).toBe(11);
    expect(merged.getDate()).toBe(10);
    expect(merged.getHours()).toBe(10);
    expect(merged.getMinutes()).toBe(15);
    expect(merged.getSeconds()).toBe(0);
  });

  it('localizes AM/PM and digit labels via i18n/formatLocalizedNumber while emitting canonical HH:MM', async () => {
    const prevLang = i18n.language;
    i18n.addResourceBundle(
      'pl',
      'translation',
      { time: { am: 'przed pol.', pm: 'po pol.' } },
      true,
      true
    );
    const origToLocaleString = Number.prototype.toLocaleString;
    const toLocaleSpy = jest
      .spyOn(Number.prototype, 'toLocaleString')
      .mockImplementation(function (
        this: number,
        locale?: Intl.LocalesArgument,
        opts?: Intl.NumberFormatOptions
      ) {
        if (
          locale === 'pl-PL' &&
          opts?.minimumIntegerDigits === 2 &&
          opts?.useGrouping === false
        ) {
          return `L${String(this).padStart(2, '0')}`;
        }
        return origToLocaleString.call(this, locale, opts);
      });

    try {
      await act(async () => {
        await i18n.changeLanguage('pl');
      });

      const onChange = jest.fn();
      const { getByTestId } = render(
        <TimeWheel value="09:05" onChange={onChange} use12Hours />
      );

      expect(toLocaleSpy).toHaveBeenCalledWith('pl-PL', {
        minimumIntegerDigits: 2,
        useGrouping: false,
      });

      const hoursList = getByTestId('time-wheel-hours-list');
      const minutesList = getByTestId('time-wheel-minutes-list');
      const periodList = getByTestId('time-wheel-period-list');

      // Labels come from formatLocalizedNumber and t('time.am'/'time.pm').
      expect(hoursList.props.data[HOUR12_MID_OFFSET + 9 + 2]?.text).toBe('L09');
      expect(minutesList.props.data[MINUTE_MID_OFFSET + 5 + 2]?.text).toBe(
        'L05'
      );
      expect(periodList.props.data.slice(2, 4)).toEqual([
        { value: 'AM', text: 'przed pol.' },
        { value: 'PM', text: 'po pol.' },
      ]);

      // Selecting localized PM still emits canonical 24-hour '21:05'.
      scrollWheel(periodList, 1);
      expect(onChange).toHaveBeenLastCalledWith('21:05');
    } finally {
      toLocaleSpy.mockRestore();
      await act(async () => {
        await i18n.changeLanguage(prevLang || 'en');
      });
    }
  });
});

describe('WheelPicker scroll isolation', () => {
  it('renders the wheel list outside a surrounding plain ScrollView context (no VirtualizedLists warning)', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const { getByTestId } = render(
        <ScrollView.Context.Provider value={{ horizontal: false }}>
          <WheelPicker
            value={1}
            options={[
              { value: 0, text: '00' },
              { value: 1, text: '01' },
              { value: 2, text: '02' },
            ]}
            onChange={jest.fn()}
            itemHeight={40}
            flatListProps={{ testID: 'wheel-list-in-scroll' }}
          />
        </ScrollView.Context.Provider>
      );

      expect(getByTestId('wheel-list-in-scroll')).toBeTruthy();
      const nestingError = errorSpy.mock.calls.find((args) =>
        String(args[0]).includes('VirtualizedLists should never be nested')
      );
      expect(nestingError).toBeUndefined();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('WheelPicker scroll reconciliation', () => {
  it('skips scrollToIndex when parent echoes the scrolled index, but scrolls when parent canonicalizes to another index', () => {
    const scrollToIndexSpy = jest
      .spyOn(FlatList.prototype, 'scrollToIndex')
      .mockImplementation(() => {});

    try {
      const options = [
        { value: 0, text: '00' },
        { value: 1, text: '01' },
        { value: 2, text: '02' },
        { value: 3, text: '03' },
      ];
      const onChange = jest.fn();

      const { getByTestId, rerender } = render(
        <WheelPicker
          value={1}
          options={options}
          onChange={onChange}
          itemHeight={40}
          flatListProps={{ testID: 'wheel-list' }}
        />
      );
      scrollToIndexSpy.mockClear();

      // Normal user scroll to index 2, parent echoes 2 -> no redundant scrollToIndex.
      scrollWheel(getByTestId('wheel-list'), 2, 40);
      expect(onChange).toHaveBeenLastCalledWith(2);
      rerender(
        <WheelPicker
          value={2}
          options={options}
          onChange={onChange}
          itemHeight={40}
          flatListProps={{ testID: 'wheel-list' }}
        />
      );
      expect(scrollToIndexSpy).not.toHaveBeenCalled();

      // User scrolls to index 2 (e.g. skipped DST hour 02), parent canonicalizes to 3 -> must scroll to index 3.
      rerender(
        <WheelPicker
          value={1}
          options={options}
          onChange={onChange}
          itemHeight={40}
          flatListProps={{ testID: 'wheel-list' }}
        />
      );
      scrollToIndexSpy.mockClear();

      scrollWheel(getByTestId('wheel-list'), 2, 40);
      expect(onChange).toHaveBeenLastCalledWith(2);
      rerender(
        <WheelPicker
          value={3}
          options={options}
          onChange={onChange}
          itemHeight={40}
          flatListProps={{ testID: 'wheel-list' }}
        />
      );
      expect(scrollToIndexSpy).toHaveBeenCalledWith(
        expect.objectContaining({ index: 3 })
      );
    } finally {
      scrollToIndexSpy.mockRestore();
    }
  });
});
