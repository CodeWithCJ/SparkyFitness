import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import NutrientTrendsScreen from '../../src/screens/NutrientTrendsScreen';

let mockToday = '2026-12-10';

jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => mockToday,
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useNutritionTrends', () => ({
  useNutritionTrends: () => ({
    data: [{ date: '2026-12-10', protein: 80, sodium: 1360 }],
    isLoading: false,
    isError: false,
    includedDays: [true],
  }),
}));
jest.mock('../../src/hooks/useFoodEntriesRange', () => ({
  useFoodEntriesRange: () => ({
    data: [],
    isLoading: false,
    isError: false,
  }),
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      defaultValue?: string | { defaultValue?: string },
      values?: Record<string, unknown>
    ) => {
      const template =
        typeof defaultValue === 'string'
          ? defaultValue
          : (defaultValue?.defaultValue ?? key);
      return template.replace(/\{\{(\w+)\}\}/g, (_match, name) =>
        String(values?.[name] ?? '')
      );
    },
  }),
}));
jest.mock('../../src/components/NutrientBarChart', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({
      selectedDay,
      onSelectDay,
      data,
    }: {
      selectedDay: string | null;
      onSelectDay: (day: string) => void;
      data: { value: number }[];
    }) =>
      React.createElement(
        React.Fragment,
        null,
        React.createElement(
          Text,
          {
            testID: 'chart-selected-day',
            onPress: () => onSelectDay('2026-12-04'),
          },
          selectedDay ?? 'none'
        ),
        React.createElement(
          Text,
          { testID: 'chart-values' },
          data.map((point) => point.value).join(',')
        )
      ),
  };
});
jest.mock('../../src/components/NutrientDayBreakdown', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ day }: { day: string }) =>
      React.createElement(Text, { testID: 'day-breakdown' }, day),
  };
});
jest.mock('../../src/components/NutrientTopSourcesCard', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({
      selectedDay,
      selectedDayLabel,
    }: {
      selectedDay: string | null;
      selectedDayLabel: string;
    }) =>
      React.createElement(
        Text,
        { testID: 'top-sources-day' },
        `${selectedDay ?? 'none'}|${selectedDayLabel}`
      ),
  };
});

const screenElement = (initialDay?: string, nutrientKey = 'protein') => (
  <NutrientTrendsScreen
    {...({
      navigation: { navigate: jest.fn() },
      route: {
        params: {
          nutrientKey,
          nutrientLabel: 'Protein',
          unit: 'g',
          initialDay,
        },
      },
    } as never)}
  />
);

describe('NutrientTrendsScreen', () => {
  beforeEach(() => {
    mockToday = '2026-12-10';
  });

  it('opens on the day it was opened for, without the chart', () => {
    const { getByTestId, queryByTestId, getByText } = render(
      screenElement('2026-12-09')
    );
    expect(getByTestId('day-breakdown')).toHaveTextContent('2026-12-09');
    expect(queryByTestId('chart-selected-day')).toBeNull();
    expect(getByText('Yesterday')).toBeTruthy();
  });

  it('keeps the opened day behind its segment while a range is shown', () => {
    const { getByTestId, queryByTestId, getByText } = render(
      screenElement('2026-08-01')
    );
    fireEvent.press(getByText('30d'));
    expect(queryByTestId('day-breakdown')).toBeNull();
    expect(getByTestId('chart-selected-day')).toHaveTextContent('none');
    fireEvent.press(getByText('Aug 1'));
    expect(getByTestId('day-breakdown')).toHaveTextContent('2026-08-01');
  });

  it('opens on the 7 day chart when no day was given', () => {
    const { getByTestId, getByText } = render(screenElement());
    expect(getByTestId('chart-selected-day')).toBeTruthy();
    fireEvent.press(getByText('Today'));
    expect(getByTestId('day-breakdown')).toHaveTextContent('2026-12-10');
  });

  it('charts salt in grams from the sodium trend', () => {
    const { getByTestId } = render(screenElement(undefined, 'salt_g'));
    expect(getByTestId('chart-values')).toHaveTextContent('3.4');
  });

  it('clears a day picked on the chart in both cards at midnight rollover', () => {
    const { getByTestId, rerender } = render(screenElement());
    fireEvent.press(getByTestId('chart-selected-day'));
    expect(getByTestId('chart-selected-day')).toHaveTextContent('2026-12-04');
    expect(getByTestId('top-sources-day')).toHaveTextContent(/^2026-12-04\|/);

    mockToday = '2026-12-11';
    rerender(screenElement());

    expect(getByTestId('chart-selected-day')).toHaveTextContent('none');
    expect(getByTestId('top-sources-day')).toHaveTextContent('none|');
  });
});
