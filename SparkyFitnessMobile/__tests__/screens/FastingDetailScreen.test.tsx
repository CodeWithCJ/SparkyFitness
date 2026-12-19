import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import FastingDetailScreen from '../../src/screens/FastingDetailScreen';
import { initializeI18n } from '../../src/localization/i18n';
import type { FeatureChoiceState } from '../../src/hooks/useFeatureChoices';
import type { FastingLog } from '../../src/types/fasting';
import type { RootStackScreenProps } from '../../src/types/navigation';

type ScreenProps = RootStackScreenProps<'FastingDetail'>;

// What each fasting query was asked for on the last render.
const mockQueryEnabled: Record<'current' | 'stats' | 'history', boolean[]> = {
  current: [],
  stats: [],
  history: [],
};
let mockCurrentFast: FastingLog | null = null;
jest.mock('../../src/hooks/useFasting', () => ({
  useCurrentFast: (options?: { enabled?: boolean }) => {
    mockQueryEnabled.current.push(options?.enabled ?? true);
    return { data: mockCurrentFast, isLoading: false };
  },
  useFastingStats: (options?: { enabled?: boolean }) => {
    mockQueryEnabled.stats.push(options?.enabled ?? true);
    return { data: undefined };
  },
  useFastingHistory: (
    _limit: number,
    _offset: number,
    options?: { enabled?: boolean }
  ) => {
    mockQueryEnabled.history.push(options?.enabled ?? true);
    return { data: [], isLoading: false };
  },
  useDeleteFast: () => ({ mutate: jest.fn() }),
}));

// Whether the fast's clock was asked to tick.
const mockTimerActive: boolean[] = [];
jest.mock('../../src/hooks/useFastingTimer', () => ({
  useFastingTimer: (_start: unknown, _target: unknown, active: boolean) => {
    mockTimerActive.push(active);
    const { METABOLIC_STAGES } = require('../../src/constants/fasting');
    return {
      elapsedMs: 0,
      elapsedHours: 0,
      remainingMs: null,
      progress: 0,
      hasGoal: false,
      goalHours: null,
      stage: METABOLIC_STAGES[0],
      hhmmss: '00:00:00',
      elapsedLabel: '0m',
      remainingLabel: null,
    };
  },
}));

let mockFastingOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => key !== 'fasting' || mockFastingOn,
  }),
}));
let mockChoice: { state: FeatureChoiceState; isPending: boolean };
const mockSetFeatureOn = jest.fn();
jest.mock('../../src/hooks/useFeatureChoices', () => ({
  useSetMobileFeatureChoice: () => ({
    ...mockChoice,
    setFeatureOn: mockSetFeatureOn,
    reload: jest.fn(),
  }),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { time_format: 'HH:mm' } }),
}));
jest.mock('../../src/hooks/useHeaderActionColors', () => ({
  useHeaderActionColors: () => ({ backColor: '#000000' }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});
jest.mock('../../src/components/FastingReport', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="fasting-report" /> };
});
jest.mock('../../src/components/FastingTimerRing', () => ({
  FastingTimerRing: () => null,
}));
jest.mock('../../src/components/FastingZoneBar', () => ({
  FastingZoneBar: () => null,
}));
jest.mock('../../src/components/EatingWindowZoneBar', () => ({
  EatingWindowZoneBar: () => null,
}));
jest.mock('../../src/components/FastingHistorySheet', () => ({
  FastingHistoryRow: () => null,
}));
// The sheets, reduced to whether they are mounted.
jest.mock('../../src/components/FastingProtocolSheet', () => {
  const { forwardRef } = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: forwardRef(() => <View testID="fasting-protocol-sheet" />),
  };
});
jest.mock('../../src/components/EndFastSheet', () => {
  const { forwardRef } = require('react');
  return { __esModule: true, default: forwardRef(() => null) };
});
jest.mock('../../src/components/FastingEditSheet', () => {
  const { forwardRef } = require('react');
  return { __esModule: true, default: forwardRef(() => null) };
});

const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
} as unknown as ScreenProps['navigation'];

