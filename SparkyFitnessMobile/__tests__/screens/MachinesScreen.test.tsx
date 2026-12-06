import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { GymMachineResponse } from '@workspace/shared';
import MachinesScreen from '../../src/screens/MachinesScreen';
import { useGymMachines } from '../../src/hooks/useGymMachines';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: jest.fn(),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

const machine = {
  id: 'machine-1',
  name: 'Chest press',
  label: 'R04',
  brand: 'gym80',
  notes: 'Seat 4',
  preset_count: 1,
} as GymMachineResponse;

const navigate = jest.fn();
const renderScreen = () =>
  render(
    <MachinesScreen
      {...({
        navigation: { navigate },
      } as unknown as RootStackScreenProps<'Machines'>)}
    />
  );

beforeAll(async () => {
  await initializeI18n();
});
beforeEach(() => {
  jest.clearAllMocks();
});

const mockMachines = (machines: GymMachineResponse[]) =>
  jest.mocked(useGymMachines).mockReturnValue({
    machines,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useGymMachines>);

describe('MachinesScreen (#3990)', () => {
  it('lists machines and opens one for editing', () => {
    mockMachines([machine]);
    renderScreen();
    expect(screen.getByText('R04 · Chest press')).toBeTruthy();
    expect(screen.getByText('gym80 · Seat 4')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('R04 · Chest press'));
    expect(navigate).toHaveBeenCalledWith('MachineForm', {
      machineId: 'machine-1',
    });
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

  it('offers to add the first machine', () => {
    mockMachines([]);
    renderScreen();
    expect(screen.getByText('No machines yet')).toBeTruthy();
    fireEvent.press(screen.getByText('Add machine'));
    expect(navigate).toHaveBeenCalledWith('MachineForm', {});
  });
});
