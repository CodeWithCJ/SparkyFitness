import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  getPlanTemplatesForCalendar: vi.fn(),
  getActiveWorkoutPlanForDate: vi.fn(),
  getRunProgram: vi.fn(),
  updateWorkoutPlanTemplate: vi.fn(),
  withTrainingLock: vi.fn(
    async (_userId: string, run: () => Promise<unknown>) => run()
  ),
}));
vi.mock('../models/reportRepository.js', () => ({
  default: {
    getCalendarEntries: vi.fn(async () => []),
    getEntryDays: vi.fn(async () => new Map()),
    getPlanAssignmentsLoggedOn: vi.fn(async () => []),
    getTrainingLoadSessions: vi.fn(async () => []),
  },
}));
vi.mock('../models/workoutPlanTemplateRepository.js', () => ({
  default: {
    getPlanTemplatesForCalendar: mocks.getPlanTemplatesForCalendar,
    getActiveWorkoutPlanForDate: mocks.getActiveWorkoutPlanForDate,
  },
}));
vi.mock('../models/trainingBreakRepository.js', () => ({
  listTrainingBreaks: async () => [],
}));
vi.mock('../models/preferenceRepository.js', () => ({
  default: {
    getUserPreferences: vi.fn(async () => ({ first_day_of_week: 1 })),
  },
}));
vi.mock('../models/runProgramRepository.js', () => ({
  getRunProgram: mocks.getRunProgram,
}));
vi.mock('../services/walkingLoadService.js', () => ({
  getDailyWalkingLoads: vi.fn(async () => []),
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: {
    resolveZonesForUser: vi.fn(async () => ({
      floors: [95, 114, 133, 152, 171],
    })),
  },
}));
vi.mock('../services/workoutPlanTemplateService.js', () => ({
  default: { updateWorkoutPlanTemplate: mocks.updateWorkoutPlanTemplate },
}));
vi.mock('../utils/trainingLocks.js', () => ({
  withTrainingLock: mocks.withTrainingLock,
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('@workspace/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@workspace/shared')>()),
  // A Monday.
  todayInZone: () => '2026-10-12',
}));

import trainingPlannerRoutes from '../routes/v2/trainingPlannerRoutes.js';
import {
  planTrainingWeekInput,
  planTrainingWeekSchema,
} from '../ai/tools/schemas/trainingPlanner.js';
import { buildTrainingPlannerTools } from '../ai/tools/trainingPlannerTools.js';

const UPDATED = '2026-10-10T08:00:00.123Z';
const SAVED = '2026-10-12T09:00:00.000Z';
let actingAs = 'owner';
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.userId = 'owner';
  req.authenticatedUserId = actingAs;
  req.originalUserId = actingAs;
  next();
});
app.use('/planner', trainingPlannerRoutes);

const legs = [
  {
    primary_muscles: ['quadriceps'],
    secondary_muscles: [],
    set_types: Array(8).fill('normal'),
  },
];
const calendarAssignment = (
  id: number,
  day: number | null,
  heavy: boolean
) => ({
  id,
  day_of_week: day,
  session_index: null,
  session_name: `Session ${id}`,
  name: 'Preset',
  modality: null,
  is_preset: true,
  minutes: null,
  exercises: heavy ? legs : [],
});
/** Monday upper body, Friday legs. */
const weeklyPlan = {
  id: 7,
  plan_name: 'Gym',
  schedule_type: 'weekly',
  training_days: null,
  updated_at: new Date(UPDATED),
  start_day: '2026-10-01',
  end_day: null,
  assignments: [
    calendarAssignment(1, 1, false),
    calendarAssignment(2, 5, true),
  ],
};
const rotatingPlan = {
  ...weeklyPlan,
  schedule_type: 'sequential',
  training_days: [0, 1, 2, 3, 4, 5, 6],
  assignments: [{ ...calendarAssignment(1, null, false), session_index: 1 }],
};
const sets = [
  { id: 11, set_number: 1, set_type: 'normal', reps: 5, weight: 100 },
];
const storedWeekly = {
  id: 7,
  schedule_type: 'weekly',
  updated_at: new Date(UPDATED),
  assignments: [
    { id: 1, day_of_week: 1, exercise_id: 'e1', sort_order: 0, sets },
    { id: 2, day_of_week: 5, exercise_id: 'e2', sort_order: 1, sets },
  ],
};
let stored: object;
let written: unknown;

