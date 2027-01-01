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
      'machine',
    ]);
    // One statement: the INSERT returns the machine, no second lookup.
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('RETURNING');
  });

  it('stores and returns fixed weights as their own kind', async () => {
    query.mockResolvedValue({
      rows: [{ ...row, kind: 'fixed_weight' }],
      rowCount: 1,
    });
    const created = await createGymMachine('user-1', {
      kind: 'fixed_weight',
      name: 'Dumbbells rack 1',
      weight_stack: {
        unit: 'kg',
        ranges: [{ from: 7.5, step: 2.5, to: 50 }],
        add_ons: [],
      },
    });
    expect(query.mock.calls[0][1]?.at(-1)).toBe('fixed_weight');
    expect(created.kind).toBe('fixed_weight');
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
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(
      updateGymMachine('user-1', 'machine-1', { name: 'X' })
    ).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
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
