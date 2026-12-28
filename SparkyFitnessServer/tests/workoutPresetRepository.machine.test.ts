import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getClient } from '../db/poolManager.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import type { WorkoutPresetExerciseRequest } from '@workspace/shared';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const USER_ID = '99999999-9999-4999-8999-999999999999';
const CHEST_PRESS = '11111111-1111-4111-8111-111111111111';
const LAT_PULL = '22222222-2222-4222-8222-222222222222';
const BUTTERFLY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MACHINE_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MACHINE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
// Index of machine_id in the preset exercise INSERT parameters.
const MACHINE_PARAM = 15;

function makeClient(options: {
  ownedMachines?: string[];
  previousRows?: { exercise_id: string; machine_id: string | null }[];
}) {
  const owned = options.ownedMachines ?? [];
  return {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (/INSERT INTO workout_presets/.test(sql)) {
        return { rows: [{ id: 7, user_id: USER_ID, name: 'A' }] };
      }
      if (/INSERT INTO workout_preset_exercises/.test(sql)) {
        return { rows: [{ id: 101 }] };
      }
      if (/UPDATE workout_presets/.test(sql)) {
        return { rows: [{ id: 7 }] };
      }
      if (/FROM gym_machines WHERE id = ANY/.test(sql)) {
        const wanted = (params?.[0] as string[]) ?? [];
        return {
          rows: wanted.filter((id) => owned.includes(id)).map((id) => ({ id })),
        };
      }
      if (/SELECT exercise_id, machine_id/.test(sql)) {
        return { rows: options.previousRows ?? [] };
      }
      if (/SELECT/.test(sql)) {
        return { rows: [{ id: 7, exercises: [] }] };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  };
}

type Client = ReturnType<typeof makeClient>;

function insertedMachineIds(client: Client) {
  return client.query.mock.calls
    .filter(([sql]) => /INSERT INTO workout_preset_exercises/.test(sql))
    .map(([, params]) => (params as unknown[])[MACHINE_PARAM]);
}

function exercise(
  exerciseId: string,
  extra: Partial<WorkoutPresetExerciseRequest> = {}
): WorkoutPresetExerciseRequest {
  return { exercise_id: exerciseId, image_url: null, sets: [], ...extra };
}

describe('workoutPresetRepository machine links (#3990)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('create stores the machine of each exercise', async () => {
    const client = makeClient({ ownedMachines: [MACHINE_A] });
    vi.mocked(getClient).mockResolvedValue(client as never);
    await workoutPresetRepository.createWorkoutPreset({
      user_id: USER_ID,
      name: 'A',
      description: null,
      is_public: false,
      exercises: [
        exercise(CHEST_PRESS, { sort_order: 0, machine_id: MACHINE_A }),
        exercise(LAT_PULL, { sort_order: 1 }),
      ],
    });
    expect(insertedMachineIds(client)).toEqual([MACHINE_A, null]);
  });

  it("create refuses a machine that isn't the preset owner's", async () => {
    const client = makeClient({ ownedMachines: [] });
    vi.mocked(getClient).mockResolvedValue(client as never);
    await expect(
      workoutPresetRepository.createWorkoutPreset({
        user_id: USER_ID,
        name: 'A',
        description: null,
        is_public: false,
        exercises: [exercise(CHEST_PRESS, { machine_id: MACHINE_A })],
      })
    ).rejects.toThrow('Machine not found.');
    expect(insertedMachineIds(client)).toEqual([]);
    expect(client.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
  });

  it('update keeps the earlier link when machine_id is left out (older apps)', async () => {
    const client = makeClient({
      previousRows: [
        { exercise_id: CHEST_PRESS, machine_id: MACHINE_A },
        { exercise_id: LAT_PULL, machine_id: null },
        { exercise_id: CHEST_PRESS, machine_id: MACHINE_B },
      ],
    });
    vi.mocked(getClient).mockResolvedValue(client as never);
    await workoutPresetRepository.updateWorkoutPreset(7, USER_ID, {
      exercises: [
        exercise(LAT_PULL),
        exercise(CHEST_PRESS),
        exercise(CHEST_PRESS),
      ],
    });
    expect(insertedMachineIds(client)).toEqual([null, MACHINE_A, MACHINE_B]);
    // Kept links were already the owner's; nothing new to check.
    expect(
      client.query.mock.calls.some(([sql]) =>
        /FROM gym_machines WHERE id = ANY/.test(sql)
      )
    ).toBe(false);
  });

  it('update sets, replaces and clears links that are sent', async () => {
    const client = makeClient({
      ownedMachines: [MACHINE_B],
      previousRows: [
        { exercise_id: CHEST_PRESS, machine_id: MACHINE_A },
        { exercise_id: LAT_PULL, machine_id: MACHINE_A },
      ],
    });
    vi.mocked(getClient).mockResolvedValue(client as never);
    await workoutPresetRepository.updateWorkoutPreset(7, USER_ID, {
      exercises: [
        exercise(CHEST_PRESS, { machine_id: MACHINE_B }),
        exercise(LAT_PULL, { machine_id: null }),
      ],
    });
    expect(insertedMachineIds(client)).toEqual([MACHINE_B, null]);
  });

  it("update refuses a machine that isn't the preset owner's", async () => {
    const client = makeClient({ ownedMachines: [] });
    vi.mocked(getClient).mockResolvedValue(client as never);
    await expect(
      workoutPresetRepository.updateWorkoutPreset(7, USER_ID, {
        exercises: [exercise(CHEST_PRESS, { machine_id: MACHINE_A })],
      })
    ).rejects.toThrow('Machine not found.');
    expect(insertedMachineIds(client)).toEqual([]);
  });

  it('every nested exercise read returns the machine through RLS', async () => {
    const client = makeClient({});
    vi.mocked(getClient).mockResolvedValue(client as never);
    await workoutPresetRepository.getWorkoutPresetById(7, USER_ID);
    await workoutPresetRepository.getWorkoutPresets(USER_ID, 1, 10);
    await workoutPresetRepository.searchWorkoutPresets('push', USER_ID);
    await workoutPresetRepository.getWorkoutPresetByName(USER_ID, 'A');
    const selects = client.query.mock.calls.filter(([sql]) =>
      /FROM workout_preset_exercises wpe/.test(sql)
    );
    expect(selects.length).toBeGreaterThanOrEqual(4);
    for (const [sql] of selects) {
      expect(sql).toContain(
        '(SELECT gm.id FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine_id'
      );
      expect(sql).toContain('AS machine,');
    }
  });

  it('treats UUIDs case-insensitively', async () => {
    const client = makeClient({
      ownedMachines: [MACHINE_A],
      previousRows: [{ exercise_id: BUTTERFLY, machine_id: MACHINE_B }],
    });
    vi.mocked(getClient).mockResolvedValue(client as never);
    await workoutPresetRepository.createWorkoutPreset({
      user_id: USER_ID,
      name: 'A',
      description: null,
      is_public: false,
      exercises: [
        exercise(CHEST_PRESS, { machine_id: MACHINE_A }),
        exercise(LAT_PULL, { machine_id: MACHINE_A.toUpperCase() }),
      ],
    });
    const lookup = client.query.mock.calls.find(([sql]) =>
      /FROM gym_machines WHERE id = ANY/.test(sql)
    );
    expect(lookup?.[1]?.[0]).toEqual([MACHINE_A]);

    // An uppercase exercise id still finds the link it had before.
    await workoutPresetRepository.updateWorkoutPreset(7, USER_ID, {
      exercises: [exercise(BUTTERFLY.toUpperCase())],
    });
    expect(insertedMachineIds(client).at(-1)).toBe(MACHINE_B);
  });
});

