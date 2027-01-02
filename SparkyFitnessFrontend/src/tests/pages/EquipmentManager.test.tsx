import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { GymMachineResponse, ShoeResponse } from '@workspace/shared';
import { renderWithClient } from '../test-utils';
import EquipmentManager from '@/pages/Exercises/EquipmentManager';
import { useShoes } from '@/hooks/Shoes/useShoes';

jest.mock('@/hooks/Shoes/useShoes', () => ({
  useShoes: jest.fn(),
  useGarminGear: () => ({ data: undefined }),
  useCreateShoeMutation: () => ({
    mutateAsync: jest.fn(),
    isPending: false,
  }),
  useUpdateShoeMutation: () => ({
    mutate: mockUpdate,
    mutateAsync: jest.fn(),
    isPending: false,
  }),
  useDeleteShoeMutation: () => ({ mutate: jest.fn() }),
}));

const mockDeleteMachine = jest.fn();
const mockCreateMachine = jest.fn();
const mockUpdateMachine = jest.fn();
const mockSetMachineImage = jest.fn();
const mockDeleteMachineImage = jest.fn();
let mockMachines: GymMachineResponse[] = [];

jest.mock('@/hooks/GymMachines/useGymMachines', () => ({
  useGymMachines: () => ({
    data: mockMachines,
    isLoading: false,
    isError: false,
  }),
  useCreateGymMachineMutation: () => ({
    mutateAsync: mockCreateMachine,
    isPending: false,
  }),
  useUpdateGymMachineMutation: () => ({
    mutateAsync: mockUpdateMachine,
    isPending: false,
  }),
  useDeleteGymMachineMutation: () => ({ mutate: mockDeleteMachine }),
  useSetGymMachineImageMutation: () => ({
    mutateAsync: mockSetMachineImage,
    isPending: false,
  }),
  useDeleteGymMachineImageMutation: () => ({
    mutateAsync: mockDeleteMachineImage,
    isPending: false,
  }),
}));

jest.mock('@/hooks/PlateInventory/usePlateInventory', () => ({
  usePlateInventory: () => ({ data: null, isLoading: false }),
  useSavePlateInventoryMutation: () => ({
    mutateAsync: jest.fn(),
    isPending: false,
  }),
  useResetPlateInventoryMutation: () => ({ mutate: jest.fn() }),
}));

let mockWeightUnit = 'kg';
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: mockWeightUnit,
    distanceUnit: 'km',
    convertDistance: (value: number) => value,
  }),
}));

jest.mock('@/hooks/Bikes/useBikes', () => ({
  useBikes: () => ({ data: [], isLoading: false }),
  useCreateBikeMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateBikeMutation: () => ({
    mutate: jest.fn(),
    mutateAsync: jest.fn(),
    isPending: false,
  }),
  useDeleteBikeMutation: () => ({ mutate: jest.fn() }),
}));

const mockUpdate = jest.fn();
let mockCanWrite = true;
let mockActingOnBehalf = false;

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    hasWritePermission: () => mockCanWrite,
    isActingOnBehalf: mockActingOnBehalf,
  }),
}));

const shoe = (overrides: Partial<ShoeResponse>): ShoeResponse => ({
  id: 'shoe-1',
  user_id: 'user-1',
  name: 'Pegasus 41',
  brand: 'Nike',
  model: null,
  nickname: null,
  garmin_gear_uuid: null,
  purchase_date: null,
  purchase_price: null,
  starting_distance_km: 0,
  retirement_distance_km: 800,
  status: 'active',
  is_default: false,
  retired_at: null,
  created_at: '2026-10-01T00:00:00.000Z',
  updated_at: '2026-10-01T00:00:00.000Z',
  logged_distance_km: 120,
  total_distance_km: 120,
  run_count: 12,
  last_used_date: '2026-10-10',
  is_worn_out: false,
  ...overrides,
});