const suggest = async (body: object = {}) =>
  (await request(app).post('/planner/suggest').send(body)).body.suggestion;
const post = (path: string, body: object) =>
  request(app).post(`/planner/${path}`).send(body);

beforeEach(() => {
  vi.clearAllMocks();
  actingAs = 'owner';
  written = undefined;
  stored = storedWeekly;
  mocks.getPlanTemplatesForCalendar.mockResolvedValue([weeklyPlan]);
  mocks.getActiveWorkoutPlanForDate.mockResolvedValue([]);
  mocks.updateWorkoutPlanTemplate.mockImplementation(
    async (_user, _id, update) => {
      written = update(stored);
      return { updated_at: new Date(SAVED) };
    }
  );
  // Tuesday 30 minutes, Saturday 90.
  mocks.getRunProgram.mockResolvedValue({
    program_id: 'halfMarathon',
    enabled: true,
    next_index: 0,
    run_days: [2, 6],
    start_date: '2026-10-12',
    end_date: null,
    last_done_date: null,
    completion_log: [],
    workouts: Array.from({ length: 30 }, (_, i) => ({
      plan: {
        style: 'easy',
        steps: [{ kind: 'work', seconds: i % 2 ? 5400 : 1800 }],
      },
    })),
  });
});

describe('training planner', () => {
  it('suggests moving the leg day, then applies it with every set kept', async () => {
    const suggestion = await suggest();
    expect(suggestion).toMatchObject({
      planId: '7',
      state: 'better',
      updatedAt: UPDATED,
      move: { warnings: 0, changes: [{ from: 5, to: 3 }] },
    });
    const res = await post('apply', {
      planId: '7',
      updatedAt: UPDATED,
      moves: suggestion.move.changes,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      planId: '7',
      updatedAt: SAVED,
      regenerationFailed: false,
    });
    expect(written).toEqual({
      assignments: [
        expect.objectContaining({ id: 1, day_of_week: 1, sets }),
        expect.objectContaining({ id: 2, day_of_week: 3, sets }),
      ],
    });
  });

  it('answers 409 when the plan was deleted before the save', async () => {
    const suggestion = await suggest();
    mocks.updateWorkoutPlanTemplate.mockRejectedValueOnce(
      new Error('Workout plan template not found.')
    );
    const res = await post('apply', {
      planId: '7',
      updatedAt: UPDATED,
      moves: suggestion.move.changes,
    });
    expect(res.status).toBe(409);
  });

  it('refuses to undo on a rotation that holds a run now', async () => {
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([
      {
        ...rotatingPlan,
        assignments: [
          {
            ...calendarAssignment(1, null, false),
            session_index: 1,
            exercises: [
              {
                name: 'Easy run',
                category: 'cardio',
                primary_muscles: [],
                secondary_muscles: [],
                set_types: [],
              },
            ],
          },
        ],
      },
    ]);
    mocks.updateWorkoutPlanTemplate.mockClear();
    const res = await post('undo', {
      planId: 7,
      updatedAt: UPDATED,
      moves: [{ from: 1, to: 2 }],
    });
    expect(res.status).toBe(409);
    expect(mocks.updateWorkoutPlanTemplate).not.toHaveBeenCalled();
  });

  it('refuses to undo a weekday that now holds a run, in a weekly plan', async () => {
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([
      {
        ...weeklyPlan,
        assignments: [
          {
            ...calendarAssignment(2, 3, false),
            exercises: [
              {
                name: 'Easy run',
                category: 'cardio',
                primary_muscles: [],
                secondary_muscles: [],
                set_types: [],
              },
            ],
          },
        ],
      },
    ]);
    mocks.updateWorkoutPlanTemplate.mockClear();
    const res = await post('undo', {
      planId: 7,
      updatedAt: UPDATED,
      moves: [{ from: 5, to: 3 }],
    });
    expect(res.status).toBe(409);
    expect(mocks.updateWorkoutPlanTemplate).not.toHaveBeenCalled();
  });

  it('checks and saves a better week while the run program is held still', async () => {
    mocks.withTrainingLock.mockClear();
    const suggestion = await suggest();
    expect(mocks.withTrainingLock).not.toHaveBeenCalled();
    await post('apply', {
      planId: '7',
      updatedAt: UPDATED,
      moves: suggestion.move.changes,
    });
    expect(mocks.withTrainingLock).toHaveBeenCalledTimes(1);
    expect(mocks.withTrainingLock).toHaveBeenCalledWith(
      'owner',
      expect.any(Function)
    );
  });

  it('refuses changes that are not what it suggests now', async () => {
    const body = { planId: 7, updatedAt: UPDATED, moves: [{ from: 5, to: 3 }] };
    const other = await post('apply', { ...body, moves: [{ from: 5, to: 2 }] });
    expect(other.status).toBe(409);
    // The run program was switched off in between: nothing clashes any more.
    mocks.getRunProgram.mockResolvedValue(null);
    expect((await post('apply', body)).status).toBe(409);
    expect(mocks.updateWorkoutPlanTemplate).not.toHaveBeenCalled();
  });

  it('refuses a plan that was saved since', async () => {
    stored = { ...storedWeekly, updated_at: new Date(SAVED) };
    for (const path of ['apply', 'undo']) {
      const res = await post(path, {
        planId: 7,
        updatedAt: UPDATED,
        moves: [{ from: 5, to: 3 }],
      });
      expect(res.status, path).toBe(409);
    }
    expect(written).toBeUndefined();
  });

  it('puts the days back', async () => {
    stored = {
      ...storedWeekly,
      assignments: [
        storedWeekly.assignments[0],
        { ...storedWeekly.assignments[1], day_of_week: 3 },
      ],
    };
    const res = await post('undo', {
      planId: 7,
      updatedAt: UPDATED,
      moves: [{ from: 5, to: 3 }],
    });
    expect(res.status).toBe(200);
    expect(written).toMatchObject({
      assignments: [{}, { day_of_week: 5, sets }],
    });
  });

  it('drops a day of a rotating plan and brings it back', async () => {
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([rotatingPlan]);
    const suggestion = await suggest();
    expect(suggestion.move).toBeNull();
    const { changes } = suggestion.fewer;
    expect(changes).toMatchObject([{ to: null }]);
    const body = { planId: 7, updatedAt: UPDATED, moves: changes };
    stored = {
      schedule_type: 'sequential',
      updated_at: new Date(UPDATED),
      training_days: rotatingPlan.training_days,
    };
    expect((await post('apply', body)).status).toBe(200);
    const left = (written as { training_days: number[] }).training_days;
    expect(left).toHaveLength(6);
    expect(left).not.toContain(changes[0].from);

    stored = { ...stored, training_days: left };
    expect((await post('undo', body)).status).toBe(200);
    const back = (written as { training_days: number[] }).training_days;
    expect([...back].sort()).toEqual(rotatingPlan.training_days);
  });

  it('answers null without a running plan and skips one that is over', async () => {
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([
      { ...weeklyPlan, end_day: '2026-10-11' },
    ]);
    expect(await suggest()).toBeNull();
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([weeklyPlan]);
    expect(await suggest({ planId: 8 })).toBeNull();
  });

  it('picks the plan that can be improved', async () => {
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([
      { ...weeklyPlan, id: 6, assignments: [] },
      weeklyPlan,
    ]);
    expect((await suggest()).planId).toBe('7');
  });

  it('is for the person themselves only', async () => {
    actingAs = 'someone-else';
    for (const path of ['suggest', 'apply', 'undo']) {
      expect((await post(path, {})).status, path).toBe(403);
    }
  });

  it('refuses a malformed body', async () => {
    expect((await post('suggest', { planId: 'x' })).status).toBe(400);
    expect((await post('apply', { planId: 7 })).status).toBe(400);
    expect(
      (
        await post('apply', {
          planId: 7,
          updatedAt: UPDATED,
          moves: [{ from: 7, to: 1 }],
        })
      ).status
    ).toBe(400);
  });
});