describe('workoutPresetRepository machine weight stacks (#3990)', () => {
  beforeEach(() => {
    vi.mocked(getClient).mockReset();
  });

  const presetWith = (weightStack: unknown) => ({
    query: vi.fn(async () => ({
      rows: [
        {
          id: 7,
          exercises: [
            {
              exercise_id: CHEST_PRESS,
              equipment: null,
              machine: {
                id: MACHINE_A,
                name: 'Lat pulldown',
                weight_stack: weightStack,
              },
            },
            { exercise_id: LAT_PULL, equipment: null, machine: null },
          ],
        },
      ],
    })),
    release: vi.fn(),
  });

  it('reads a stored stack that no longer parses as no stack', async () => {
    vi.mocked(getClient).mockResolvedValue(presetWith({ unit: 'kg' }) as never);
    const preset = await workoutPresetRepository.getWorkoutPresetById(
      7,
      USER_ID
    );
    expect(preset.exercises[0].machine.weight_stack).toBeNull();
    expect(preset.exercises[1].machine).toBeNull();
  });

  it('keeps a valid stack', async () => {
    const stack = {
      unit: 'kg',
      ranges: [{ from: 5, step: 5, to: 100 }],
      add_ons: [],
    };
    vi.mocked(getClient).mockResolvedValue(presetWith(stack) as never);
    const preset = await workoutPresetRepository.getWorkoutPresetById(
      7,
      USER_ID
    );
    expect(preset.exercises[0].machine.weight_stack).toEqual(stack);
  });
});
