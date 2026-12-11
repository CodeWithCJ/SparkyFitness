import React from 'react';
import { Alert } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { GymMachineResponse } from '@workspace/shared';
import MachineFormScreen from '../../src/screens/MachineFormScreen';
import { useGymMachines } from '../../src/hooks/useGymMachines';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();
const mockSetImage = jest.fn();
const mockRemoveImage = jest.fn();

jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: jest.fn(),
  useGymMachineMutations: () => ({
    createMutation: { mutateAsync: mockCreate, isPending: false },
    updateMutation: { mutateAsync: mockUpdate, isPending: false },
    deleteMutation: { mutate: mockDelete, isPending: false },
    setImageMutation: { mutateAsync: mockSetImage, isPending: false },
    removeImageMutation: { mutateAsync: mockRemoveImage, isPending: false },
  }),
}));
// The starting weight is typed in the account's weight unit.
let mockWeightUnit: 'kg' | 'lbs' = 'kg';
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: { default_weight_unit: mockWeightUnit },
  }),
}));
// The photo picker opens system pickers; a stub stands in for it.
jest.mock('../../src/components/FoodImagePicker', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      items,
      onItemsChange,
    }: {
      items: { kind: string }[];
      onItemsChange: (items: unknown[]) => void;
    }) => (
      <View>
        <Text testID="photo-count">{items.length}</Text>
        <Pressable
          onPress={() =>
            onItemsChange([{ kind: 'new', uri: 'file:///photo.jpg', id: 'n1' }])
          }
        >
          <Text>pick-photo</Text>
        </Pressable>
        <Pressable onPress={() => onItemsChange([])}>
          <Text>clear-photo</Text>
        </Pressable>
      </View>
    ),
  };
});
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
  image_url: null,
  plate_loaded: false,
  base_weight_kg: null,
  weight_horns: 2,
  preset_count: 0,
} as GymMachineResponse;

const mockGoBack = jest.fn();

const renderScreen = (machineId?: string) =>
  render(
    <MachineFormScreen
      {...({
        navigation: { goBack: mockGoBack },
        route: { params: { machineId } },
      } as unknown as RootStackScreenProps<'MachineForm'>)}
    />
  );

beforeAll(async () => {
  await initializeI18n();
});
beforeEach(() => {
  jest.clearAllMocks();
  mockCreate.mockResolvedValue({ id: 'machine-new' });
  mockUpdate.mockResolvedValue({ id: 'machine-1' });
  mockSetImage.mockResolvedValue({});
  mockRemoveImage.mockResolvedValue({});
  jest.mocked(useGymMachines).mockReturnValue({
    machines: [machine],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useGymMachines>);
});

describe('MachineFormScreen (#3990)', () => {
  it('creates a machine and stores blank fields as null', async () => {
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), '  Leg press ');
    fireEvent.changeText(screen.getByLabelText('Number'), 'B02');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({
        name: 'Leg press',
        label: 'B02',
        brand: null,
        notes: null,
        plate_loaded: false,
        weight_horns: 2,
        base_weight_kg: null,
      })
    );
    expect(mockSetImage).not.toHaveBeenCalled();
    expect(mockRemoveImage).not.toHaveBeenCalled();
  });

  it('does not save without a name', () => {
    renderScreen();
    expect(screen.getByText('Enter a name.')).toBeTruthy();
    fireEvent.press(screen.getByText('Save'));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('edits a saved machine', async () => {
    renderScreen('machine-1');
    expect(screen.getByDisplayValue('Chest press')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Settings & notes'), 'Seat 5');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        id: 'machine-1',
        data: {
          name: 'Chest press',
          label: 'R04',
          brand: null,
          notes: 'Seat 5',
          plate_loaded: false,
          weight_horns: 2,
          base_weight_kg: null,
        },
      })
    );
  });

  it('saves a plate-loaded machine with its starting weight in kg', async () => {
    mockWeightUnit = 'lbs';
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), 'Leg press');
    fireEvent(screen.getByLabelText('Plate loaded'), 'valueChange', true);
    fireEvent.changeText(screen.getByLabelText('Starting weight (lb)'), '150');
    fireEvent.press(screen.getByLabelText('Fewer horns'));
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          plate_loaded: true,
          weight_horns: 1,
          // 150 lb, stored in kg to three decimals.
          base_weight_kg: 68.039,
        })
      )
    );
    mockWeightUnit = 'kg';
  });

  it('does not save a starting weight that is not a number', () => {
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), 'Leg press');
    fireEvent(screen.getByLabelText('Plate loaded'), 'valueChange', true);
    fireEvent.changeText(screen.getByLabelText('Starting weight (kg)'), 'abc');
    expect(screen.getByText('Enter a weight of 0 or more.')).toBeTruthy();
    fireEvent.press(screen.getByText('Save'));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('does not save a plate-loaded machine named after built-in equipment', () => {
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), 'Smith machine');
    fireEvent(screen.getByLabelText('Plate loaded'), 'valueChange', true);
    expect(screen.getByText(/another built-in equipment name/)).toBeTruthy();
    fireEvent.press(screen.getByText('Save'));
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('leaves the screen once the machine is saved', async () => {
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), 'Leg press');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1));
  });

  it('does not leave the screen a second time when Back was pressed while saving', async () => {
    let finishSave: (value: { id: string }) => void = () => {};
    mockCreate.mockReturnValue(
      new Promise((resolve) => {
        finishSave = resolve;
      })
    );
    const { unmount } = renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), 'Leg press');
    fireEvent.press(screen.getByText('Save'));
    // The person pressed Back: the form is gone before the save finished.
    unmount();
    await act(async () => {
      finishSave({ id: 'machine-new' });
    });
    expect(mockCreate).toHaveBeenCalled();
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('uploads a picked photo once the new machine is saved', async () => {
    renderScreen();
    fireEvent.changeText(screen.getByLabelText('Name'), 'Leg press');
    fireEvent.press(screen.getByText('pick-photo'));
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockSetImage).toHaveBeenCalledWith({
        id: 'machine-new',
        uri: 'file:///photo.jpg',
      })
    );
  });

  it('removes the photo of a saved machine when it was cleared', async () => {
    jest.mocked(useGymMachines).mockReturnValue({
      machines: [{ ...machine, image_url: '/uploads/gym_machines/m/a.jpg' }],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useGymMachines>);
    renderScreen('machine-1');
    expect(screen.getByTestId('photo-count').props.children).toBe(1);
    fireEvent.press(screen.getByText('clear-photo'));
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mockRemoveImage).toHaveBeenCalledWith('machine-1')
    );
    expect(mockSetImage).not.toHaveBeenCalled();
  });

  it('leaves an unchanged photo alone', async () => {
    jest.mocked(useGymMachines).mockReturnValue({
      machines: [{ ...machine, image_url: '/uploads/gym_machines/m/a.jpg' }],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useGymMachines>);
    renderScreen('machine-1');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockSetImage).not.toHaveBeenCalled();
    expect(mockRemoveImage).not.toHaveBeenCalled();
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
