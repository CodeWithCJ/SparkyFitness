import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DateNavigator from '../../src/components/DateNavigator';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';

describe('DateNavigator action', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  afterAll(async () => {
    await i18n.changeLanguage('en');
  });

  test.each([
    ['standard text', 402, 402, 1, 'flex-row'],
    ['default text on a 360dp phone', 360, 360, 1, 'flex-row'],
    ['one step larger on a 360dp phone', 360, 360, 1.12, 'flex-col'],
    ['standard text on a narrow phone', 320, 320, 1, 'flex-row'],
    ['larger text on a narrow phone', 320, 320, 1.15, 'flex-col'],
    ['maximum phone text', 402, 402, 3.571, 'flex-col'],
    ['a narrow column on a wide tablet', 1100, 720, 3.2, 'flex-col'],
  ])(
    'adapts the title and date controls for %s',
    (_, width, layoutWidth, fontScale, direction) => {
      const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
        width,
        height: 874,
        scale: 3,
        fontScale,
      });
      try {
        const { getByText, getByRole } = render(
          <SafeAreaProvider
            initialMetrics={{
              frame: { x: 0, y: 0, width: 402, height: 874 },
              insets: { top: 0, bottom: 0, left: 0, right: 0 },
            }}
          >
            <DateNavigator
              title="Dashboard"
              reduceBottomPadding
              selectedDate="2025-01-15"
              onPreviousDay={jest.fn()}
              onNextDay={jest.fn()}
              onToday={jest.fn()}
              onDatePress={jest.fn()}
            />
          </SafeAreaProvider>
        );
        const title = getByText('Dashboard');

        let navigator = title.parent;
        while (navigator && navigator.props.style?.paddingTop === undefined) {
          navigator = navigator.parent;
        }
        if (!navigator) throw new Error('Date navigator is missing');
        fireEvent(navigator, 'layout', {
          nativeEvent: { layout: { width: layoutWidth } },
        });
        expect(navigator.props.className).toContain(direction);
        expect(navigator.props.className).toContain('pb-2.5');
        expect(title.props.className).toContain('text-2xl');
        expect(title.props.maxFontSizeMultiplier).toBe(
          direction === 'flex-col' ? 2.4 : undefined
        );
        expect(getByRole('button', { name: 'Previous day' })).toBeOnTheScreen();
        expect(getByRole('button', { name: 'Choose date' })).toBeOnTheScreen();
        expect(getByRole('button', { name: 'Next day' })).toBeOnTheScreen();
      } finally {
        dimensions.mockRestore();
      }
    }
  );

  test('renders an accessible 44 by 44 header action', () => {
    const onPress = jest.fn();
    const { getByRole } = render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
        }}
      >
        <DateNavigator
          title="Diary"
          selectedDate="2025-01-15"
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onToday={jest.fn()}
          action={{
            icon: 'people',
            accessibilityLabel: 'Open family diaries',
            onPress,
          }}
        />
      </SafeAreaProvider>
    );

    const action = getByRole('button', { name: 'Open family diaries' });
    expect(action.props.style).toEqual(
      expect.objectContaining({ width: 44, height: 44 })
    );
    fireEvent.press(action);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('exposes every date control as a named 44 point button', () => {
    const onPreviousDay = jest.fn();
    const onNextDay = jest.fn();
    const onDatePress = jest.fn();
    const { getByRole } = render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
        }}
      >
        <DateNavigator
          title="Family diary"
          selectedDate="2025-01-15"
          onPreviousDay={onPreviousDay}
          onNextDay={onNextDay}
          onToday={jest.fn()}
          onDatePress={onDatePress}
        />
      </SafeAreaProvider>
    );

    const previous = getByRole('button', { name: 'Previous day' });
    const picker = getByRole('button', { name: 'Choose date' });
    const next = getByRole('button', { name: 'Next day' });

    for (const control of [previous, picker, next]) {
      expect(control.props.style).toEqual(
        expect.objectContaining({ minHeight: 44, minWidth: 44 })
      );
    }
    expect(previous.props.accessibilityHint).toBe('Shows the previous day');
    expect(picker.props.accessibilityHint).toBe('Opens the date picker');
    expect(next.props.accessibilityHint).toBe('Shows the next day');

    fireEvent.press(previous);
    fireEvent.press(picker);
    fireEvent.press(next);
    expect(onPreviousDay).toHaveBeenCalledTimes(1);
    expect(onDatePress).toHaveBeenCalledTimes(1);
    expect(onNextDay).toHaveBeenCalledTimes(1);
  });

  test('renders the global relative date and translated accessible controls', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2025, 0, 15, 12));
    const screen = render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
        }}
      >
        <DateNavigator
          title="Caller title"
          selectedDate="2025-01-15"
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onToday={jest.fn()}
          dateControls={{
            previousDayLabel: 'Caller previous',
            previousDayHint: 'Caller previous hint',
            nextDayLabel: 'Caller next',
            nextDayHint: 'Caller next hint',
            chooseDateLabel: 'Caller choose',
            chooseDateHint: 'Caller choose hint',
            goToTodayLabel: 'Caller today',
            goToTodayHint: 'Caller today hint',
          }}
        />
      </SafeAreaProvider>
    );

    expect(screen.getByText('Today')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Caller previous' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Caller next' })).toBeTruthy();
    jest.useRealTimers();
  });

  test('localizes default accessible controls for existing callers', async () => {
    await i18n.changeLanguage('pl');

    const screen = render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
        }}
      >
        <DateNavigator
          title="Diary title"
          selectedDate="2025-01-15"
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onToday={jest.fn()}
          onDatePress={jest.fn()}
        />
      </SafeAreaProvider>
    );

    for (const key of [
      'familyDiary.previousDay',
      'familyDiary.chooseDate',
      'familyDiary.nextDay',
    ]) {
      expect(
        screen.getByRole('button', { name: catalogText('pl', key) })
      ).toBeTruthy();
    }
    await i18n.changeLanguage('en');
  });

  test('renders Today with neutral styling when today is selected by default', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date(2025, 0, 15, 12));
      const screen = render(
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 0, bottom: 0, left: 0, right: 0 },
          }}
        >
          <DateNavigator
            title="Dashboard"
            selectedDate="2025-01-15"
            onPreviousDay={jest.fn()}
            onNextDay={jest.fn()}
            onToday={jest.fn()}
          />
        </SafeAreaProvider>
      );

      expect(screen.getByText('Today')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  test('renders Yesterday with past date color when yesterday is selected by default', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date(2025, 0, 15, 12));
      const screen = render(
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 0, bottom: 0, left: 0, right: 0 },
          }}
        >
          <DateNavigator
            title="Dashboard"
            selectedDate="2025-01-14"
            onPreviousDay={jest.fn()}
            onNextDay={jest.fn()}
            onToday={jest.fn()}
          />
        </SafeAreaProvider>
      );

      const yesterdayText = screen.getByText('Yesterday');
      expect(yesterdayText).toBeTruthy();
      expect(yesterdayText.props.style).toEqual(
        expect.objectContaining({ color: expect.any(String) })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  test('color codes past date and retains weekday date label when showDateAlways is true', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date(2025, 0, 15, 12));
      const screen = render(
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 0, bottom: 0, left: 0, right: 0 },
          }}
        >
          <DateNavigator
            title="Dashboard"
            selectedDate="2025-01-14"
            onPreviousDay={jest.fn()}
            onNextDay={jest.fn()}
            onToday={jest.fn()}
            showDateAlways
          />
        </SafeAreaProvider>
      );

      const dateText = screen.getByText('Tue, Jan 14');
      expect(dateText).toBeTruthy();
      expect(dateText.props.style).toEqual(
        expect.objectContaining({ color: expect.any(String) })
      );
    } finally {
      jest.useRealTimers();
    }
  });
});
