import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  ExerciseEquipmentLink,
  PlateInventoryResponse,
} from '@workspace/shared';
import { PlateCalculatorDialog } from '@/components/PlateCalculator/PlateCalculatorDialog';
import { usePlateInventory } from '@/hooks/PlateInventory/usePlateInventory';

let mockMachines:
  { id: string; name: string; plate_loaded: boolean }[] | undefined;
jest.mock('@/hooks/PlateInventory/usePlateInventory', () => ({
  usePlateInventory: jest.fn(),
  usePlateMachines: () => mockMachines,
}));

let mockLinks: Map<string, ExerciseEquipmentLink> | undefined;
const mockSaveLink = jest.fn();
jest.mock('@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks', () => ({
  useExerciseEquipmentLinks: () => ({ data: mockLinks }),
  useSetExerciseEquipmentLinkMutation: () => ({
    mutate: mockSaveLink,
    isPending: false,
  }),
}));

let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockActingOnBehalf }),
}));

const EXERCISE = 'exercise-1';

const stored = (
  overrides: Partial<PlateInventoryResponse>
): PlateInventoryResponse => ({
  id: 'inv-1',
  user_id: 'user-1',
  weight_unit: 'kg',
  bars: [{ id: 'b1', name: null, kind: 'barbell', weight: 20 }],
  plates: [{ weight: 20, pairs: 1 }],
  collars_enabled: false,
  collar_weight: 0,
  created_at: '2026-10-24T00:00:00.000Z',
  updated_at: '2026-10-24T00:00:00.000Z',
  ...overrides,
});

const renderDialog = (
  props: Partial<React.ComponentProps<typeof PlateCalculatorDialog>> = {}
) =>
  render(
    <PlateCalculatorDialog
      open
      onOpenChange={jest.fn()}
      weightKg={100}
      weightUnit="kg"
      equipment={['barbell']}
      {...props}
    />
  );

