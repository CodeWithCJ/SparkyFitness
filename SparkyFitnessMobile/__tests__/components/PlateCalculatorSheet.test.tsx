import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  nextLoadableWeight,
  plateCalcInputFor,
  presetInventory,
  suggestBar,
  type PlateInventoryConfig,
} from '@workspace/shared';
import { formatPlateWeight } from '../../src/utils/plateFormat';
import PlateCalculatorSheet from '../../src/components/PlateCalculatorSheet';
import { usePlateInventory } from '../../src/hooks/usePlateInventory';
import { initializeI18n } from '../../src/localization/i18n';

// usePlateSetup reads the same mocked inventory; the machine comes from the
// preset `machine` a test passes or the exercise's link to a listed machine.
let mockPlateMachines: { id: string; name: string; plate_loaded: boolean }[] =
  [];
let mockLink: { bar_id: string | null; gym_machine_id: string | null } | null =
  null;
let mockEquipmentLoading = false;
jest.mock('../../src/hooks/usePlateInventory', () => {
  const usePlateInventory = jest.fn();
  const { plateMachineFor } = jest.requireActual('@workspace/shared');
  return {
    usePlateInventory,
    usePlateSetup: (
      unit: 'kg' | 'lbs',
      presetMachine: unknown,
      exerciseId: string | null | undefined
    ) => {
      const link = exerciseId ? mockLink : null;
      return {
        ...usePlateInventory(unit),
        machine: plateMachineFor(presetMachine, link, mockPlateMachines),
        link,
        equipmentLoading: exerciseId != null && mockEquipmentLoading,
      };
    },
  };
});
jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: () => ({ machines: mockPlateMachines }),
}));
const mockSaveLink = jest.fn();
jest.mock('../../src/hooks/useExerciseEquipmentLinks', () => ({
  useSetExerciseEquipmentLinkMutation: () => ({
    mutate: mockSaveLink,
    isPending: false,
  }),
}));

