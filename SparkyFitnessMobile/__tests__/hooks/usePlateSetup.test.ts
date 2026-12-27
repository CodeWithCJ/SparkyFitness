import { renderHook, waitFor } from '@testing-library/react-native';
import { usePlateSetup } from '../../src/hooks/usePlateInventory';
import { fetchExerciseEquipmentLinks } from '../../src/services/api/exerciseEquipmentLinkApi';
import { fetchGymMachines } from '../../src/services/api/gymMachinesApi';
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

const renderSetup = (exerciseId: string | null) =>
  renderHook(() => usePlateSetup('kg', null, exerciseId), {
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

  it('never reports a failure without an exercise', async () => {
    jest
      .mocked(fetchExerciseEquipmentLinks)
      .mockRejectedValue(new Error('offline'));
    const { result } = renderSetup(null);
    await waitFor(() => expect(fetchExerciseEquipmentLinks).toHaveBeenCalled());
    expect(result.current.equipmentFailed).toBe(false);
  });
});
