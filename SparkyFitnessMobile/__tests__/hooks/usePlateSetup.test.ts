import { act, renderHook, waitFor } from '@testing-library/react-native';
import {
  usePlateInventory,
  usePlateInventoryMutations,
  usePlateSetup,
} from '../../src/hooks/usePlateInventory';
import { ApiError } from '../../src/services/api/errors';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { plateInventoryQueryKey } from '../../src/hooks/queryKeys';
import { useRefetchOnFocus } from '../../src/hooks/useRefetchOnFocus';
import { fetchExerciseEquipmentLinks } from '../../src/services/api/exerciseEquipmentLinkApi';
import { fetchGymMachines } from '../../src/services/api/gymMachinesApi';
import {
  deletePlateInventory,
  fetchPlateInventory,
  savePlateInventory,
} from '../../src/services/api/plateInventoryApi';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

jest.mock('../../src/services/api/plateInventoryApi', () => ({
  fetchPlateInventory: jest.fn(async () => ({ inventory: null })),
  savePlateInventory: jest.fn(),
  deletePlateInventory: jest.fn(),
}));
jest.mock('../../src/services/api/exerciseEquipmentLinkApi', () => ({
  fetchExerciseEquipmentLinks: jest.fn(),
  setExerciseEquipmentLink: jest.fn(),
  clearExerciseEquipmentLink: jest.fn(),
}));
jest.mock('../../src/services/api/gymMachinesApi', () => ({
  fetchGymMachines: jest.fn(),
  createGymMachine: jest.fn(),
  updateGymMachine: jest.fn(),
  deleteGymMachine: jest.fn(),
  setGymMachineImage: jest.fn(),
  deleteGymMachineImage: jest.fn(),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/hooks/useExerciseMutations', () => ({
  invalidateEquipmentLinkCaches: jest.fn(),
}));
jest.mock('../../src/hooks/useWorkoutPresetMutations', () => ({
  invalidateWorkoutPresetCaches: jest.fn(),
}));

const MACHINE = '22222222-2222-4222-8222-222222222222';

const PRESET_MACHINE = {
  name: 'Leg press',
  plate_loaded: true,
  base_weight_kg: 50,
  weight_horns: 2,
};

const renderSetup = (
  exerciseId: string | null,
  presetMachine: typeof PRESET_MACHINE | null = null
) =>
  renderHook(() => usePlateSetup('kg', presetMachine, exerciseId), {
    wrapper: createQueryWrapper(createTestQueryClient()),
  });