const mockInventory = (inventory: PlateInventoryConfig) =>
  jest.mocked(usePlateInventory).mockReturnValue({
    inventory,
    hasSaved: true,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof usePlateInventory>);

const renderSheet = (
  props: Partial<React.ComponentProps<typeof PlateCalculatorSheet>> = {}
) =>
  render(
    <PlateCalculatorSheet
      visible
      onClose={jest.fn()}
      targetWeight={100}
      weightUnit="kg"
      equipment={['barbell']}
      {...props}
    />
  );

beforeAll(async () => {
  await initializeI18n('en');
});
beforeEach(() => {
  mockPlateMachines = [];
  mockLink = null;
  mockEquipmentLoading = false;
  mockSaveLink.mockClear();
  mockInventory(presetInventory('kg'));
});

describe('PlateCalculatorSheet', () => {
  it('loads a switched lb exercise from the standard lb plates when the saved plates are kg (#4049)', () => {
    mockInventory(presetInventory('kg'));
    renderSheet({
      targetWeight: 135,
      weightUnit: 'lbs',
      preferredWeightUnit: 'kg',
    });
    // 135 lb on the standard 45 lb bar is one 45 lb plate a side.
    expect(screen.getByText('45 · 45 lb per side')).toBeTruthy();
  });

  it('keeps converting the saved plates when the exercise is not switched', () => {
    mockInventory(presetInventory('kg'));
    renderSheet({ targetWeight: 135, weightUnit: 'lbs' });
    // 135 lb is 61.2 kg, which the kg plates can not make exactly.
    expect(screen.queryByText('45 · 45 lb per side')).toBeNull();
  });

  it('asks for a weight when the set has none', () => {
    renderSheet({ targetWeight: null });
    expect(screen.getByText('Enter a weight for the set first.')).toBeTruthy();
    expect(screen.queryByText(/per side/)).toBeNull();
  });

  it('is a bottom sheet with a Done pill that closes it, like the workout menu', () => {
    const onClose = jest.fn();
    renderSheet({ onClose });
    expect(screen.getByText('Plate calculator')).toBeTruthy();
    expect(screen.getByTestId('focus-sheet')).toBeTruthy();
    expect(screen.getByTestId('plate-calculator-drawing')).toBeTruthy();
    fireEvent.press(screen.getByText('Done'));
    fireEvent.press(screen.getByTestId('focus-sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('loads a plate-loaded machine on its horns after the starting weight', () => {
    renderSheet({
      targetWeight: 100,
      equipment: ['machine'],
      machine: {
        name: 'Leg press',
        plate_loaded: true,
        base_weight_kg: 20,
        weight_horns: 1,
      },
    });
    expect(screen.getByText('One horn of Leg press')).toBeTruthy();
    // 80 kg of plates on the one horn: 25 + 25 + 15 + 15.
    expect(screen.getByText(/per horn/)).toBeTruthy();
    expect(
      screen.getByText('20 kg starting weight + 80 kg of plates on 1 horn.')
    ).toBeTruthy();
    expect(screen.queryByText(/One side of the bar/)).toBeNull();
  });

  it('loads the plate-loaded machine linked to the exercise', () => {
    mockPlateMachines = [{ id: 'm1', name: 'Hack squat', plate_loaded: true }];
    mockLink = { bar_id: null, gym_machine_id: 'm1' };
    renderSheet({ targetWeight: 100, exerciseId: 'e1' });
    expect(screen.getByText('One horn of Hack squat')).toBeTruthy();
  });

  it('never picks a machine by its name', () => {
    mockPlateMachines = [{ id: 'm1', name: 'Hack squat', plate_loaded: true }];
    renderSheet({ targetWeight: 100, equipment: ['Hack squat', 'barbell'] });
    expect(screen.getByText('One side of the bar')).toBeTruthy();
  });

  describe('remember for this exercise', () => {
    it('starts from the linked bar and clears the link when turned off', () => {
      mockLink = { bar_id: 'preset-trap', gym_machine_id: null };
      renderSheet({ targetWeight: 82.5, exerciseId: 'e1' });
      expect(
        screen.getByText(/25 kg bar \+ 57\.5 kg of plates\./)
      ).toBeTruthy();
      const remember = screen.getByLabelText('Remember for this exercise');
      expect(remember.props.value).toBe(true);
      fireEvent(remember, 'valueChange', false);
      expect(mockSaveLink).toHaveBeenCalledWith(
        { exerciseId: 'e1', link: null },
        expect.anything()
      );
    });

    it('keeps the bar on screen after turning off, once the link is gone', () => {
      mockLink = { bar_id: 'preset-trap', gym_machine_id: null };
      const view = renderSheet({ targetWeight: 82.5, exerciseId: 'e1' });
      fireEvent(
        screen.getByLabelText('Remember for this exercise'),
        'valueChange',
        false
      );
      // The cleared link arrives; the calculation stays on the trap bar.
      mockLink = null;
      view.rerender(
        <PlateCalculatorSheet
          visible
          onClose={jest.fn()}
          targetWeight={82.5}
          weightUnit="kg"
          equipment={['barbell']}
          exerciseId="e1"
        />
      );
      expect(
        screen.getByText(/25 kg bar \+ 57\.5 kg of plates\./)
      ).toBeTruthy();
    });

    it('saves the bar or machine picked from the chips', () => {
      mockPlateMachines = [
        { id: 'm1', name: 'Hack squat', plate_loaded: true },
      ];
      renderSheet({ targetWeight: 82.5, exerciseId: 'e1' });
      const remember = screen.getByLabelText('Remember for this exercise');
      expect(remember.props.value).toBe(false);
      fireEvent.press(screen.getByText('Hack squat'));
      fireEvent(
        screen.getByLabelText('Remember for this exercise'),
        'valueChange',
        true
      );
      expect(mockSaveLink).toHaveBeenCalledWith(
        { exerciseId: 'e1', link: { gym_machine_id: 'm1' } },
        expect.anything()
      );
    });

    it('is not offered for a bar of the other unit the person does not have', () => {
      // Saved kg plates with only a custom bar; the lb exercise loads from
      // the standard lb set, whose bars are not saved.
      mockInventory({
        ...presetInventory('kg'),
        bars: [{ id: 'bar-ssb', name: 'SSB', kind: 'barbell', weight: 30 }],
      });
      renderSheet({
        targetWeight: 135,
        weightUnit: 'lbs',
        preferredWeightUnit: 'kg',
        exerciseId: 'e1',
      });
      expect(screen.getByText('45 · 45 lb per side')).toBeTruthy();
      expect(screen.queryByLabelText('Remember for this exercise')).toBeNull();
    });

    it('is not offered for the other unit standard bar sharing a saved id', () => {
      // The saved kg standard bars have the same ids as the lb ones shown.
      mockInventory(presetInventory('kg'));
      renderSheet({
        targetWeight: 135,
        weightUnit: 'lbs',
        preferredWeightUnit: 'kg',
        exerciseId: 'e1',
      });
      expect(screen.getByText('45 · 45 lb per side')).toBeTruthy();
      expect(screen.queryByLabelText('Remember for this exercise')).toBeNull();
      expect(mockSaveLink).not.toHaveBeenCalled();
    });

    it('loads the remembered bar, converted, on a switched exercise', () => {
      // Saved kg plates with a remembered 30 kg bar; the lb exercise loads the
      // standard lb plates on that bar, as its warm-ups do.
      mockInventory({
        ...presetInventory('kg'),
        bars: [{ id: 'bar-ssb', name: 'SSB', kind: 'barbell', weight: 30 }],
      });
      mockLink = { bar_id: 'bar-ssb', gym_machine_id: null };
      renderSheet({
        targetWeight: 135,
        weightUnit: 'lbs',
        preferredWeightUnit: 'kg',
        exerciseId: 'e1',
      });
      // The remembered bar is in the lb set, at its own weight.
      expect(screen.getByText('SSB 66.139 lb')).toBeTruthy();
      expect(screen.queryByText('45 · 45 lb per side')).toBeNull();
      const remember = screen.getByLabelText('Remember for this exercise');
      expect(remember.props.value).toBe(true);
      fireEvent(remember, 'valueChange', false);
      expect(mockSaveLink).toHaveBeenCalledWith(
        { exerciseId: 'e1', link: null },
        expect.anything()
      );
    });

    it('is not offered without an exercise or for a preset machine', () => {
      renderSheet({ targetWeight: 82.5 });
      expect(screen.queryByLabelText('Remember for this exercise')).toBeNull();
      renderSheet({
        targetWeight: 100,
        exerciseId: 'e1',
        machine: { name: 'Leg press', plate_loaded: true, weight_horns: 2 },
      });
      expect(screen.queryByLabelText('Remember for this exercise')).toBeNull();
    });
  });

  it('offers no other weight while the exercise link is still loading', () => {
    mockEquipmentLoading = true;
    renderSheet({ targetWeight: 100, exerciseId: 'e1' });
    expect(
      screen.getByLabelText('Next weight').props.accessibilityState.disabled
    ).toBe(true);
    expect(
      screen.getByLabelText('Previous weight').props.accessibilityState.disabled
    ).toBe(true);
  });

  it('offers Use only when the caller can write the weight', () => {
    renderSheet();
    expect(screen.queryByTestId('plate-use-weight')).toBeNull();
  });

  describe('appearance', () => {
    it('shows the target, the plates per side and the inventory link', () => {
      renderSheet({
        targetWeight: 100,
        exerciseName: 'Bench Press',
        setNumber: 2,
      });
      expect(screen.getByText('100 kg')).toBeTruthy();
      expect(
        screen.getByText('Target weight · Bench Press · set 2')
      ).toBeTruthy();
      expect(screen.getByText(/per side$/)).toBeTruthy();
      expect(screen.getByText('One side of the bar')).toBeTruthy();
      expect(screen.queryByText('Plates you own')).toBeNull();
      expect(screen.getByText('Edit plate inventory')).toBeTruthy();
    });

    it('names the nearest loadable weights when the target cannot be made', () => {
      mockInventory({
        ...presetInventory('kg'),
        plates: [{ weight: 20, pairs: 1 }],
      });
      renderSheet({ targetWeight: 70 });
      expect(screen.getByText("When the weight can't be made")).toBeTruthy();
      expect(screen.getByText(/Nearest below: 60 kg/)).toBeTruthy();
    });

    it('summarises the load in kg under the drawing', () => {
      renderSheet({ targetWeight: 82.5 });
      expect(
        screen.getByText('25 + 5 + 1.25 · 31.25 kg per side')
      ).toBeTruthy();
      expect(
        screen.getByText(/20 kg bar \+ 62\.5 kg of plates\./)
      ).toBeTruthy();
      expect(screen.getByText('82.5 kg')).toBeTruthy();
      expect(screen.getByLabelText('Per side: 25, 5, 1.25 kg')).toBeTruthy();
    });

    it('summarises the load in lb, never writing lbs', () => {
      mockInventory({
        ...presetInventory('lbs'),
        plates: [
          { weight: 45, pairs: 2 },
          { weight: 10, pairs: 2 },
        ],
      });
      renderSheet({ targetWeight: 225, weightUnit: 'lbs' });
      expect(screen.getByText('45 + 45 · 90 lb per side')).toBeTruthy();
      expect(screen.getByText(/45 lb bar \+ 180 lb of plates\./)).toBeTruthy();
      expect(screen.getByText('225 lb')).toBeTruthy();
      expect(screen.getByLabelText('Per side: 45, 45 lb')).toBeTruthy();
    });

    it('switches bars from the chips under the drawing', () => {
      renderSheet({ targetWeight: 82.5 });
      expect(screen.getByText('Barbell 20 kg')).toBeTruthy();
      fireEvent.press(screen.getByText("Women's bar 15 kg"));
      expect(
        screen.getByText(/15 kg bar \+ 67\.5 kg of plates\./)
      ).toBeTruthy();
      fireEvent.press(screen.getByText('Trap bar 25 kg'));
      expect(
        screen.getByText(/25 kg bar \+ 57\.5 kg of plates\./)
      ).toBeTruthy();
    });

    it('shows no bar chips when there is only one bar', () => {
      const inventory = presetInventory('kg');
      mockInventory({ ...inventory, bars: inventory.bars.slice(0, 1) });
      renderSheet({ targetWeight: 82.5 });
      expect(screen.queryByRole('radiogroup')).toBeNull();
    });

    describe('stepping the target and using it', () => {
      it('steps to the next loadable weights and offers to use the result', () => {
        const onUseWeight = jest.fn();
        renderSheet({ targetWeight: 82.5, onUseWeight });
        expect(screen.getByText('82 kg')).toBeTruthy();
        expect(screen.getByText('83.5 kg')).toBeTruthy();
        // Use is there for the set's own weight too.
        expect(screen.getByText('Use 82.5 kg')).toBeTruthy();

        fireEvent.press(screen.getByLabelText('Next weight'));
        expect(screen.getByTestId('plate-target-weight')).toHaveTextContent(
          '83.5 kg'
        );
        expect(
          screen.getByText(/20 kg bar \+ 63\.5 kg of plates\./)
        ).toBeTruthy();
        fireEvent.press(screen.getByText('Use 83.5 kg'));
        expect(onUseWeight).toHaveBeenCalledWith(83.5);

        fireEvent.press(screen.getByLabelText('Previous weight'));
        fireEvent.press(screen.getByLabelText('Previous weight'));
        expect(screen.getByTestId('plate-target-weight')).toHaveTextContent(
          '82 kg'
        );
      });

      it('shows the set weight as the target with its neighbouring loadable weights', () => {
        renderSheet({ targetWeight: 85 });
        expect(screen.getByTestId('plate-target-weight')).toHaveTextContent(
          '85 kg'
        );
        const input = plateCalcInputFor(
          presetInventory('kg'),
          suggestBar(['barbell'], presetInventory('kg').bars)!,
          85,
          'kg'
        );
        const lighter = nextLoadableWeight(input, 'down');
        const heavier = nextLoadableWeight(input, 'up');
        expect(
          screen.getByText(`${formatPlateWeight(lighter!)} kg`)
        ).toBeTruthy();
        expect(
          screen.getByText(`${formatPlateWeight(heavier!)} kg`)
        ).toBeTruthy();
      });

      it('moves the target with the nearby weight buttons', () => {
        const onUseWeight = jest.fn();
        renderSheet({ targetWeight: 82.5, onUseWeight });
        fireEvent.press(screen.getByText('82 kg'));
        expect(screen.getByTestId('plate-target-weight')).toHaveTextContent(
          '82 kg'
        );
        fireEvent.press(screen.getByText('Use 82 kg'));
        expect(onUseWeight).toHaveBeenCalledWith(82);
      });

      it('stops at the bar and at the heaviest load', () => {
        mockInventory({
          ...presetInventory('kg'),
          plates: [{ weight: 20, pairs: 1 }],
        });
        renderSheet({ targetWeight: 20 });
        expect(
          screen.getByLabelText('Previous weight').props.accessibilityState
            .disabled
        ).toBe(true);
        fireEvent.press(screen.getByLabelText('Next weight'));
        expect(screen.getByTestId('plate-target-weight')).toHaveTextContent(
          '60 kg'
        );
        expect(
          screen.getByLabelText('Next weight').props.accessibilityState.disabled
        ).toBe(true);
      });

      it('steps in lb', () => {
        mockInventory({
          ...presetInventory('lbs'),
          plates: [
            { weight: 45, pairs: 2 },
            { weight: 10, pairs: 2 },
          ],
        });
        const onUseWeight = jest.fn();
        renderSheet({
          targetWeight: 225,
          weightUnit: 'lbs',
          onUseWeight,
        });
        expect(screen.getByText('175 lb')).toBeTruthy();
        expect(screen.getByText('245 lb')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Next weight'));
        fireEvent.press(screen.getByText('Use 245 lb'));
        expect(onUseWeight).toHaveBeenCalledWith(245);
      });

      it('shows nearest below and above, not nearby weights, for a weight that cannot be made', () => {
        mockInventory({
          ...presetInventory('kg'),
          plates: [{ weight: 20, pairs: 1 }],
        });
        renderSheet({ targetWeight: 70 });
        expect(screen.queryByText('Nearby weights you can load')).toBeNull();
        expect(screen.getByText("When the weight can't be made")).toBeTruthy();
      });
    });
  });
});
