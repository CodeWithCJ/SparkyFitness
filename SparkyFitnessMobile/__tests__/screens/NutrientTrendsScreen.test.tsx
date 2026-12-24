import React from 'react';
import { render } from '@testing-library/react-native';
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
    data: [],
    isLoading: false,
    isError: false,
    includedDays: [],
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
    default: ({ selectedDay }: { selectedDay: string | null }) =>
      React.createElement(
        Text,
        { testID: 'chart-selected-day' },
        selectedDay ?? 'none'
      ),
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

const renderScreen = (initialDay: string) =>
  render(
    <NutrientTrendsScreen
      {...({
        navigation: { navigate: jest.fn() },
        route: {
          params: {
            nutrientKey: 'protein',
            nutrientLabel: 'Protein',
            unit: 'g',
            goal: null,
            initialDay,
          },
        },
      } as never)}
    />
  );

describe('NutrientTrendsScreen selection', () => {
  beforeEach(() => {
    mockToday = '2026-12-10';
  });

  it('keeps an opened day outside every preset window labelled for Top Sources', () => {
    const { getByTestId } = renderScreen('2026-08-01');
    expect(getByTestId('chart-selected-day')).toHaveTextContent('2026-08-01');
    expect(getByTestId('top-sources-day')).toHaveTextContent(/^2026-08-01\|/);
  });

  it('clears the selected day in both the chart and Top Sources at midnight rollover', () => {
    const { getByTestId, rerender } = renderScreen('2026-12-04');
    expect(getByTestId('chart-selected-day')).toHaveTextContent('2026-12-04');
    expect(getByTestId('top-sources-day')).toHaveTextContent(/^2026-12-04\|/);

    mockToday = '2026-12-11';
    rerender(
      <NutrientTrendsScreen
        {...({
          navigation: { navigate: jest.fn() },
          route: {
            params: {
              nutrientKey: 'protein',
              nutrientLabel: 'Protein',
              unit: 'g',
              goal: null,
              initialDay: '2026-12-04',
            },
          },
        } as never)}
      />
    );

    expect(getByTestId('chart-selected-day')).toHaveTextContent('none');
    expect(getByTestId('top-sources-day')).toHaveTextContent('none|');
  });
});