const screenElement = () => (
  <FastingDetailScreen
    navigation={mockNavigation}
    route={{ key: 'FastingDetail-key', name: 'FastingDetail' } as never}
  />
);

const activeFast: FastingLog = {
  id: 'fast-1',
  user_id: 'user-1',
  start_time: '2026-11-30T06:00:00.000Z',
  end_time: null,
  target_end_time: '2026-11-30T22:00:00.000Z',
  duration_minutes: null,
  fasting_type: '16:8',
  status: 'ACTIVE',
  created_at: null,
  updated_at: null,
};

describe('FastingDetailScreen while fasting is turned off', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockQueryEnabled.current.length = 0;
    mockQueryEnabled.stats.length = 0;
    mockQueryEnabled.history.length = 0;
    mockTimerActive.length = 0;
    mockCurrentFast = null;
    mockFastingOn = true;
    mockChoice = { state: 'ready', isPending: false };
  });

  it('shows the fasting screen, with its settings, while fasting is on', () => {
    render(screenElement());
    expect(screen.getByText('No active fast')).toBeTruthy();
    expect(screen.getByLabelText('Fasting settings')).toBeTruthy();
    expect(screen.queryByTestId('feature-off-view')).toBeNull();
    expect(mockQueryEnabled.current.at(-1)).toBe(true);
    expect(mockQueryEnabled.stats.at(-1)).toBe(true);
    expect(mockQueryEnabled.history.at(-1)).toBe(true);
  });

  it('says it is off instead of the fast, and asks the server for nothing', () => {
    mockFastingOn = false;
    render(screenElement());
    expect(screen.getByText('Fasting is turned off')).toBeTruthy();
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
    expect(screen.queryByText('No active fast')).toBeNull();
    expect(screen.queryByText('Start Fast')).toBeNull();
    expect(screen.queryByTestId('fasting-protocol-sheet')).toBeNull();
    expect(mockQueryEnabled.current.at(-1)).toBe(false);
    expect(mockQueryEnabled.stats.at(-1)).toBe(false);
    expect(mockQueryEnabled.history.at(-1)).toBe(false);
  });

  it('offers Back but no way into the fasting settings', () => {
    mockFastingOn = false;
    render(screenElement());
    expect(screen.queryByLabelText('Fasting settings')).toBeNull();
    expect(screen.queryByTestId('icon-settings')).toBeNull();
    fireEvent.press(screen.getByTestId('icon-chevron-back'));
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('turns fasting back on, or opens Features', () => {
    mockFastingOn = false;
    render(screenElement());
    fireEvent.press(screen.getByText('Turn on'));
    expect(mockSetFeatureOn).toHaveBeenCalledWith('fasting', true);
    fireEvent.press(screen.getByText('Open Features'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('FeatureSettings');
  });

  it.each([
    ['the choices load', { state: 'loading', isPending: false }],
    ['a change is saving', { state: 'ready', isPending: true }],
  ] as const)('cannot turn it on while %s', (_label, choice) => {
    mockFastingOn = false;
    mockChoice = choice;
    render(screenElement());
    fireEvent.press(screen.getByText('Turn on'));
    expect(mockSetFeatureOn).not.toHaveBeenCalled();
  });

  it('takes the report away when fasting is turned off while it is open', () => {
    const view = render(screenElement());
    fireEvent.press(screen.getByText('Report'));
    expect(screen.getByTestId('fasting-report')).toBeTruthy();

    mockFastingOn = false;
    view.rerender(screenElement());
    expect(screen.queryByTestId('fasting-report')).toBeNull();
    expect(screen.getByTestId('feature-off-view')).toBeTruthy();
  });

  it('does not tick the clock of a fast still in the cache', () => {
    mockCurrentFast = activeFast;
    const view = render(screenElement());
    expect(mockTimerActive.at(-1)).toBe(true);

    mockFastingOn = false;
    view.rerender(screenElement());
    expect(mockTimerActive.at(-1)).toBe(false);
    expect(screen.queryByText('End Fast')).toBeNull();
  });
});
