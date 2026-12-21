import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { vi, beforeEach, describe, expect, it } from 'vitest';
import workoutPresetService from '../services/workoutPresetService.js';
import workoutPresetRoutes from '../routes/workoutPresetRoutes.js';

vi.mock('../middleware/authMiddleware', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticate: (req: any, res: any, next: any) => next(),
}));

vi.mock('../services/workoutPresetService.js', () => ({
  default: {
    createWorkoutPreset: vi.fn(),
    updateWorkoutPreset: vi.fn(),
  },
}));

vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const USER_ID = '99999999-9999-4999-8999-999999999999';
const EXERCISE_ID = '11111111-1111-4111-8111-111111111111';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getRouteHandlers(method: any, path: any) {
  const layer = workoutPresetRoutes.stack.find(
    (entry) =>
      entry.route &&
      entry.route.path === path &&
      // @ts-expect-error TS(2339): Property 'methods' does not exist on type 'IRoute'.
      entry.route.methods[method.toLowerCase()]
  );
  if (!layer) {
    throw new Error(`Route ${method.toUpperCase()} ${path} not found`);
  }
  // @ts-expect-error TS(2532): Object is possibly 'undefined'.
  return layer.route.stack.map((entry) => entry.handle);
}

async function invokeRoute(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  method: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  path: any,
  { body = {}, params = {} } = {}
) {
  const handlers = getRouteHandlers(method, path);
  const req = {
    body,
    params,
    userId: USER_ID,
    originalUserId: USER_ID,
  };
  let statusCode = 200;
  let responseBody: Record<string, unknown> | undefined;
  let finished = false;
  const res = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    status(code: any) {
      statusCode = code;
      return this;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json(payload: any) {
      responseBody = payload;
      finished = true;
      return this;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    send(payload: any) {
      responseBody = payload;
      finished = true;
      return this;
    },
  };
  for (const handler of handlers) {
    let nextCalled = false;
    await new Promise((resolve, reject) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const next = (error: any) => {
        nextCalled = true;
        if (error) {
          reject(error);
          return;
        }
        // @ts-expect-error TS(2794): Expected 1 arguments, but got 0.
        resolve();
      };
      try {
        // @ts-expect-error TS(2345): req is a partial stub.
        const result = handler(req, res, next);
        Promise.resolve(result)
          .then(() => {
            if (!nextCalled) {
              // @ts-expect-error TS(2794): Expected 1 arguments, but got 0.
              resolve();
            }
          })
          .catch(reject);
      } catch (error) {
        reject(error);
      }
    });
    if (finished) {
      break;
    }
  }
  return {
    statusCode,
    body: responseBody,
  };
}

function validCreateBody() {
  return {
    user_id: USER_ID,
    name: 'Push Day',
    description: null,
    is_public: false,
    exercises: [
      {
        exercise_id: EXERCISE_ID,
        image_url: null,
        sort_order: 0,
        superset_group: 1,
        sets: [
          {
            set_number: 1,
            set_type: 'normal',
            reps: 10,
            weight: 60,
            duration: null,
            rest_time: 90,
            notes: null,
          },
        ],
      },
    ],
  };
}

