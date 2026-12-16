import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbContextStorage } from '../db/poolManager.js';
import { getGymMachines } from '../models/gymMachineRepository.js';
import { getPlateInventory } from '../models/plateInventoryRepository.js';
import {
  loadEquipmentAliases,
  withOwnEquipmentNames,
} from '../services/equipmentAliasService.js';

vi.mock('../models/gymMachineRepository.js', () => ({
  getGymMachines: vi.fn(),
}));
vi.mock('../models/plateInventoryRepository.js', () => ({
  getPlateInventory: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getPlateInventory).mockResolvedValue({
    bars: [{ id: 'b', name: 'Safety squat bar', kind: 'other', weight: 30 }],
  } as Awaited<ReturnType<typeof getPlateInventory>>);
  vi.mocked(getGymMachines).mockResolvedValue([
    { name: 'Leg press', plate_loaded: true },
  ] as Awaited<ReturnType<typeof getGymMachines>>);
});

describe('equipmentAliasService', () => {
  it('reads bars and machines as the signed-in person', async () => {
    const aliases = await loadEquipmentAliases('owner', 'delegate');
    expect(getPlateInventory).toHaveBeenCalledWith('owner', 'delegate');
    expect(getGymMachines).toHaveBeenCalledWith('owner', 'delegate');
    expect(aliases.size).toBe(2);
  });

  it('reads as the signed-in delegate even when the route passes the owner', async () => {
    vi.mocked(getPlateInventory).mockResolvedValue(null);
    const aliases = await dbContextStorage.run(
      { authenticatedUserId: 'delegate' },
      () => loadEquipmentAliases('owner', 'owner')
    );
    expect(getPlateInventory).toHaveBeenCalledWith('owner', 'delegate');
    expect(getGymMachines).toHaveBeenCalledWith('owner', 'delegate');
    // RLS hides the owner's inventory from the delegate, so no bar names.
    expect(aliases.has('safety squat bar')).toBe(false);
  });

  it('gives no names when they cannot be read', async () => {
    vi.mocked(getPlateInventory).mockRejectedValue(new Error('denied'));
    expect((await loadEquipmentAliases('owner')).size).toBe(0);
  });

  it('widens an equipment filter with own names of that equipment', async () => {
    await expect(
      withOwnEquipmentNames('owner', 'owner', ['barbell'])
    ).resolves.toEqual(['barbell', 'Safety squat bar']);
    await expect(
      withOwnEquipmentNames('owner', 'owner', ['machine', 'dumbbell'])
    ).resolves.toEqual(['machine', 'dumbbell', 'Leg press']);
  });

  it('leaves an empty or missing filter alone without reading anything', async () => {
    await expect(withOwnEquipmentNames('owner', 'owner', [])).resolves.toEqual(
      []
    );
    await expect(
      withOwnEquipmentNames('owner', 'owner', undefined)
    ).resolves.toBeUndefined();
    expect(getPlateInventory).not.toHaveBeenCalled();
  });
});
