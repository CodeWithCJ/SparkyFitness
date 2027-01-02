import React from 'react';
import { Alert } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import type { GymMachineResponse } from '@workspace/shared';
import FixedWeightFormScreen from '../../src/screens/FixedWeightFormScreen';
import { useGymMachines } from '../../src/hooks/useGymMachines';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();

jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: jest.fn(),
  useGymMachineMutations: () => ({
    createMutation: { mutateAsync: mockCreate, isPending: false },
    updateMutation: { mutateAsync: mockUpdate, isPending: false },
    deleteMutation: { mutate: mockDelete, isPending: false },
  }),
}));
let mockPreferences: { default_weight_unit: string } | undefined = {
  default_weight_unit: 'kg',
};
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: mockPreferences }),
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

const rack = {
  id: 'rack-1',
  kind: 'fixed_weight',
  name: 'Dumbbells rack 1',
  weight_stack: {
    unit: 'kg',
    ranges: [{ from: 7.5, step: 2.5, to: 50 }],
    add_ons: [],
  },
} as unknown as GymMachineResponse;

const mockGoBack = jest.fn();

const renderScreen = (itemId?: string) =>
  render(
    <FixedWeightFormScreen
      {...({
        navigation: { goBack: mockGoBack },
        route: { params: { itemId } },
      } as unknown as RootStackScreenProps<'FixedWeightForm'>)}
    />
  );

beforeAll(async () => {
  await initializeI18n();
});
beforeEach(() => {
  jest.clearAllMocks();
  mockPreferences = { default_weight_unit: 'kg' };
  mockCreate.mockResolvedValue({ id: 'rack-new' });
  mockUpdate.mockResolvedValue({ id: 'rack-1' });
  jest.mocked(useGymMachines).mockReturnValue({
    machines: [rack],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useGymMachines>);
});

describe('FixedWeightFormScreen', () => {
  it('saves a new set once it has a name and weights', async () => {
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), ' Kettlebells ');
    fireEvent.press(screen.getByText('Save'));
    expect(mockCreate).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByLabelText('Range 1: From'), '8');
    fireEvent.changeText(screen.getByLabelText('Range 1: Step'), '4');
    fireEvent.changeText(screen.getByLabelText('Range 1: To'), '32');
    expect(screen.queryByText('Add-on weights')).toBeNull();
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({
        kind: 'fixed_weight',
        name: 'Kettlebells',
        weight_stack: {
          unit: 'kg',
          ranges: [{ from: 8, step: 4, to: 32 }],
          add_ons: [],
        },
      })
    );
    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1));
  });

  it('saves once when Save is tapped twice before it renders as busy', async () => {
    renderScreen('rack-1');
    const save = screen.getByText('Save');
    fireEvent.press(save);
    fireEvent.press(save);
    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1));
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });

  it('edits a saved set without changing its kind', async () => {
    renderScreen('rack-1');
    fireEvent.changeText(screen.getByLabelText('Name'), 'Rack 2');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        id: 'rack-1',
        data: { name: 'Rack 2', weight_stack: rack.weight_stack },
      })
    );
  });

  it('asks before deleting', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderScreen('rack-1');
    fireEvent.press(screen.getByText('Delete'));
    expect(alert).toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();

    // A failed delete says so, not that saving failed.
    alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
    mockDelete.mock.calls[0]?.[1].onError(new Error('offline'));
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ text1: 'Failed to delete the fixed weights' })
    );
    alert.mockRestore();
  });
});
