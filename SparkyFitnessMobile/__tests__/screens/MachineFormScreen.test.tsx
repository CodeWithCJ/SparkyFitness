import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { GymMachineResponse } from '@workspace/shared';
import MachineFormScreen from '../../src/screens/MachineFormScreen';
import { useGymMachines } from '../../src/hooks/useGymMachines';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();

jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: jest.fn(),
  useGymMachineMutations: () => ({
    createMutation: { mutate: mockCreate, isPending: false },
    updateMutation: { mutate: mockUpdate, isPending: false },
    deleteMutation: { mutate: mockDelete, isPending: false },
  }),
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
  brand: null,
  notes: 'Seat 4',
  preset_count: 0,
} as GymMachineResponse;

const renderScreen = (machineId?: string) =>
  render(
    <MachineFormScreen
      {...({
        navigation: { goBack: jest.fn() },
        route: { params: { machineId } },
      } as unknown as RootStackScreenProps<'MachineForm'>)}
    />
  );

beforeAll(async () => {
  await initializeI18n();
});
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useGymMachines).mockReturnValue({
    machines: [machine],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useGymMachines>);
});

describe('MachineFormScreen (#3990)', () => {
  it('creates a machine and stores blank fields as null', () => {
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), '  Leg press ');
    fireEvent.changeText(screen.getByLabelText('Number'), 'B02');
    fireEvent.press(screen.getByText('Save'));
    expect(mockCreate).toHaveBeenCalledWith(
      { name: 'Leg press', label: 'B02', brand: null, notes: null },
      expect.anything()
    );
  });

  it('does not save without a name', () => {
    renderScreen();
    expect(screen.getByText('Enter a name.')).toBeTruthy();
    fireEvent.press(screen.getByText('Save'));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('edits a saved machine', () => {
    renderScreen('machine-1');
    expect(screen.getByDisplayValue('Chest press')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Settings & notes'), 'Seat 5');
    fireEvent.press(screen.getByText('Save'));
    expect(mockUpdate).toHaveBeenCalledWith(
      {
        id: 'machine-1',
        data: {
          name: 'Chest press',
          label: 'R04',
          brand: null,
          notes: 'Seat 5',
        },
      },
      expect.anything()
    );
  });

  it('asks before deleting', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderScreen('machine-1');
    fireEvent.press(screen.getByText('Delete'));
    expect(alert).toHaveBeenCalledWith(
      'Delete this machine?',
      expect.any(String),
      expect.any(Array)
    );
    expect(mockDelete).not.toHaveBeenCalled();
    alert.mockRestore();
  });
});
