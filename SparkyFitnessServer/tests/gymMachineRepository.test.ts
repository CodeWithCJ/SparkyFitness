import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  createGymMachine,
  deleteGymMachine,
  getGymMachines,
  setGymMachineImage,
  updateGymMachine,
} from '../models/gymMachineRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const row = {
  id: 'machine-1',
  user_id: 'user-1',
  name: 'Chest press',
  label: 'R04',
  brand: null,
  notes: 'Seat 4',
  image_url: null as string | null,
  plate_loaded: false,
  base_weight_kg: null as string | null,
  weight_horns: 2,
  weight_stack: null as unknown,
  preset_count: '2',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
};
const query = vi.fn(
  async (
    _sql: string,
    _params?: unknown[]
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number }> => ({
    rows: [row],
    rowCount: 1,
  })
);
const release = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({ rows: [row], rowCount: 1 });
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
});

describe('gymMachineRepository', () => {
  it('maps rows and runs under the acting user', async () => {
    const machines = await getGymMachines('user-1', 'delegate-1');
    expect(getClient).toHaveBeenCalledWith('user-1', 'delegate-1');
    expect(machines).toEqual([
      {
        id: 'machine-1',
        user_id: 'user-1',
        name: 'Chest press',
        label: 'R04',
        brand: null,
        notes: 'Seat 4',
        image_url: null,
        plate_loaded: false,
        base_weight_kg: null,
        weight_horns: 2,
        weight_stack: null,
        preset_count: 2,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-02T00:00:00.000Z',
      },
    ]);
    expect(query.mock.calls[0][1]).toEqual(['user-1']);
    expect(release).toHaveBeenCalledOnce();
  });

  it('records who created the machine', async () => {
    await createGymMachine(
      'user-1',
      { name: 'Chest press', label: 'R04' },
      'delegate-1'
    );
    expect(query.mock.calls[0][0]).toContain('INSERT INTO gym_machines');
    expect(query.mock.calls[0][1]).toEqual([
      'user-1',
      'Chest press',
      'R04',
      null,
      null,
      false,
      null,
      2,
      null,
      'delegate-1',
    ]);
    // One statement: the INSERT returns the machine, no second lookup.
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('RETURNING');
  });

  it('changes only the fields given and lets null clear one', async () => {
    await updateGymMachine('user-1', 'machine-1', { label: null });
    const update = query.mock.calls.find(([sql]) =>
      sql.includes('UPDATE gym_machines SET')
    )!;
    const params = update[1];
    expect(params).toEqual([
      'machine-1',
      'user-1',
      false,
      null,
      true,
      null,
      false,
      null,
      false,
      null,
      false,
      null,
      'user-1',
      false,
      false,
      false,
      null,
      false,
      2,
    ]);
    expect(query.mock.calls.at(-1)?.[0]).toBe('COMMIT');
  });

  it('saves the plate-loading fields', async () => {
    await updateGymMachine('user-1', 'machine-1', {
      plate_loaded: true,
      base_weight_kg: 68.039,
      weight_horns: 1,
    });
    const update = query.mock.calls.find(([sql]) =>
      sql.includes('UPDATE gym_machines SET')
    )!;
    expect(update[1]?.slice(13)).toEqual([true, true, true, 68.039, true, 1]);
  });

  it('stores a weight stack as JSON and reads it back', async () => {
    const stack = {
      unit: 'kg' as const,
      ranges: [
        { from: 4, step: 4, to: 24 },
        { from: 29, step: 5, to: 109 },
      ],
      add_ons: [2.5],
    };
    query.mockResolvedValueOnce({
      rows: [{ ...row, weight_stack: stack }],
      rowCount: 1,
    });
    const created = await createGymMachine('user-1', {
      name: 'Lat pulldown',
      weight_stack: stack,
    });
    expect(query.mock.calls[0][1]?.[8]).toBe(JSON.stringify(stack));
    expect(created.weight_stack).toEqual(stack);
  });

  it('clears a weight stack with null and leaves it alone when not sent', async () => {
    const updateParams = () =>
      query.mock.calls.find(([sql]) =>
        sql.includes('UPDATE gym_machines SET')
      )?.[1];
    await updateGymMachine('user-1', 'machine-1', { weight_stack: null });
    expect(updateParams()?.slice(10, 12)).toEqual([true, null]);
    query.mockClear();
    await updateGymMachine('user-1', 'machine-1', { name: 'X' });
    expect(updateParams()?.slice(10, 12)).toEqual([false, null]);
  });

  it('reads a stored stack that no longer parses as no stack', async () => {
    query.mockResolvedValueOnce({
      rows: [{ ...row, weight_stack: { unit: 'stones', ranges: [] } }],
      rowCount: 1,
    });
    const [machine] = await getGymMachines('user-1');
    expect(machine?.weight_stack).toBeNull();
  });

  it('returns null when the machine to update is not found', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('FOR UPDATE')
        ? { rows: [], rowCount: 0 }
        : { rows: [row], rowCount: 1 }
    );
    await expect(
      updateGymMachine('user-1', 'machine-1', { name: 'X' })
    ).resolves.toBeNull();
    expect(query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0])).toEqual(
      ['BEGIN', 'SELECT', 'ROLLBACK']
    );
  });

  it('renames a plate-loaded machine in the exercise tags', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE') && !sql.includes('FROM exercises')) {
        return {
          rows: [{ name: 'Leg press', plate_loaded: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM gym_machines gm')) {
        return {
          rows: [{ ...row, name: 'Linear leg press', plate_loaded: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('id <> $2')) return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT id, equipment FROM exercises')) {
        return {
          rows: [{ id: 'e1', equipment: '["leg press","machine"]' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const saved = await updateGymMachine('user-1', 'machine-1', {
      name: 'Linear leg press',
    });
    expect(saved?.exercises_renamed).toBe(1);
    const update = query.mock.calls.find(([sql]) =>
      sql.includes('UPDATE exercises')
    );
    expect(update?.[1]).toEqual([
      ['e1'],
      [JSON.stringify(['Linear leg press', 'machine'])],
      'user-1',
    ]);
  });

  it('does not retag when a machine is switched to plate loaded and renamed in one save', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE') && !sql.includes('FROM exercises')) {
        return {
          rows: [{ name: 'Leg press', plate_loaded: false }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM gym_machines gm')) {
        return {
          rows: [{ ...row, name: 'Sled R2', plate_loaded: true }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const saved = await updateGymMachine('user-1', 'machine-1', {
      name: 'Sled R2',
      plate_loaded: true,
    });
    expect(saved?.exercises_renamed).toBe(0);
    expect(
      query.mock.calls.some(([sql]) => sql.includes('FROM exercises'))
    ).toBe(false);
  });

  it('refuses a delegate renaming a plate-loaded machine and rolls back', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE') && !sql.includes('FROM exercises')) {
        return {
          rows: [{ name: 'Leg press', plate_loaded: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM gym_machines gm')) {
        return {
          rows: [{ ...row, name: 'Linear leg press', plate_loaded: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('id <> $2')) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    });
    await expect(
      updateGymMachine(
        'user-1',
        'machine-1',
        { name: 'Linear leg press' },
        'delegate-1'
      )
    ).rejects.toThrow('Only the owner can rename');
    expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(
      query.mock.calls.some(([sql]) => sql.includes('FROM exercises'))
    ).toBe(false);
  });

  it('refuses a plate-loaded machine named after built-in equipment and rolls back', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('FOR UPDATE')
        ? { rows: [{ name: 'Smith R12' }], rowCount: 1 }
        : {
            rows: [{ ...row, name: 'Smith machine', plate_loaded: true }],
            rowCount: 1,
          }
    );
    await expect(
      updateGymMachine('user-1', 'machine-1', { name: 'Smith machine' })
    ).rejects.toThrow('built-in equipment');
    expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
  });

  it('refuses a plate-loaded machine named like one of the bars and rolls back', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('plate_inventory_bar_names')) {
        return { rows: [{ name: 'Leg  Press' }], rowCount: 1 };
      }
      return sql.includes('FOR UPDATE')
        ? { rows: [{ name: 'Sled' }], rowCount: 1 }
        : {
            rows: [{ ...row, name: 'leg press', plate_loaded: true }],
            rowCount: 1,
          };
    });
    await expect(
      updateGymMachine('user-1', 'machine-1', { name: 'leg press' })
    ).rejects.toThrow('share a name with one of your bars');
    expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(
      query.mock.calls.some(([sql]) => sql.includes('UPDATE exercises'))
    ).toBe(false);
  });

  it('refuses to create a plate-loaded machine named like one of the bars', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('plate_inventory_bar_names')
        ? { rows: [{ name: 'Leg press' }], rowCount: 1 }
        : { rows: [row], rowCount: 1 }
    );
    await expect(
      createGymMachine('user-1', { name: 'Leg press', plate_loaded: true })
    ).rejects.toThrow('share a name with one of your bars');
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO'))).toBe(
      false
    );
    expect(release).toHaveBeenCalledOnce();
  });

  it('refuses a plate-loaded machine named like another plate-loaded machine', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('id IS DISTINCT FROM')
        ? { rows: [{ name: 'Leg  PRESS' }], rowCount: 1 }
        : { rows: [], rowCount: 0 }
    );
    await expect(
      createGymMachine('user-1', { name: 'Leg press', plate_loaded: true })
    ).rejects.toThrow('Another plate-loaded machine already has this name');
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO'))).toBe(
      false
    );
  });

  it('leaves exercise tags alone when the old machine name is also a bar name', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE') && !sql.includes('FROM exercises')) {
        return {
          rows: [{ name: 'Leg press', plate_loaded: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM gym_machines gm')) {
        return {
          rows: [{ ...row, name: 'Linear leg press', plate_loaded: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('plate_inventory_bar_names')) {
        return { rows: [{ name: 'leg press' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const saved = await updateGymMachine('user-1', 'machine-1', {
      name: 'Linear leg press',
    });
    expect(saved?.exercises_renamed).toBe(0);
    expect(
      query.mock.calls.some(([sql]) => sql.includes('FROM exercises'))
    ).toBe(false);
  });

  it('lets a machine that is not plate loaded share a bar name', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('plate_inventory_bar_names')
        ? { rows: [{ name: 'Leg press' }], rowCount: 1 }
        : { rows: [row], rowCount: 1 }
    );
    await createGymMachine('user-1', { name: 'Leg press' });
    expect(
      query.mock.calls.some(([sql]) =>
        sql.includes('plate_inventory_bar_names')
      )
    ).toBe(false);
  });

  it('leaves exercise tags alone when a machine that is not plate loaded is renamed', async () => {
    query.mockImplementation(async (sql: string) =>
      sql.includes('FOR UPDATE')
        ? { rows: [{ name: 'Chest press' }], rowCount: 1 }
        : { rows: [{ ...row, name: 'Incline press' }], rowCount: 1 }
    );
    const saved = await updateGymMachine('user-1', 'machine-1', {
      name: 'Incline press',
    });
    expect(saved?.exercises_renamed).toBe(0);
    expect(
      query.mock.calls.some(
        ([sql]) =>
          sql.includes('FROM exercises') || sql.includes('UPDATE exercises')
      )
    ).toBe(false);
  });

  it('reports whether a machine was deleted', async () => {
    await expect(deleteGymMachine('user-1', 'machine-1')).resolves.toBe(true);
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(deleteGymMachine('user-1', 'machine-1')).resolves.toBe(false);
  });

  it('sets a photo and hands back the machine and the photo it replaced', async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          ...row,
          image_url: '/uploads/gym_machines/machine-1/new.png',
          previous_image_url: '/uploads/gym_machines/machine-1/old.png',
        },
      ],
      rowCount: 1,
    });
    const result = await setGymMachineImage(
      'user-1',
      'machine-1',
      '/uploads/gym_machines/machine-1/new.png',
      'delegate-1'
    );
    expect(result?.previousImageUrl).toBe(
      '/uploads/gym_machines/machine-1/old.png'
    );
    expect(result?.machine.image_url).toBe(
      '/uploads/gym_machines/machine-1/new.png'
    );
    expect(result?.machine.preset_count).toBe(2);
    // Read of the old photo, write and answer are one statement: nothing can
    // fail between the write and the answer.
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(query.mock.calls[0][0]).toContain(
      'COUNT(DISTINCT wpe.workout_preset_id)'
    );
    expect(query.mock.calls[0][1]).toEqual([
      'machine-1',
      'user-1',
      '/uploads/gym_machines/machine-1/new.png',
      'delegate-1',
    ]);
    expect(release).toHaveBeenCalledOnce();
  });

  it('has no previous photo to hand back for a machine without one', async () => {
    query.mockResolvedValueOnce({
      rows: [{ ...row, previous_image_url: null }],
      rowCount: 1,
    });
    const result = await setGymMachineImage('user-1', 'machine-1', null);
    expect(result?.previousImageUrl).toBeNull();
  });

  it('returns null when the machine to photograph is gone', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await setGymMachineImage('user-1', 'machine-1', null)).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledOnce();
  });
});
