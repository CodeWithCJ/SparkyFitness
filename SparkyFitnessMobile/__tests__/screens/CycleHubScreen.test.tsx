import React from 'react';
import { act, render, fireEvent } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NavigationContainer } from '@react-navigation/native';
import CycleHubScreen from '../../src/screens/CycleHubScreen';
import type { RootStackScreenProps } from '../../src/types/navigation';
import { getTodayDate } from '../../src/utils/dateUtils';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';

jest.mock('../../src/components/BottomSheetPicker', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => <View testID="bottom-sheet-picker" />,
  };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="icon" /> };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

let mockMode: 'standard' | 'ttc' | 'pregnant' = 'standard';

jest.mock('../../src/hooks/useCycleMode', () => ({
  useCycleMode: () => ({
    mode: mockMode,
    discreetMode: false,
    isLoading: false,
  }),
}));

type MockCycleSwitch = {
  on: boolean;
  state: 'ready' | 'loading' | 'loadFailed';
  isPending: boolean;
  settings: { onboarded_at: string | null } | null | undefined;
};
const setUpAndOn = (): MockCycleSwitch => ({
  on: true,
  state: 'ready',
  isPending: false,
  settings: { onboarded_at: '2026-07-08T00:00:00Z' },
});
let mockCycleSwitch: MockCycleSwitch = setUpAndOn();
const mockSetOn = jest.fn();
const mockReload = jest.fn();
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useCycleSwitch: () => ({
    ...mockCycleSwitch,
    needsSetup: false,
    setOn: mockSetOn,
    openSetup: jest.fn(),
    reload: mockReload,
  }),
}));

let mockDiscreet = false;

jest.mock('../../src/components/wellness/CycleInsightsView', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => <View testID="cycle-insights-view" />,
  };
});

jest.mock(
  '../../src/components/wellness/pregnancy/PregnancyOverviewView',
  () => {
    const { View } = require('react-native');
    return {
      __esModule: true,
      default: ({ section }: { section: string }) => (
        <View testID={`pregnancy-view-${section}`} />
      ),
    };
  }
);

jest.mock('../../src/hooks/useCycleSettings', () => ({
  useCycleSettings: () => ({
    settings: {
      enabled: true,
      mode: 'standard',
      avg_cycle_length_override: 28,
      avg_period_length_override: 5,
      luteal_phase_length: 14,
      birth_control_method: 'none',
      conditions: [],
      show_fertile_window: true,
      preferred_products: [],
      dismissed_prompts: [],
      terminology: 'default',
      discreet_mode: mockDiscreet,
      onboarded_at: '2026-07-08T00:00:00Z',
    },
    isLoading: false,
  }),
}));

jest.mock('../../src/hooks/useCycleHistory', () => ({
  useCycleHistory: () => ({
    cycles: [],
    isLoading: false,
  }),
}));

const mockLogs: { entry_date: string }[] = [];

jest.mock('../../src/hooks/useCycleLogs', () => ({
  useCycleLog: () => ({
    log: null,
    isLoading: false,
  }),
  useCycleLogsRange: () => ({
    logs: mockLogs,
    isLoading: false,
  }),
}));

jest.mock('../../src/hooks/useUpsertCycleLog', () => ({
  useUpsertCycleLog: () => ({
    upsertLog: jest.fn(),
    isSaving: false,
  }),
}));

jest.mock('../../src/hooks/useSymptoms', () => ({
  useSymptomEntries: () => ({
    entries: [],
    isLoading: false,
  }),
  useSymptomMutations: () => ({
    createEntry: jest.fn(),
    deleteEntry: jest.fn(),
    isCreating: false,
    isDeleting: false,
  }),
}));

const mockNavigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  replace: jest.fn(),
  setOptions: jest.fn(),
} as unknown as RootStackScreenProps<'CycleHub'>['navigation'];
const mockRoute: RootStackScreenProps<'CycleHub'>['route'] = {
  key: 'cycle-hub',
  name: 'CycleHub',
  params: undefined,
};

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

function renderScreen() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  return {
    queryClient,
    ...render(
      <NavigationContainer>
        <QueryClientProvider client={queryClient}>
          <CycleHubScreen navigation={mockNavigation} route={mockRoute} />
        </QueryClientProvider>
      </NavigationContainer>
    ),
  };
}