describe('usePlateSetup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(fetchGymMachines).mockResolvedValue([] as never);
  });

  it('reports the equipment as failed while the links could not be read', async () => {
    jest
      .mocked(fetchExerciseEquipmentLinks)
      .mockRejectedValue(new Error('offline'));
    const { result } = renderSetup('ex-1');
    await waitFor(() => expect(result.current.equipmentFailed).toBe(true));
    expect(result.current.equipmentLoading).toBe(false);
  });

  it('reports nothing failed once the links are read', async () => {
    jest
      .mocked(fetchExerciseEquipmentLinks)
      .mockResolvedValue({ links: [] } as never);
    const { result } = renderSetup('ex-1');
    await waitFor(() => expect(result.current.equipmentLoading).toBe(false));
    expect(result.current.equipmentFailed).toBe(false);
  });

  it('reports a linked machine as failed while the machines could not be read', async () => {
    jest.mocked(fetchExerciseEquipmentLinks).mockResolvedValue({
      links: [{ exercise_id: 'ex-1', bar_id: null, gym_machine_id: MACHINE }],
    } as never);
    jest.mocked(fetchGymMachines).mockRejectedValue(new Error('offline'));
    const { result } = renderSetup('ex-1');
    await waitFor(() => expect(result.current.equipmentFailed).toBe(true));
  });

  it("keeps the preset's plate-loaded machine while the links load or fail", async () => {
    let rejectLinks!: (error: Error) => void;
    jest.mocked(fetchExerciseEquipmentLinks).mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectLinks = reject;
      }) as never
    );
    jest.mocked(fetchGymMachines).mockRejectedValue(new Error('offline'));
    const { result } = renderSetup('ex-1', PRESET_MACHINE);
    expect(result.current.machine).toEqual(PRESET_MACHINE);
    expect(result.current.equipmentLoading).toBe(false);
    // Let both failed reads settle before checking.
    await act(async () => {
      rejectLinks(new Error('offline'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetchGymMachines).toHaveBeenCalled();
    expect(result.current.equipmentFailed).toBe(false);
    expect(result.current.machine).toEqual(PRESET_MACHINE);
  });

  it('never reports a failure without an exercise', async () => {
    jest
      .mocked(fetchExerciseEquipmentLinks)
      .mockRejectedValue(new Error('offline'));
    const { result } = renderSetup(null);
    await waitFor(() => expect(fetchExerciseEquipmentLinks).toHaveBeenCalled());
    expect(result.current.equipmentFailed).toBe(false);
  });

  it('sends one request per list when many cards regain focus together', async () => {
    jest
      .mocked(fetchExerciseEquipmentLinks)
      .mockResolvedValue({ links: [] } as never);
    const client = createTestQueryClient();
    const wrapper = createQueryWrapper(client);
    const cards = ['ex-1', 'ex-2', 'ex-3'].map((id) =>
      renderHook(() => usePlateSetup('kg', null, id), { wrapper })
    );
    await waitFor(() =>
      cards.forEach((card) =>
        expect(card.result.current.equipmentLoading).toBe(false)
      )
    );
    const onFocus = jest
      .mocked(useRefetchOnFocus)
      .mock.calls.map(([refetch]) => refetch);
    jest.mocked(fetchExerciseEquipmentLinks).mockClear();
    jest.mocked(fetchGymMachines).mockClear();
    jest.mocked(fetchPlateInventory).mockClear();
    await act(async () => {
      onFocus.forEach((refetch) => refetch());
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetchExerciseEquipmentLinks).toHaveBeenCalledTimes(1);
    expect(fetchGymMachines).toHaveBeenCalledTimes(1);
    expect(fetchPlateInventory).toHaveBeenCalledTimes(1);
  });
});

