import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import waterContainerRepository from '../models/waterContainerRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

describe('waterContainerRepository single-primary enforcement', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  const queryTexts = (): string[] =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockClient.query.mock.calls.map((call: any[]) => call[0] as string);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const demoteQueries = (): Array<{ text: string; values: any[] }> =>
    mockClient.query.mock.calls
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((call: any[]) => ({ text: call[0] as string, values: call[1] }))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((call: any) => call.text.includes('SET is_primary = false'));

  beforeEach(() => {
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [{}] }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('createWaterContainer', () => {
    it('demotes existing primaries before inserting a primary container', async () => {
      await waterContainerRepository.createWaterContainer('user-1', {
        name: 'Bottle',
        volume: 750,
        unit: 'ml',
        is_primary: true,
        servings_per_container: 1,
      });

      const demotes = demoteQueries();
      expect(demotes).toHaveLength(1);
      expect(demotes[0].values).toEqual(['user-1']);

      const texts = queryTexts();
      const demoteIndex = texts.findIndex((text) =>
        text.includes('SET is_primary = false')
      );
      const insertIndex = texts.findIndex((text) =>
        text.includes('INSERT INTO user_water_containers')
      );
      expect(demoteIndex).toBeLessThan(insertIndex);
      expect(texts.indexOf('BEGIN')).toBeLessThan(demoteIndex);
      expect(texts.indexOf('COMMIT')).toBeGreaterThan(insertIndex);
    });

    it('does not demote anything for a non-primary container', async () => {
      await waterContainerRepository.createWaterContainer('user-1', {
        name: 'Bottle',
        volume: 750,
        unit: 'ml',
        is_primary: false,
        servings_per_container: 1,
      });

      expect(demoteQueries()).toHaveLength(0);
    });

    it('does not demote anything when is_primary is omitted', async () => {
      await waterContainerRepository.createWaterContainer('user-1', {
        name: 'Bottle',
        volume: 750,
        unit: 'ml',
      });

      expect(demoteQueries()).toHaveLength(0);
    });

    it('rolls back when the insert fails', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mockClient.query.mockImplementation(async (text: any) => {
        if (typeof text === 'string' && text.includes('INSERT INTO')) {
          throw new Error('insert failed');
        }
        return { rows: [{}] };
      });

      await expect(
        waterContainerRepository.createWaterContainer('user-1', {
          name: 'Bottle',
          volume: 750,
          unit: 'ml',
          is_primary: true,
        })
      ).rejects.toThrow('insert failed');

      expect(queryTexts()).toContain('ROLLBACK');
      expect(queryTexts()).not.toContain('COMMIT');
      expect(mockClient.release).toHaveBeenCalled();
    });

    it('casts linked_quantity to numeric so fractional values are accepted', async () => {
      await waterContainerRepository.createWaterContainer('user-1', {
        name: 'Custom Drink',
        volume: 0,
        unit: 'ml',
        linked_food_id: 'food-1',
        linked_variant_id: 'var-1',
        linked_quantity: 3.3,
        is_quick_add: true,
      });

      const insertCall = mockClient.query.mock.calls.find(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (call: any[]) =>
          typeof call[0] === 'string' &&
          call[0].includes('INSERT INTO user_water_containers')
      );
      expect(insertCall).toBeDefined();
      expect(insertCall[0]).toContain('COALESCE($13::numeric, 1.0)');
      expect(insertCall[1][12]).toBe(3.3);
    });
  });

  describe('updateWaterContainer', () => {
    it('demotes other containers when promoting one to primary', async () => {
      await waterContainerRepository.updateWaterContainer(7, 'user-1', {
        is_primary: true,
      });

      const demotes = demoteQueries();
      expect(demotes).toHaveLength(1);
      expect(demotes[0].values).toEqual(['user-1', 7]);
      expect(demotes[0].text).toContain('id != $2');
    });

    it('does not demote anything when is_primary is not in the payload', async () => {
      await waterContainerRepository.updateWaterContainer(7, 'user-1', {
        name: 'Renamed',
      });

      expect(demoteQueries()).toHaveLength(0);
    });

    it('does not demote anything when setting is_primary to false', async () => {
      await waterContainerRepository.updateWaterContainer(7, 'user-1', {
        is_primary: false,
      });

      expect(demoteQueries()).toHaveLength(0);
    });

    it('does not demote anything when the target container is missing or foreign', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mockClient.query.mockImplementation(async (text: any) => {
        if (typeof text === 'string' && text.includes('COALESCE')) {
          return { rows: [] };
        }
        return { rows: [{}] };
      });

      const result = await waterContainerRepository.updateWaterContainer(
        999,
        'user-1',
        { is_primary: true }
      );

      expect(result).toBeNull();
      expect(demoteQueries()).toHaveLength(0);
    });
  });

  describe('setPrimaryWaterContainer', () => {
    it('demotes the other containers after promoting the target', async () => {
      await waterContainerRepository.setPrimaryWaterContainer(7, 'user-1');

      const demotes = demoteQueries();
      expect(demotes).toHaveLength(1);
      expect(demotes[0].values).toEqual(['user-1', 7]);
      expect(demotes[0].text).toContain('id != $2');
    });

    it('does not demote anything when the target container is missing or foreign', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mockClient.query.mockImplementation(async (text: any) => {
        if (typeof text === 'string' && text.includes('is_primary = true')) {
          return { rows: [] };
        }
        return { rows: [{}] };
      });

      const result = await waterContainerRepository.setPrimaryWaterContainer(
        999,
        'user-1'
      );

      expect(result).toBeNull();
      expect(demoteQueries()).toHaveLength(0);
    });
  });
});