describe('CycleHubScreen', () => {
  beforeEach(async () => {
    await initializeI18n('en');
    await i18n.changeLanguage('en');
    jest.mocked(mockNavigation.navigate).mockClear();
    jest.mocked(mockNavigation.replace).mockClear();
    mockSetOn.mockClear();
    mockReload.mockClear();
    mockLogs.length = 0;
    mockMode = 'standard';
    mockDiscreet = false;
    mockCycleSwitch = setUpAndOn();
  });

  it('renders Overview, Trends, and History tabs in cycle mode', () => {
    const { getByText, queryByText } = renderScreen();
    expect(getByText('Overview')).toBeTruthy();
    expect(getByText('Trends')).toBeTruthy();
    expect(getByText('History')).toBeTruthy();
    expect(queryByText('Tools')).toBeNull();
  });

  it('updates tab labels when the mounted screen changes languages', async () => {
    await i18n.changeLanguage('pl');
    const screen = renderScreen();

    expect(
      screen.getByText(catalogText('pl', 'cycleHub.overview'))
    ).toBeTruthy();
    expect(screen.getByText(catalogText('pl', 'cycleHub.trends'))).toBeTruthy();
    expect(
      screen.getByText(catalogText('pl', 'cycleHub.history'))
    ).toBeTruthy();

    await act(async () => {
      await i18n.changeLanguage('en');
    });
    expect(screen.getByText('Overview')).toBeTruthy();
    expect(screen.getByText('Trends')).toBeTruthy();
    expect(screen.getByText('History')).toBeTruthy();

    await act(async () => {
      await i18n.changeLanguage('pl');
    });
    expect(
      screen.getByText(catalogText('pl', 'cycleHub.overview'))
    ).toBeTruthy();
    expect(screen.getByText(catalogText('pl', 'cycleHub.trends'))).toBeTruthy();
    expect(
      screen.getByText(catalogText('pl', 'cycleHub.history'))
    ).toBeTruthy();
  });

  it('renders Overview, Tools, and History tabs in pregnancy mode', () => {
    mockMode = 'pregnant';
    const { getByText, queryByText } = renderScreen();
    expect(getByText('Overview')).toBeTruthy();
    expect(getByText('Tools')).toBeTruthy();
    expect(queryByText('Trends')).toBeNull();
  });

  it('shows cycle insights only on the Trends tab', () => {
    const { getByText, getByTestId, queryByTestId } = renderScreen();
    expect(queryByTestId('cycle-insights-view')).toBeNull();

    fireEvent.press(getByText('Trends'));
    expect(getByTestId('cycle-insights-view')).toBeTruthy();
  });

  it('splits pregnancy content across the Overview and Tools tabs', () => {
    mockMode = 'pregnant';
    const { getByText, getByTestId, queryByTestId } = renderScreen();
    expect(getByTestId('pregnancy-view-overview')).toBeTruthy();
    expect(queryByTestId('pregnancy-view-tools')).toBeNull();

    fireEvent.press(getByText('Tools'));
    expect(getByTestId('pregnancy-view-tools')).toBeTruthy();
    expect(queryByTestId('pregnancy-view-overview')).toBeNull();
  });

  it('opens the log modal for a tapped calendar day', () => {
    const { getByText } = renderScreen();
    fireEvent.press(getByText('History'));

    fireEvent.press(getByText('15'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('CycleLogModal', {
      date: expect.stringMatching(/^\d{4}-\d{2}-15$/),
    });
  });

  it('marks calendar days that already have a log', () => {
    const month = getTodayDate().slice(0, 7);
    mockLogs.push({ entry_date: `${month}-10` });
    const { getByText, getByTestId, queryByTestId } = renderScreen();
    fireEvent.press(getByText('History'));

    expect(getByTestId(`logged-dot-${month}-10`)).toBeTruthy();
    expect(queryByTestId(`logged-dot-${month}-11`)).toBeNull();
  });

  describe('while cycle is not on and set up', () => {
    it('runs the setup when cycle was never set up', () => {
      mockCycleSwitch = { ...setUpAndOn(), on: false, settings: null };
      const { queryByText } = renderScreen();
      expect(mockNavigation.replace).toHaveBeenCalledWith('CycleOnboarding');
      expect(queryByText('Overview')).toBeNull();
    });

    it('runs the setup when cycle is on but its setup was reset', () => {
      mockCycleSwitch = { ...setUpAndOn(), settings: { onboarded_at: null } };
      renderScreen();
      expect(mockNavigation.replace).toHaveBeenCalledWith('CycleOnboarding');
    });

    it('offers to turn cycle back on, without the setup, once it was set up', () => {
      mockCycleSwitch = { ...setUpAndOn(), on: false };
      const { getByText, queryByText } = renderScreen();

      expect(getByText('Cycle tracking is turned off')).toBeTruthy();
      expect(queryByText('Overview')).toBeNull();
      expect(mockNavigation.replace).not.toHaveBeenCalled();

      fireEvent.press(getByText('Turn on'));
      expect(mockSetOn).toHaveBeenCalledWith(true);
      fireEvent.press(getByText('Open Features'));
      expect(mockNavigation.navigate).toHaveBeenCalledWith('FeatureSettings');
    });

    it('never says Cycle on that notice in discreet mode', () => {
      mockDiscreet = true;
      mockCycleSwitch = { ...setUpAndOn(), on: false };
      const { getByText, queryByText } = renderScreen();
      expect(getByText('Wellness is turned off')).toBeTruthy();
      expect(queryByText(/cycle/i)).toBeNull();
    });

    it('cannot turn cycle on twice while it is turning on', () => {
      mockCycleSwitch = { ...setUpAndOn(), on: false, isPending: true };
      const { getByText } = renderScreen();
      fireEvent.press(getByText('Turn on'));
      expect(mockSetOn).not.toHaveBeenCalled();
    });

    it('shows Retry, never the setup, when the settings could not load', () => {
      mockCycleSwitch = {
        ...setUpAndOn(),
        on: false,
        state: 'loadFailed',
        settings: undefined,
      };
      const { getByText } = renderScreen();
      expect(mockNavigation.replace).not.toHaveBeenCalled();
      fireEvent.press(getByText('Retry'));
      expect(mockReload).toHaveBeenCalledTimes(1);
    });
  });
});