describe('workoutPresetRoutes request validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(workoutPresetService.createWorkoutPreset).mockResolvedValue({
      id: 7,
    });
    vi.mocked(workoutPresetService.updateWorkoutPreset).mockResolvedValue({
      id: 7,
    });
  });

  it('accepts a valid create payload and passes superset_group through', async () => {
    const { statusCode } = await invokeRoute('post', '/', {
      body: validCreateBody(),
    });

    expect(statusCode).toBe(201);
    const [userId, data] = vi.mocked(workoutPresetService.createWorkoutPreset)
      .mock.calls[0];
    expect(userId).toBe(USER_ID);
    // Ownership comes from the authenticated request; a body user_id (even
    // the caller's own) is stripped by the schema and never reaches the
    // service, which injects req.userId itself.
    expect(data.user_id).toBeUndefined();
    expect(data.exercises[0].superset_group).toBe(1);
  });

  it('strips a spoofed body user_id so ownership cannot be forged', async () => {
    const body = {
      ...validCreateBody(),
      user_id: '00000000-0000-4000-8000-000000000000',
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
    const [userId, data] = vi.mocked(workoutPresetService.createWorkoutPreset)
      .mock.calls[0];
    expect(userId).toBe(USER_ID);
    expect(data.user_id).toBeUndefined();
  });

  it('accepts an absent superset_group (repository defaults it to null)', async () => {
    const body = {
      user_id: USER_ID,
      name: 'Push Day',
      exercises: [{ exercise_id: EXERCISE_ID, sort_order: 0, sets: [] }],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0].superset_group).toBeUndefined();
  });

  it('passes per-set distance (km) through on create', async () => {
    const body = validCreateBody();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (body.exercises[0].sets[0] as any).duration = 1500;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (body.exercises[0].sets[0] as any).distance = 5.2;

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0].sets[0].distance).toBe(5.2);
  });

  it('passes a negative ramp_increment (back-off ramp) through on create', async () => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [{ ...base.exercises[0], ramp_increment: -4.54 }],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0].ramp_increment).toBe(-4.54);
  });

  it('rejects a ramp_increment outside numeric(6,2) with 400', async () => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [{ ...base.exercises[0], ramp_increment: 10000 }],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(400);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('passes failure handling and AMRAP bonus settings through on create', async () => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [
        {
          ...base.exercises[0],
          failures_allowed: 1,
          deload_percent: 10,
          amrap_bonus_reps: 10,
          amrap_bonus_multiplier: 2,
        },
      ],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0]).toMatchObject({
      failures_allowed: 1,
      deload_percent: 10,
      amrap_bonus_reps: 10,
      amrap_bonus_multiplier: 2,
    });
  });

  it('passes double progression settings through on create', async () => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [
        {
          ...base.exercises[0],
          progression_mode: 'double_progression',
          rep_goal: 12,
          rep_range_min: 8,
          rep_step: 2,
        },
      ],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0]).toMatchObject({
      progression_mode: 'double_progression',
      rep_goal: 12,
      rep_range_min: 8,
      rep_step: 2,
    });
  });

  it('accepts double progression with the range left empty', async () => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [
        {
          ...base.exercises[0],
          progression_mode: 'double_progression',
          rep_goal: null,
        },
      ],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
  });

  it.each([
    // An empty rep goal counts as the default top of 12.
    [
      'with the bottom above the default top',
      { rep_goal: null, rep_range_min: 15 },
    ],
    ['with the bottom above the rep goal', { rep_goal: 8, rep_range_min: 12 }],
    ['with no range to climb', { rep_goal: 8, rep_range_min: 8 }],
    ['with a rep goal of 1', { rep_goal: 1 }],
    ['with a rep step above the limit', { rep_goal: 12, rep_step: 11 }],
  ])('rejects double progression %s with 400', async (_label, fields) => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [
        {
          ...base.exercises[0],
          progression_mode: 'double_progression',
          ...fields,
        },
      ],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(400);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('keeps a decimal deload and multiplier as sent', async () => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [
        {
          ...base.exercises[0],
          deload_percent: 12.5,
          amrap_bonus_multiplier: 1.25,
        },
      ],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(201);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.exercises[0]).toMatchObject({
      deload_percent: 12.5,
      amrap_bonus_multiplier: 1.25,
    });
  });

  it('stores the decimals in unconstrained numeric columns', () => {
    // numeric(p, s) would round 1.25 to 1.3, and 1.01 to 1.0, which fails
    // the multiplier check and rolls the preset save back.
    const sql = readFileSync(
      fileURLToPath(
        new URL(
          '../db/migrations/20261129120000_add_failure_handling_to_workout_preset_exercises.sql',
          import.meta.url
        )
      ),
      'utf8'
    );
    expect(sql).toMatch(/deload_percent numeric,/);
    expect(sql).toMatch(/amrap_bonus_multiplier numeric;/);
  });

  it.each([
    ['failures_allowed', 6],
    ['failures_allowed', 1.5],
    ['deload_percent', 0],
    ['deload_percent', 60],
    ['amrap_bonus_reps', 0],
    ['amrap_bonus_multiplier', 1],
    ['amrap_bonus_multiplier', 6],
  ])('rejects %s = %s with 400', async (field, value) => {
    const base = validCreateBody();
    const body = {
      ...base,
      exercises: [{ ...base.exercises[0], [field]: value }],
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(400);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric distance with 400', async () => {
    const body = validCreateBody();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (body.exercises[0].sets[0] as any).distance = '5k';

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(400);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('rejects a non-integer superset_group with 400', async () => {
    const body = validCreateBody();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (body.exercises[0] as any).superset_group = 1.5;

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(400);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });

  it('rejects a string superset_group on update with 400', async () => {
    const { statusCode } = await invokeRoute('put', '/:id', {
      body: {
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            superset_group: 'a' as any,
            sets: [],
          },
        ],
      },
      params: { id: '7' },
    });

    expect(statusCode).toBe(400);
    expect(workoutPresetService.updateWorkoutPreset).not.toHaveBeenCalled();
  });

  it('strips web-shaped spread fields instead of rejecting them', async () => {
    // The web preset editor spreads full response objects (ids, exercise_name,
    // category, joined fields) into its save payload; strip mode must accept.
    const { statusCode } = await invokeRoute('put', '/:id', {
      body: {
        name: 'Push Day',
        description: null,
        is_public: false,
        exercises: [
          {
            id: 101,
            exercise_id: EXERCISE_ID,
            exercise_name: 'Bench Press',
            category: 'Strength',
            image_url: null,
            sort_order: 0,
            superset_group: 2,
            sets: [
              {
                id: 55,
                set_number: 1,
                set_type: 'normal',
                reps: 10,
                weight: 60,
                duration: null,
                rest_time: null,
                notes: null,
              },
            ],
          },
        ],
      },
      params: { id: '7' },
    });

    expect(statusCode).toBe(200);
    const [, , data] = vi.mocked(workoutPresetService.updateWorkoutPreset).mock
      .calls[0];
    const exercise = data.exercises[0];
    expect(exercise.superset_group).toBe(2);
    expect(exercise).not.toHaveProperty('id');
    expect(exercise).not.toHaveProperty('exercise_name');
    expect(exercise.sets[0]).not.toHaveProperty('id');
  });

  it('accepts valid workout_format and time_cap_seconds on POST', async () => {
    const { statusCode } = await invokeRoute('post', '/', {
      body: {
        name: '12-min AMRAP',
        workout_format: 'amrap',
        time_cap_seconds: 720,
        exercises: [],
      },
    });

    expect(statusCode).toBe(201);
    const [, data] = vi.mocked(workoutPresetService.createWorkoutPreset).mock
      .calls[0];
    expect(data.workout_format).toBe('amrap');
    expect(data.time_cap_seconds).toBe(720);
  });

  it('rejects invalid workout_format on POST', async () => {
    const { statusCode, body } = await invokeRoute('post', '/', {
      body: {
        name: 'Invalid Format',
        workout_format: 'invalid_format',
        exercises: [],
      },
    });

    expect(statusCode).toBe(400);
    expect(body?.error).toBe('Invalid workout preset payload.');
  });

  it('rejects a preset whose exercises exceed the total set budget', async () => {
    const sets = Array.from({ length: 200 }, (_, index) => ({
      set_number: index + 1,
      reps: 5,
    }));
    const body = {
      name: 'Too Many Sets',
      exercises: Array.from({ length: 11 }, () => ({
        exercise_id: EXERCISE_ID,
        sets,
      })),
    };

    const { statusCode } = await invokeRoute('post', '/', { body });

    expect(statusCode).toBe(400);
    expect(workoutPresetService.createWorkoutPreset).not.toHaveBeenCalled();
  });
});