describe('sparky_plan_training_week', () => {
  const call = async (args: object): Promise<string> =>
    String(
      await buildTrainingPlannerTools(
        'owner',
        'UTC'
      ).sparky_plan_training_week.execute?.(
        args as never,
        {
          toolCallId: 't',
          messages: [],
        } as never
      )
    );
  const apply = {
    action: 'apply_training_week',
    plan_id: 7,
    plan_version: UPDATED,
    moves: [{ from: 'fri', to: 'Wed' }],
  };

  it('explains the suggestion with what is needed to apply it', async () => {
    const text = await call({});
    expect(text).toContain('Fri to Wed: clears heavy legs the day before');
    expect(text).toContain(`plan_id 7, plan_version ${UPDATED}`);
    expect(text).toContain('moves=[{"from":5,"to":3}]');
  });
  it('changes nothing until the person agreed', async () => {
    expect(await call(apply)).toContain('Nothing was changed');
    expect(mocks.updateWorkoutPlanTemplate).not.toHaveBeenCalled();
    expect(await call({ ...apply, confirmed: true })).toContain(
      'Lifting days changed: Fri to Wed.'
    );
    expect(written).toBeDefined();
  });
  it('takes a dropped day from a client that cannot send null', () => {
    for (const move of [{}, { to: '' }, { to: 'null' }, { to: 'drop' }]) {
      const args = { ...apply, moves: [{ from: 'fri', ...move }] };
      expect(planTrainingWeekInput.safeParse(args).success).toBe(true);
      expect(planTrainingWeekSchema.parse(args)).toMatchObject({
        moves: [{ from: 5, to: null }],
      });
    }
  });
  it('undoes a change with the version it answered with', async () => {
    expect(await call({ ...apply, confirmed: true })).toContain(
      `plan_version ${SAVED}`
    );
    stored = {
      ...storedWeekly,
      updated_at: new Date(SAVED),
      assignments: [
        storedWeekly.assignments[0],
        { ...storedWeekly.assignments[1], day_of_week: 3 },
      ],
    };
    const undo = { ...apply, action: 'undo_training_week' };
    written = undefined;
    expect(await call({ ...undo, plan_version: SAVED })).toContain(
      'Nothing was changed'
    );
    expect(written).toBeUndefined();
    // The version from before the change is out of date by now.
    expect(await call({ ...undo, confirmed: true })).toContain(
      'cannot be undone'
    );
    expect(
      await call({ ...undo, plan_version: SAVED, confirmed: true })
    ).toContain('Lifting days put back (undid Fri to Wed)');
    expect(written).toMatchObject({
      assignments: [{ day_of_week: 1 }, { day_of_week: 5 }],
    });
  });
  it('shows the week with runs, lifting and clashes', async () => {
    const text = await call({ action: 'get_training_calendar' });
    expect(text).toContain('Training from 2026-10-12 to 2026-10-18');
    expect(text).toContain(
      'Mon 2026-10-12\n- strength: Session 1 (upcoming)\nTue 2026-10-13\n- running: halfMarathon, workout 1, 30 min (upcoming)\nWed 2026-10-14: nothing'
    );
    expect(text).toContain(
      '- 2026-10-16: heavy legs the day before a long run'
    );
    expect(await call({ start_date: '2026-10-19' })).toContain(
      'from 2026-10-19 to 2026-10-25'
    );
    expect(
      await call({ start_date: '2026-10-01', end_date: '2026-12-01' })
    ).toContain('1 to 31 days');
  });
  it('refuses changes it did not suggest', async () => {
    expect(
      await call({ ...apply, moves: [{ from: 5, to: 2 }], confirmed: true })
    ).toContain('Call suggest_training_week again');
    expect(written).toBeUndefined();
  });
});