// A container's volume and its food link are validated against the row the
// update would LEAVE BEHIND, not against the fields the request happened to
// name. Volume 0 means "take the volume from the linked food", so it is only
// meaningful while a link exists -- and either half can arrive on its own.
describe('waterContainerRepository volume/link coherence on update', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  // The guard reads the stored row before deciding; every test seeds it here.
  const seedCurrentRow = (row: Record<string, unknown>) => {
    mockClient.query.mockImplementation((text: string) =>
      typeof text === 'string' && text.startsWith('SELECT is_primary')
        ? Promise.resolve({ rows: [row] })
        : Promise.resolve({ rows: [{}] })
    );
  };

  beforeEach(() => {
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [{}] }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unlinking a container that is holding volume 0', async () => {
    seedCurrentRow({
      is_primary: false,
      is_quick_add: false,
      volume: 0,
      linked_food_id: 'food-1',
    });

    await expect(
      waterContainerRepository.updateWaterContainer(1, 'user-1', {
        linked_food_id: null,
      })
    ).rejects.toThrow(/greater than 0 unless the container is linked/);
  });

  it('rejects setting volume 0 on a container whose link is not in the body', async () => {
    seedCurrentRow({
      is_primary: false,
      is_quick_add: false,
      volume: 500,
      linked_food_id: null,
    });

    await expect(
      waterContainerRepository.updateWaterContainer(1, 'user-1', { volume: 0 })
    ).rejects.toThrow(/greater than 0 unless the container is linked/);
  });

  it('allows volume 0 when the stored row is linked and the body omits the link', async () => {
    seedCurrentRow({
      is_primary: false,
      is_quick_add: false,
      volume: 250,
      linked_food_id: 'food-1',
    });

    await expect(
      waterContainerRepository.updateWaterContainer(1, 'user-1', { volume: 0 })
    ).resolves.not.toThrow();
  });

  it('allows unlinking a container that carries a real volume', async () => {
    seedCurrentRow({
      is_primary: false,
      is_quick_add: false,
      volume: 500,
      linked_food_id: 'food-1',
    });

    await expect(
      waterContainerRepository.updateWaterContainer(1, 'user-1', {
        linked_food_id: null,
      })
    ).resolves.not.toThrow();
  });
});

describe('waterContainerRepository meal link (#2898)', () => {
  it('writes linked_meal_id on update only when it is given', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ volume: 400, linked_food_id: null, linked_meal_id: null }],
    });
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);

    await waterContainerRepository.updateWaterContainer(1, 'user-1', {
      linked_meal_id: 'meal-1',
    });
    await waterContainerRepository.updateWaterContainer(1, 'user-1', {
      name: 'x',
    });

    const updates = query.mock.calls.filter((call) =>
      String(call[0]).includes('UPDATE user_water_containers SET')
    );
    expect(updates[0]![0]).toContain('linked_meal_id = CASE WHEN $18 THEN $19');
    expect(updates[0]![1].slice(17)).toEqual([true, 'meal-1']);
    expect(updates[1]![1].slice(17)).toEqual([false, null]);
  });
});
