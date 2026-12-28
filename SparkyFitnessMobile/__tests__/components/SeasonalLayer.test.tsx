import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SeasonalLayer from '../../src/components/seasonal/SeasonalLayer';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';

const mockState = { today: '2026-12-25', enabled: true, route: 'Tabs' };

jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => mockState.today,
}));
jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { id: 'user-1' } }),
}));
jest.mock('../../src/hooks/useFeatureChoices', () => ({
  useFeatureChoicesQuery: () => ({ isLoading: false }),
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockState.enabled }),
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  navigationRef: {
    isReady: () => true,
    getCurrentRoute: () => ({ name: mockState.route }),
    addListener: () => () => {},
  },
}));

// The particles are hidden from screen readers, so queries must include them.
const HIDDEN = { includeHiddenElements: true };

jest.mock('../../src/components/seasonal/YearInReviewAutoOpen', () => {
  const { View } = jest.requireActual('react-native');
  return {
    YearInReviewAutoOpen: () => <View testID="year-review-auto" />,
  };
});

describe('SeasonalLayer', () => {
  beforeEach(() => {
    Object.assign(mockState, {
      today: '2026-12-25',
      enabled: true,
      route: 'Tabs',
    });
    useAppPreferencesStore.setState({ seasonalGreetingShown: {} });
  });

  it('greets once, then does not greet again that day', () => {
    const first = render(<SeasonalLayer />);
    fireEvent.press(screen.getByTestId('seasonal-greeting'));
    expect(screen.queryByTestId('seasonal-greeting')).toBeNull();
    first.unmount();

    render(<SeasonalLayer />);
    expect(screen.queryByTestId('seasonal-greeting')).toBeNull();
  });

  it('offers Year in Review after the greeting around New Year only', () => {
    mockState.today = '2026-12-31';
    render(<SeasonalLayer />);
    expect(screen.queryByTestId('year-review-auto')).toBeNull();
    fireEvent.press(screen.getByTestId('seasonal-greeting'));
    expect(screen.getByTestId('year-review-auto')).toBeTruthy();
  });

  it.each([
    ['another day', { today: '2026-12-23' }],
    ['the feature off', { enabled: false }],
    ['a workout', { route: 'ActiveWorkout' }],
  ])('shows nothing on %s', (_name, change) => {
    Object.assign(mockState, change);
    render(<SeasonalLayer />);
    expect(screen.queryByTestId('seasonal-greeting')).toBeNull();
    expect(screen.queryByTestId('seasonal-particles', HIDDEN)).toBeNull();
  });

  it('stops the effect 30 seconds after the greeting closes', () => {
    jest.useFakeTimers();
    render(<SeasonalLayer />);
    fireEvent.press(screen.getByTestId('seasonal-greeting'));
    expect(screen.getByTestId('seasonal-particles', HIDDEN)).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(30_000);
    });
    expect(screen.queryByTestId('seasonal-particles', HIDDEN)).toBeNull();
    jest.useRealTimers();
  });
});