describe('usePlateInventoryMutations', () => {
  const SAVED = {
    weight_unit: 'kg',
    bars: [{ id: 'b', name: null, kind: 'barbell', weight: 20 }],
    plates: [],
    collars_enabled: false,
    collar_weight: 0,
    updated_at: '2026-12-28T10:00:00.000Z',
  };

  beforeEach(() => jest.clearAllMocks());

  it('caches the saved inventory, so the screen reopens from its updated_at', async () => {
    jest.mocked(savePlateInventory).mockResolvedValue(SAVED as never);
    // The refresh never lands, as when the screen opens again at once.
    jest.mocked(fetchPlateInventory).mockReturnValue(new Promise(() => {}));
    const client = createTestQueryClient();
    client.setQueryData(plateInventoryQueryKey, {
      inventory: { ...SAVED, updated_at: '2026-12-01T10:00:00.000Z' },
    });
    const { result } = renderHook(() => usePlateInventoryMutations(), {
      wrapper: createQueryWrapper(client),
    });
    await act(() => result.current.saveMutation.mutateAsync(SAVED as never));
    expect(client.getQueryData(plateInventoryQueryKey)).toEqual({
      inventory: SAVED,
    });
  });

  it('caches no inventory after a reset', async () => {
    jest.mocked(deletePlateInventory).mockResolvedValue({ success: true });
    jest.mocked(fetchPlateInventory).mockReturnValue(new Promise(() => {}));
    const client = createTestQueryClient();
    client.setQueryData(plateInventoryQueryKey, { inventory: SAVED });
    const { result } = renderHook(() => usePlateInventoryMutations(), {
      wrapper: createQueryWrapper(client),
    });
    await act(() => result.current.resetMutation.mutateAsync());
    expect(client.getQueryData(plateInventoryQueryKey)).toEqual({
      inventory: null,
    });
  });

  // Saves the inventory with the answer held, lets another account take over
  // (as useAuth does: the generation moves on, then the cache is cleared), and
  // returns what the next account's cache holds once the save answers.
  const saveAcrossAccountChange = async (
    cachedBefore: unknown,
    nextReadsInventory = true
  ) => {
    let answer!: (value: unknown) => void;
    jest
      .mocked(savePlateInventory)
      .mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
    const client = createTestQueryClient();
    if (cachedBefore !== undefined) {
      client.setQueryData(plateInventoryQueryKey, cachedBefore);
    }
    const { result } = renderHook(() => usePlateInventoryMutations(), {
      wrapper: createQueryWrapper(client),
    });
    let saving!: Promise<unknown>;
    act(() => {
      saving = result.current.saveMutation.mutateAsync(SAVED as never);
    });
    const next = { inventory: { ...SAVED, bars: [] } };
    bumpAccountGeneration();
    client.clear();
    if (nextReadsInventory) client.setQueryData(plateInventoryQueryKey, next);
    await act(async () => {
      answer(SAVED);
      await saving;
    });
    return { cached: client.getQueryData(plateInventoryQueryKey), next };
  };

  it('leaves the next account alone when a save answers after an account change', async () => {
    const { cached, next } = await saveAcrossAccountChange({
      inventory: SAVED,
    });
    expect(cached).toEqual(next);
  });

  it('leaves the next account alone also when neither account read the inventory', async () => {
    // Nothing in the cache would show the switch, but the generation does.
    const { cached } = await saveAcrossAccountChange(undefined, false);
    expect(cached).toBeUndefined();
  });

  it('does not let a read from before the save replace what was saved', async () => {
    jest.mocked(savePlateInventory).mockResolvedValue(SAVED as never);
    const old = {
      inventory: { ...SAVED, updated_at: '2026-12-01T10:00:00.000Z' },
    };
    let answerRead!: (value: unknown) => void;
    const client = createTestQueryClient();
    client.setQueryData(plateInventoryQueryKey, old);
    // A focus read on its way when the save is made, no screen watching.
    const reading = client
      .fetchQuery({
        queryKey: plateInventoryQueryKey,
        queryFn: () => new Promise((resolve) => (answerRead = resolve)),
      })
      .catch(() => undefined);
    const { result } = renderHook(() => usePlateInventoryMutations(), {
      wrapper: createQueryWrapper(client),
    });
    await act(() => result.current.saveMutation.mutateAsync(SAVED as never));
    await act(async () => {
      answerRead(old);
      await reading;
    });
    expect(client.getQueryData(plateInventoryQueryKey)).toEqual({
      inventory: SAVED,
    });
  });

  it('reads the latest before a save refused as changed elsewhere settles', async () => {
    jest
      .mocked(savePlateInventory)
      .mockRejectedValue(
        new ApiError(
          'changed',
          409,
          JSON.stringify({ code: 'PLATE_INVENTORY_CHANGED' })
        )
      );
    const old = {
      inventory: { ...SAVED, updated_at: '2026-12-01T10:00:00.000Z' },
    };
    const latest = { inventory: SAVED };
    jest.mocked(fetchPlateInventory).mockResolvedValue(old as never);
    const client = createTestQueryClient();
    client.setQueryData(plateInventoryQueryKey, old);
    const { result } = renderHook(
      () => ({
        mutations: usePlateInventoryMutations(),
        // The open screen keeps the inventory read active.
        inventory: usePlateInventory('kg'),
      }),
      { wrapper: createQueryWrapper(client) }
    );
    await waitFor(() => expect(client.isFetching()).toBe(0));
    // The read after the refusal is held until the test lets it answer.
    let answerRead!: (value: unknown) => void;
    jest
      .mocked(fetchPlateInventory)
      .mockReturnValue(
        new Promise((resolve) => (answerRead = resolve)) as never
      );
    let settled = false;
    let saving!: Promise<unknown>;
    act(() => {
      saving = result.current.mutations.saveMutation
        .mutateAsync(SAVED as never)
        .catch(() => undefined)
        .finally(() => (settled = true));
    });
    await waitFor(() => expect(answerRead).toBeDefined());
    // Still waiting for the latest inventory, so the screen's message waits too.
    expect(settled).toBe(false);
    await act(async () => {
      answerRead(latest);
      await saving;
    });
    expect(settled).toBe(true);
    expect(client.getQueryData(plateInventoryQueryKey)).toEqual(latest);
  });
});
