import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { GymMachineResponse } from '@workspace/shared';
import MachinesScreen from '../../src/screens/MachinesScreen';
import { useGymMachines } from '../../src/hooks/useGymMachines';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';
import { pressAction } from './helpers/nativeHeaderTestUtils';

jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: jest.fn(),
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
// Mutable so a test can drop to the custom header bar.
let mockNativeHeadersActive = true;
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => mockNativeHeadersActive,
  useNativeIOSTabsActive: () => false,
}));
const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  setOptions: jest.fn(),
  dispatch: jest.fn(),
};
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const machine = {
  id: 'machine-1',
  name: 'Chest press',
  label: 'R04',
  brand: 'gym80',
  notes: 'Seat 4',
  image_url: null,
  plate_loaded: false,
  base_weight_kg: null,
  weight_horns: 2,
  preset_count: 1,
} as GymMachineResponse;

const renderScreen = () =>
  render(
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <MachinesScreen
        {...({
          navigation: mockNavigation,
        } as unknown as RootStackScreenProps<'Machines'>)}
      />
    </SafeAreaProvider>
  );

const mockMachines = (machines: GymMachineResponse[]) =>
  jest.mocked(useGymMachines).mockReturnValue({
    machines,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useGymMachines>);

beforeAll(async () => {
  await initializeI18n();
});
beforeEach(() => {
  jest.clearAllMocks();
  mockNativeHeadersActive = true;
});

describe('MachinesScreen (#3990)', () => {
  it('leaves fixed weights to their own screen', () => {
    mockMachines([
      { ...machine, id: 'rack-1', kind: 'fixed_weight', name: 'Rack 1' },
    ]);
    renderScreen();
    expect(screen.queryByText(/Rack 1/)).toBeNull();
    expect(screen.getByText('No machines yet')).toBeTruthy();
  });

  it('lists machines and opens one for editing', () => {
    mockMachines([machine]);
    renderScreen();
    expect(screen.getByText('R04 · Chest press')).toBeTruthy();
    expect(screen.getByText('gym80 · Seat 4')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('R04 · Chest press'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('MachineForm', {
      machineId: 'machine-1',
    });
  });

  it('shows the weight stack span of a machine that has one', () => {
    mockMachines([
      {
        ...machine,
        weight_stack: {
          unit: 'kg',
          ranges: [{ from: 10, step: 10, to: 100 }],
          add_ons: [5],
        },
      },
      { ...machine, id: 'machine-2', name: 'Leg press', label: 'B02' },
    ]);
    renderScreen();
    expect(screen.getByTestId('machine-stack-machine-1')).toHaveTextContent(
      'Stack 10–105 kg'
    );
    expect(screen.queryByTestId('machine-stack-machine-2')).toBeNull();
  });

  it('filters by number, name, brand or settings', () => {
    mockMachines([
      machine,
      { ...machine, id: 'machine-2', name: 'Leg press', label: 'B02' },
    ]);
    renderScreen();
    fireEvent.changeText(
      screen.getByPlaceholderText('Search machines...'),
      'b02'
    );
    expect(screen.queryByText('R04 · Chest press')).toBeNull();
    expect(screen.getByText('B02 · Leg press')).toBeTruthy();
  });

  it.each([
    ['native', true],
    ['custom', false],
  ])('adds a machine from the %s header', (_path, nativeHeaders) => {
    mockNativeHeadersActive = nativeHeaders;
    mockMachines([machine]);
    renderScreen();
    pressAction(screen, mockNavigation, 'Add');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('MachineForm', {});
  });

  it('offers to add the first machine', () => {
    mockMachines([]);
    renderScreen();
    expect(screen.getByText('No machines yet')).toBeTruthy();
    fireEvent.press(screen.getByText('Add machine'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('MachineForm', {});
  });
});