describe('PlateCalculatorDialog', () => {
  beforeEach(() => {
    (usePlateInventory as jest.Mock).mockReturnValue({ data: null });
    mockLinks = undefined;
    mockMachines = undefined;
    mockActingOnBehalf = false;
    mockSaveLink.mockClear();
  });

  it('uses the standard kg set until an inventory is saved', () => {
    renderDialog();
    expect(screen.getByText('Target 100 kg')).toBeTruthy();
    expect(screen.getByText('1 × 25 kg')).toBeTruthy();
    expect(screen.getByText('1 × 15 kg')).toBeTruthy();
    expect(screen.getByText(/40 kg per side · 100 kg total/)).toBeTruthy();
  });

  it('loads pounds when the person works in pounds', () => {
    renderDialog({ weightKg: 102.0583, weightUnit: 'lbs' });
    // 225.0 lb shown, 45 lb bar: 90 lb per side is two 45s.
    expect(screen.getByText('Target 225 lbs')).toBeTruthy();
    expect(screen.getByText('2 × 45 lbs')).toBeTruthy();
  });

  it('never rounds: it names the nearest loadable weights', () => {
    (usePlateInventory as jest.Mock).mockReturnValue({
      data: stored({ plates: [{ weight: 20, pairs: 1 }] }),
    });
    renderDialog({ weightKg: 70 });
    expect(
      screen.getByText('Your plates cannot make exactly 70 kg.')
    ).toBeTruthy();
    expect(screen.getByText('Nearest below: 60 kg')).toBeTruthy();
    expect(screen.getByText('10 kg short of the target')).toBeTruthy();
    expect(
      screen.getByText('The target is heavier than your plates can load.')
    ).toBeTruthy();
  });

  it('says so when the target is lighter than the bar', () => {
    renderDialog({ weightKg: 15 });
    expect(
      screen.getByText(
        'The target is lighter than the empty bar, collars included.'
      )
    ).toBeTruthy();
    expect(screen.getByText('Nearest above: 20 kg')).toBeTruthy();
  });

  it('counts collars when the inventory does', () => {
    (usePlateInventory as jest.Mock).mockReturnValue({
      data: stored({
        plates: [
          { weight: 25, pairs: 1 },
          { weight: 10, pairs: 1 },
          { weight: 2.5, pairs: 1 },
        ],
        collars_enabled: true,
        collar_weight: 2.5,
      }),
    });
    renderDialog({ weightKg: 100 });
    expect(screen.getByText(/collars 5 kg/)).toBeTruthy();
    expect(screen.getByText(/37.5 kg per side/)).toBeTruthy();
  });

  it('asks for a weight when the set has none', () => {
    renderDialog({ weightKg: null });
    expect(
      screen.getAllByText('Enter a weight for the set first.').length
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/per side/)).toBeNull();
  });

  it('suggests the EZ bar for EZ bar exercises', async () => {
    (usePlateInventory as jest.Mock).mockReturnValue({
      data: stored({
        bars: [
          { id: 'b1', name: null, kind: 'barbell', weight: 20 },
          { id: 'b2', name: null, kind: 'ez', weight: 7.5 },
        ],
        plates: [{ weight: 10, pairs: 2 }],
      }),
    });
    renderDialog({ weightKg: 27.5, equipment: ['e-z curl bar'] });
    await waitFor(() =>
      expect(screen.getByText(/10 kg per side/)).toBeTruthy()
    );
    expect(screen.getByRole('combobox').textContent).toContain('EZ bar');
  });

  describe('plate-loaded machines', () => {
    afterEach(() => {
      mockMachines = undefined;
    });

    it('loads the linked machine on one horn after its starting weight', () => {
      (usePlateInventory as jest.Mock).mockReturnValue({
        data: stored({ plates: [{ weight: 20, pairs: 2 }] }),
      });
      renderDialog({
        equipment: ['machine'],
        machine: {
          name: 'Leg press',
          plate_loaded: true,
          base_weight_kg: 20,
          weight_horns: 1,
        },
      });
      expect(screen.getByText('Starting weight 20 kg')).toBeTruthy();
      expect(
        screen.getByLabelText('Plates on each horn').textContent
      ).toContain('4 × 20 kg');
      expect(screen.queryByLabelText('Bar')).toBeNull();
    });

    it('loads the plate-loaded machine linked to the exercise', () => {
      (usePlateInventory as jest.Mock).mockReturnValue({
        data: stored({ plates: [{ weight: 20, pairs: 2 }] }),
      });
      mockMachines = [{ id: 'm1', name: 'Hack squat', plate_loaded: true }];
      mockLinks = new Map([
        [
          EXERCISE,
          { exercise_id: EXERCISE, bar_id: null, gym_machine_id: 'm1' },
        ],
      ]);
      renderDialog({
        equipment: ['machine'],
        weightKg: 80,
        exerciseId: EXERCISE,
      });
      expect(
        screen.getByText(/Hack squat · starting weight 0 kg · 2 horns/)
      ).toBeTruthy();
    });

    it('never picks a machine by its name', () => {
      mockMachines = [{ id: 'm1', name: 'Hack squat', plate_loaded: true }];
      renderDialog({
        equipment: ['Hack squat', 'barbell'],
        exerciseId: EXERCISE,
      });
      expect(screen.queryByText(/Hack squat · starting weight/)).toBeNull();
      expect(screen.getByText(/40 kg per side/)).toBeTruthy();
    });
  });

  describe('remember for this exercise', () => {
    const twoBars = () =>
      (usePlateInventory as jest.Mock).mockReturnValue({
        data: stored({
          bars: [
            { id: 'b1', name: null, kind: 'barbell', weight: 20 },
            { id: 'ssb', name: 'Safety squat bar', kind: 'other', weight: 30 },
          ],
          plates: [{ weight: 20, pairs: 2 }],
        }),
      });

    it('starts from the linked bar and shows it as remembered', () => {
      twoBars();
      mockLinks = new Map([
        [
          EXERCISE,
          { exercise_id: EXERCISE, bar_id: 'ssb', gym_machine_id: null },
        ],
      ]);
      renderDialog({ weightKg: 70, exerciseId: EXERCISE });
      expect(screen.getByRole('combobox').textContent).toContain(
        'Safety squat bar'
      );
      const remember = screen.getByRole('checkbox', {
        name: 'Remember for this exercise',
      });
      expect(remember.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(remember);
      expect(mockSaveLink).toHaveBeenCalledWith({
        exerciseId: EXERCISE,
        link: null,
      });
    });

    it('keeps the bar on screen after unticking, once the link is gone', () => {
      twoBars();
      mockLinks = new Map([
        [
          EXERCISE,
          { exercise_id: EXERCISE, bar_id: 'ssb', gym_machine_id: null },
        ],
      ]);
      const view = renderDialog({ weightKg: 70, exerciseId: EXERCISE });
      fireEvent.click(
        screen.getByRole('checkbox', { name: 'Remember for this exercise' })
      );
      // The cleared link arrives; the calculation stays on the same bar.
      mockLinks = new Map();
      view.rerender(
        <PlateCalculatorDialog
          open
          onOpenChange={jest.fn()}
          weightKg={70}
          weightUnit="kg"
          equipment={['barbell']}
          exerciseId={EXERCISE}
        />
      );
      expect(screen.getByRole('combobox').textContent).toContain(
        'Safety squat bar'
      );
    });

    it('saves the bar shown when ticked', () => {
      twoBars();
      renderDialog({ weightKg: 60, exerciseId: EXERCISE });
      const remember = screen.getByRole('checkbox', {
        name: 'Remember for this exercise',
      });
      expect(remember.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(remember);
      expect(mockSaveLink).toHaveBeenCalledWith({
        exerciseId: EXERCISE,
        link: { bar_id: 'b1' },
      });
    });

    it('is not offered without an exercise, while acting for someone, or for a preset machine', () => {
      twoBars();
      const { unmount } = renderDialog({ weightKg: 60 });
      expect(screen.queryByRole('checkbox')).toBeNull();
      unmount();

      mockActingOnBehalf = true;
      const second = renderDialog({ weightKg: 60, exerciseId: EXERCISE });
      expect(screen.queryByRole('checkbox')).toBeNull();
      second.unmount();

      mockActingOnBehalf = false;
      renderDialog({
        exerciseId: EXERCISE,
        machine: { name: 'Leg press', plate_loaded: true, weight_horns: 2 },
      });
      expect(screen.queryByRole('checkbox')).toBeNull();
    });
  });
});