describe('Shoes page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanWrite = true;
    mockActingOnBehalf = false;
    mockMachines = [];
  });

  it('lists the standard bars and plates until the person saves their own', () => {
    (useShoes as jest.Mock).mockReturnValue({ data: [], isLoading: false });
    renderWithClient(<EquipmentManager />);
    expect(screen.getByText('Plates & bars')).toBeTruthy();
    expect(screen.getByText(/Using the standard set/)).toBeTruthy();
    expect(screen.getByText(/Barbell 20 kg/)).toBeTruthy();
    expect(screen.getByText(/25 kg × 2/)).toBeTruthy();
  });

  it('hides the plate editor from a read-only delegate', () => {
    mockCanWrite = false;
    (useShoes as jest.Mock).mockReturnValue({ data: [], isLoading: false });
    renderWithClient(<EquipmentManager />);
    expect(screen.getByText('Plates & bars')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('leaves out the plate section when acting on behalf of someone', () => {
    mockActingOnBehalf = true;
    (useShoes as jest.Mock).mockReturnValue({ data: [], isLoading: false });
    renderWithClient(<EquipmentManager />);
    expect(screen.queryByText('Plates & bars')).toBeNull();
  });

  it('shows the empty state when there are no shoes', () => {
    (useShoes as jest.Mock).mockReturnValue({ data: [], isLoading: false });
    renderWithClient(<EquipmentManager />);
    expect(screen.getByText(/No shoes yet/i)).toBeTruthy();
  });

  it('shows mileage, a worn-out badge, and retires a pair', () => {
    (useShoes as jest.Mock).mockReturnValue({
      data: [
        shoe({ total_distance_km: 812, is_worn_out: true }),
        shoe({ id: 'shoe-2', name: 'Old pair', status: 'retired' }),
      ],
      isLoading: false,
    });
    renderWithClient(<EquipmentManager />);

    expect(screen.getByText('812.0 km')).toBeTruthy();
    expect(screen.getByText('Worn out')).toBeTruthy();
    expect(screen.getByText('Old pair')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Retire' })[0]!);
    expect(mockUpdate).toHaveBeenCalledWith({
      id: 'shoe-1',
      data: { status: 'retired' },
    });
  });

  it('prompts to retire a worn-out pair, but not one under its limit', () => {
    (useShoes as jest.Mock).mockReturnValue({
      data: [
        shoe({ total_distance_km: 812, is_worn_out: true }),
        shoe({ id: 'shoe-3', name: 'Fresh pair' }),
        shoe({
          id: 'shoe-4',
          name: 'Retired worn',
          status: 'retired',
          is_worn_out: true,
        }),
      ],
      isLoading: false,
    });
    renderWithClient(<EquipmentManager />);

    expect(screen.getAllByText(/has reached its limit/i)).toHaveLength(1);
  });

  it('shows a read-only delegate the mileage but no write controls', () => {
    mockCanWrite = false;
    (useShoes as jest.Mock).mockReturnValue({
      data: [shoe({ total_distance_km: 812, is_worn_out: true })],
      isLoading: false,
    });
    renderWithClient(<EquipmentManager />);

    expect(screen.getByText('812.0 km')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add shoe' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retire' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByText(/has reached its limit/i)).toBeNull();
  });

  describe('machines (#3990)', () => {
    const machine = (
      overrides: Partial<GymMachineResponse>
    ): GymMachineResponse => ({
      id: 'machine-1',
      user_id: 'user-1',
      name: 'Chest press',
      label: 'R04',
      brand: 'gym80',
      notes: 'Seat 4, low grip',
      image_url: null,
      plate_loaded: false,
      base_weight_kg: null,
      weight_horns: 2,
      weight_stack: null,
      preset_count: 2,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      ...overrides,
    });

    // DataTable renders a desktop table and mobile cards at once (CSS picks
    // one), so each value appears more than once in jsdom.
    const openRowMenu = () => {
      const trigger = screen.getAllByRole('button', { name: /open menu/i })[0]!;
      fireEvent.pointerDown(trigger, {
        button: 0,
        ctrlKey: false,
        pointerId: 1,
      });
      fireEvent.click(trigger);
    };

    beforeEach(() => {
      (useShoes as jest.Mock).mockReturnValue({ data: [], isLoading: false });
    });

    it('shows the empty state and an add button in the card header', () => {
      renderWithClient(<EquipmentManager />);
      expect(screen.getByText('Machines')).toBeTruthy();
      expect(screen.getByText(/No machines yet/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Add machine' })).toBeTruthy();
    });

    it('opens the machine form from the card header', () => {
      renderWithClient(<EquipmentManager />);
      fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
      expect(screen.getByText(/Save a machine from your gym/)).toBeTruthy();
    });

    it('shows the weight stack span of each machine, or a dash without one', () => {
      mockMachines = [
        machine({
          weight_stack: {
            unit: 'kg',
            ranges: [
              { from: 4, step: 4, to: 24 },
              { from: 29, step: 5, to: 109 },
            ],
            add_ons: [],
          },
        }),
        machine({ id: 'machine-2', name: 'Leg press', label: 'B02' }),
      ];
      renderWithClient(<EquipmentManager />);
      expect(screen.getAllByText('4–109 kg').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Weight stack').length).toBeGreaterThan(0);
    });

    it('lists machines in a searchable table', () => {
      mockMachines = [
        machine({}),
        machine({ id: 'machine-2', name: 'Leg press', label: 'B02' }),
      ];
      renderWithClient(<EquipmentManager />);
      expect(screen.getAllByText('Chest press').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Seat 4, low grip').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Leg press').length).toBeGreaterThan(0);

      fireEvent.change(screen.getByPlaceholderText('Search machines...'), {
        target: { value: 'b02' },
      });
      expect(screen.queryAllByText('Chest press')).toHaveLength(0);
      expect(screen.getAllByText('Leg press').length).toBeGreaterThan(0);
    });

    it('still shows machines when acting on behalf of someone', () => {
      mockActingOnBehalf = true;
      mockMachines = [machine({ label: null })];
      renderWithClient(<EquipmentManager />);
      expect(screen.getAllByText('Chest press').length).toBeGreaterThan(0);
    });

    it('keeps a stored starting weight that was not edited, in lb', async () => {
      mockWeightUnit = 'lbs';
      mockUpdateMachine.mockResolvedValue({ id: 'machine-1' });
      mockMachines = [machine({ plate_loaded: true, base_weight_kg: 68 })];
      try {
        renderWithClient(<EquipmentManager />);
        openRowMenu();
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
        // 68 kg shows as 149.91 lb; only the name changes.
        expect(await screen.findByDisplayValue('149.91')).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: 'Leg press' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() =>
          expect(mockUpdateMachine).toHaveBeenCalledWith(
            expect.objectContaining({
              data: expect.objectContaining({
                name: 'Leg press',
                base_weight_kg: 68,
              }),
            })
          )
        );
      } finally {
        mockWeightUnit = 'kg';
      }
    });

    it('asks before deleting a machine', async () => {
      mockMachines = [machine({})];
      renderWithClient(<EquipmentManager />);
      openRowMenu();
      fireEvent.click((await screen.findAllByText('Delete'))[0]!);
      expect(mockDeleteMachine).not.toHaveBeenCalled();
      expect(screen.getByText('Delete this machine?')).toBeTruthy();
    });

    it('gives a read-only delegate no machine controls', () => {
      mockCanWrite = false;
      mockMachines = [machine({})];
      renderWithClient(<EquipmentManager />);
      expect(screen.getAllByText('Chest press').length).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: 'Add machine' })).toBeNull();
      expect(
        screen.queryAllByRole('button', { name: /open menu/i })
      ).toHaveLength(0);
    });

    describe('fixed weights', () => {
      const rack = (overrides: Partial<GymMachineResponse> = {}) =>
        machine({
          id: 'rack-1',
          kind: 'fixed_weight',
          name: 'Dumbbells rack 1',
          label: null,
          weight_stack: {
            unit: 'kg',
            ranges: [{ from: 7.5, step: 2.5, to: 50 }],
            add_ons: [],
          },
          ...overrides,
        });

      it('lists them in their own section, not among the machines', () => {
        mockMachines = [rack()];
        renderWithClient(<EquipmentManager />);
        expect(screen.getByText('Dumbbells rack 1')).toBeTruthy();
        expect(screen.getByText('7.5–50 kg')).toBeTruthy();
        expect(screen.getByText(/No machines yet/)).toBeTruthy();
      });

      it('saves a new set only once it has a name and weights', async () => {
        mockCreateMachine.mockResolvedValue({ id: 'rack-new' });
        renderWithClient(<EquipmentManager />);
        fireEvent.click(
          screen.getByRole('button', { name: 'Add fixed weights' })
        );
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: ' Kettlebells ' },
        });
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();
        for (const [field, value] of [
          ['From', '8'],
          ['Step', '4'],
          ['To', '32'],
        ]) {
          fireEvent.change(screen.getByLabelText(`Range 1: ${field}`), {
            target: { value },
          });
        }
        expect(screen.queryByText('Add-on weights')).toBeNull();
        fireEvent.click(save);
        await waitFor(() =>
          expect(mockCreateMachine).toHaveBeenCalledWith({
            kind: 'fixed_weight',
            name: 'Kettlebells',
            weight_stack: {
              unit: 'kg',
              ranges: [{ from: 8, step: 4, to: 32 }],
              add_ons: [],
            },
          })
        );
      });

      it('asks before deleting a set', () => {
        mockMachines = [rack()];
        renderWithClient(<EquipmentManager />);
        fireEvent.click(
          screen.getByRole('button', { name: 'Delete Dumbbells rack 1' })
        );
        expect(mockDeleteMachine).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(mockDeleteMachine).toHaveBeenCalledWith('rack-1');
      });
    });

    describe('machine photo', () => {
      beforeEach(() => {
        global.URL.createObjectURL = jest.fn(() => 'blob:machine-photo');
        global.URL.revokeObjectURL = jest.fn();
        mockCreateMachine.mockResolvedValue({ id: 'machine-new' });
        mockUpdateMachine.mockResolvedValue({ id: 'machine-1' });
        mockSetMachineImage.mockResolvedValue({});
        mockDeleteMachineImage.mockResolvedValue({});
      });

      const pickFile = () => {
        const file = new File(['x'], 'photo.png', { type: 'image/png' });
        fireEvent.change(
          document.getElementById('machine-images') as HTMLInputElement,
          { target: { files: [file] } }
        );
        return file;
      };

      it('uploads a picked photo once a new machine is saved', async () => {
        renderWithClient(<EquipmentManager />);
        fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: 'Leg press' },
        });
        const file = pickFile();
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() =>
          expect(mockSetMachineImage).toHaveBeenCalledWith({
            id: 'machine-new',
            file,
          })
        );
        expect(mockDeleteMachineImage).not.toHaveBeenCalled();
      });

      it('saves a machine without touching its photo when none was picked', async () => {
        renderWithClient(<EquipmentManager />);
        fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: 'Leg press' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(mockCreateMachine).toHaveBeenCalled());
        expect(mockSetMachineImage).not.toHaveBeenCalled();
        expect(mockDeleteMachineImage).not.toHaveBeenCalled();
      });

      it('saves a plate-loaded machine with its starting weight in kg and horns', async () => {
        renderWithClient(<EquipmentManager />);
        fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: 'Leg press' },
        });
        fireEvent.click(screen.getByRole('switch', { name: 'Plate loaded' }));
        fireEvent.change(screen.getByLabelText(/Starting weight/), {
          target: { value: '150' },
        });
        fireEvent.change(screen.getByLabelText('Weight horns you load'), {
          target: { value: '1' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() =>
          expect(mockCreateMachine).toHaveBeenCalledWith(
            expect.objectContaining({
              name: 'Leg press',
              plate_loaded: true,
              weight_horns: 1,
            })
          )
        );
        const sent = mockCreateMachine.mock.calls[0][0];
        expect(sent.base_weight_kg).toBe(150);
      });

      it('saves a weight stack and previews its weights', async () => {
        renderWithClient(<EquipmentManager />);
        fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: 'Lat pulldown' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Add range' }));
        fireEvent.change(screen.getByLabelText('Range 1: From'), {
          target: { value: '4' },
        });
        fireEvent.change(screen.getByLabelText('Range 1: Step'), {
          target: { value: '4' },
        });
        fireEvent.change(screen.getByLabelText('Range 1: To'), {
          target: { value: '24' },
        });
        fireEvent.click(
          screen.getByRole('button', { name: 'Add add-on weight' })
        );
        fireEvent.change(screen.getByLabelText('Add-on weight 1'), {
          target: { value: '2.5' },
        });
        expect(screen.getByTestId('machine-stack-preview').textContent).toBe(
          '4 · 6.5 · 8 · 10.5 · 12 · 14.5 … 26.5 kg · 12 weights'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() =>
          expect(mockCreateMachine).toHaveBeenCalledWith(
            expect.objectContaining({
              name: 'Lat pulldown',
              weight_stack: {
                unit: 'kg',
                ranges: [{ from: 4, step: 4, to: 24 }],
                add_ons: [2.5],
              },
            })
          )
        );
      });

      it('blocks a range whose end its steps miss and names the ends that fit', () => {
        renderWithClient(<EquipmentManager />);
        fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: 'Chest press' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Add range' }));
        fireEvent.change(screen.getByLabelText('Range 1: From'), {
          target: { value: '4' },
        });
        fireEvent.change(screen.getByLabelText('Range 1: Step'), {
          target: { value: '4' },
        });
        fireEvent.change(screen.getByLabelText('Range 1: To'), {
          target: { value: '99' },
        });
        expect(screen.getByRole('alert').textContent).toBe(
          'Range 1 does not end on one of its steps. End it at 96 or 100 kg. For weights beyond that, add another range.'
        );
        expect(
          (screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement)
            .disabled
        ).toBe(true);
      });

      it('blocks saving a weight stack with a range left half filled', () => {
        renderWithClient(<EquipmentManager />);
        fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
        fireEvent.change(screen.getByLabelText('Name'), {
          target: { value: 'Lat pulldown' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Add range' }));
        fireEvent.change(screen.getByLabelText('Range 1: From'), {
          target: { value: '4' },
        });
        expect(screen.getByRole('alert').textContent).toMatch(
          /Fill in from, step and to/
        );
        expect(
          (screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement)
            .disabled
        ).toBe(true);
      });

      it('shows no reorder controls for the single machine photo', () => {
        renderWithClient(<EquipmentManager />);
        fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
        pickFile();
        expect(
          screen.getByText(
            'One photo per machine. Remove it to choose another.'
          )
        ).toBeTruthy();
        expect(screen.queryByText(/Maximum of/)).toBeNull();
        expect(screen.queryByText(/Drag to reorder/)).toBeNull();
        expect(screen.queryByText('Main')).toBeNull();
        expect(screen.queryByLabelText('Move image left')).toBeNull();
        expect(screen.queryByLabelText('Move image right')).toBeNull();
        expect(screen.getByLabelText('Remove image')).toBeTruthy();
      });

      it('shows a saved photo in the table', () => {
        mockMachines = [
          machine({ image_url: '/uploads/gym_machines/machine-1/a.jpg' }),
        ];
        renderWithClient(<EquipmentManager />);
        const photos = screen.getAllByAltText('Photo of Chest press');
        expect(photos[0]?.getAttribute('src')).toBe(
          '/uploads/gym_machines/machine-1/a.jpg'
        );
      });
    });
  });
});
