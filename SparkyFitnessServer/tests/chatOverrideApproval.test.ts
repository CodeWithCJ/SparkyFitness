import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonSchema, tool, type ToolSet } from 'ai';
import {
  confirmApprovedCalls,
  createChatApprovalGate,
  DESTRUCTIVE_ACTIONS,
  isOverrideToolCall,
  OVERRIDE_ACTIONS,
  refuseUnrenderableApprovals,
} from '../ai/chatToolApproval.js';
import { MCP_TOOL_READ_ACCESS } from '../ai/mcp/toolAccess.js';
import { buildChatbotTools } from '../ai/tools/index.js';
import { findReplacedCheckinValues } from '../ai/checkinOverrides.js';
import { getChatApprovalSummary } from '../ai/chatApprovalSummary.js';
import {
  getCheckInMeasurementsByDate,
  getCustomMeasurementEntriesByDate,
} from '../models/measurementRepository.js';
import measurementService from '../services/measurementService.js';
import preferenceService from '../services/preferenceService.js';
import goalService from '../services/goalService.js';
import goalRepository from '../models/goalRepository.js';
import fastingRepository from '../models/fastingRepository.js';
import sleepRepository from '../models/sleepRepository.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../models/measurementRepository.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCheckInMeasurementsByDate: vi.fn(),
  getCustomMeasurementEntriesByDate: vi.fn(),
}));

// Writes that only add, so they run without a card. A new write action must go
// here or in OVERRIDE_ACTIONS / DESTRUCTIVE_ACTIONS.
const ADD_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  sparky_manage_allergens: ['add_allergen'],
  sparky_manage_checkin: [
    // These three ask when the day already holds a value they would replace.
    'log_biometrics',
    'log_custom_metric',
    'log_sleep',
    'create_category',
    'log_mood',
    'log_fasting',
    'log_blood_pressure',
  ],
  sparky_manage_custom_nutrients: ['create_custom_nutrient'],
  sparky_manage_exercise: [
    'create_exercise',
    'log_exercise',
    'log_workout_preset',
    'log_workout',
    'duplicate_exercise',
    'import_free_exercise_db',
    'create_workout_preset',
    'rate_workout',
  ],
  sparky_manage_favorites: ['add_favorite'],
  // Sparky's own notes and task list, not the person's diary data.
  sparky_food_assistant_state: [
    'remember_preference',
    'start_task',
    'checkpoint_task',
    'resume_task',
  ],
  sparky_manage_food: [
    'log_food',
    'log_external_food',
    'log_meal',
    'copy_from_yesterday',
    'create_food',
    'create_meal',
    'save_as_meal_template',
    'log_water',
  ],
  sparky_manage_habits: ['log_habit'],
  sparky_manage_meal_plans: ['duplicate_meal_plan'],
  // Setting goals asks only when it clears one (clearsRunningGoals).
  sparky_manage_run_program: ['create_own_run_program', 'set_running_goals'],
  sparky_manage_medications: [
    'log',
    'log_injection',
    'create_medication',
    'add_schedule',
  ],
  sparky_manage_symptoms: [
    'create_definition',
    'log_entry',
    'start_episode',
    'update_severity',
    'end_episode',
    'mark_symptom_free',
    'log_bowel_movement',
    'mark_no_bowel_movement',
    'create_option',
  ],
  sparky_manage_water_containers: [
    'create_water_container',
    'set_primary_water_container',
  ],
  sparky_manage_workout_plans: ['create_workout_plan'],
  sparky_manage_workout_splits: ['import_workout_split'],
};

interface ActionSchema {
  options?: unknown;
  unwrap?: () => ActionSchema;
  _def?: { entries?: Record<string, string>; innerType?: ActionSchema };
}

function enumValues(schema: ActionSchema | undefined): string[] | null {
  if (!schema) return null;
  if (Array.isArray(schema.options)) return schema.options as string[];
  if (schema._def?.entries) return Object.values(schema._def.entries);
  return enumValues(schema._def?.innerType ?? schema.unwrap?.());
}

beforeEach(() => vi.restoreAllMocks());

describe('override classification', () => {
  it('sorts every write action into add, override or delete', () => {
    const tools: Record<string, unknown> = buildChatbotTools(
      'user',
      'UTC',
      'full',
      false
    );
    const unsorted: string[] = [];
    for (const [name, tool] of Object.entries(tools)) {
      const actions = enumValues(
        (tool as { inputSchema?: { shape?: Record<string, ActionSchema> } })
          .inputSchema?.shape?.action
      );
      if (!actions || name === 'sparky_daily_checkin_wizard') continue;
      const access = MCP_TOOL_READ_ACCESS[name];
      if (access === 'read') continue;
      const sorted = new Set([
        ...(access ?? []),
        ...(ADD_ACTIONS[name] ?? []),
        ...(OVERRIDE_ACTIONS[name] ?? []),
        ...(DESTRUCTIVE_ACTIONS[name] ?? []),
      ]);
      for (const action of actions) {
        if (!sorted.has(action)) unsorted.push(`${name}.${action}`);
      }
    }
    expect(unsorted).toEqual([]);
  });

  it('finds an override however the model wraps it', () => {
    for (const input of [
      { action: 'set_goals', protein: 150 },
      { set_goals: { protein: 150 } },
      { protein: 150 },
      { action: 'list_goal_timeline', set_goals: { protein: 150 } },
    ]) {
      expect(isOverrideToolCall('sparky_manage_goals', input)).toBe(true);
    }
    expect(
      isOverrideToolCall('sparky_manage_goals', {
        action: 'list_goal_timeline',
      })
    ).toBe(false);
    expect(
      isOverrideToolCall('sparky_manage_goals', { target_date: '2026-12-01' })
    ).toBe(false);
    // Nested data that is not a wrapper must not ask.
    expect(
      isOverrideToolCall('sparky_manage_food', {
        action: 'create_food',
        custom_nutrients: { zinc: 1 },
      })
    ).toBe(false);
  });
});

function decide(
  gate: ReturnType<typeof createChatApprovalGate>,
  toolName: string,
  input: unknown
) {
  return gate.toolApproval({
    toolCall: { type: 'tool-call', toolName, toolCallId: 'call', input },
    tools: {
      [toolName]: tool({ inputSchema: jsonSchema({ type: 'object' }) }),
    },
    messages: [],
    toolsContext: {},
    runtimeContext: undefined,
  } as unknown as Parameters<typeof gate.toolApproval>[0]);
}

describe('override cards', () => {
  const user = [{ role: 'user', content: 'Change it.' }];

  it('asks for a goal change and not for a food log', async () => {
    const gate = createChatApprovalGate(user);
    expect(
      await decide(gate, 'sparky_manage_goals', {
        action: 'set_goals',
        protein: 150,
      })
    ).toBe('user-approval');
    expect(
      await decide(gate, 'sparky_manage_food', { action: 'log_food' })
    ).toBe('not-applicable');
  });

  it('asks for a check-in only when it replaces a saved value', async () => {
    const replaces = vi.fn(async () => true);
    const gate = createChatApprovalGate(user, new Map(), [], replaces);
    const input = { action: 'log_biometrics', weight: 80 };
    expect(await decide(gate, 'sparky_manage_checkin', input)).toBe(
      'user-approval'
    );
    replaces.mockResolvedValue(false);
    expect(await decide(gate, 'sparky_manage_checkin', input)).toBe(
      'not-applicable'
    );
  });

  it('asks for a fast edit or delete, and not for a call without an action', async () => {
    const gate = createChatApprovalGate(user, new Map(), [], async () => false);
    for (const input of [
      { action: 'delete_fasting', fast_id: 'f' },
      { action: 'update_fasting', fast_id: 'f' },
      { delete_fasting: { fast_id: 'f' } },
      { log_mood: { delete_fasting: { fast_id: 'f' } } },
    ]) {
      expect(await decide(gate, 'sparky_manage_checkin', input)).toBe(
        'user-approval'
      );
    }
    for (const input of [
      { weight: 80 },
      { action: 'list_fasting' },
      { action: 'log_fasting', start_time: '2026-06-01T20:00:00Z' },
    ]) {
      expect(await decide(gate, 'sparky_manage_checkin', input)).toBe(
        'not-applicable'
      );
    }
  });

  it('names the saved fast on the card', async () => {
    const fast_id = '11111111-1111-4111-8111-111111111111';
    const read = vi.spyOn(fastingRepository, 'getFastingById');
    read.mockResolvedValue({
      id: fast_id,
      start_time: new Date('2026-06-01T20:00:00Z'),
      end_time: new Date('2026-06-02T12:00:00Z'),
    });
    expect(
      await getChatApprovalSummary(
        'sparky_manage_checkin',
        { action: 'delete_fasting', fast_id },
        'u'
      )
    ).toEqual({
      text: 'Fast 2026-06-01 20:00 → 2026-06-02 12:00',
      kind: 'delete',
    });
    expect(
      await getChatApprovalSummary(
        'sparky_manage_checkin',
        {
          action: 'update_fasting',
          fast_id,
          end_time: '2026-06-02T10:00:00Z',
        },
        'u'
      )
    ).toEqual({
      text: 'Change Fast 2026-06-01 20:00 → 2026-06-02 12:00: end → 2026-06-02 10:00',
      kind: 'change',
    });
    read.mockResolvedValue({
      id: fast_id,
      status: 'ACTIVE',
      start_time: new Date('2026-06-01T20:00:00Z'),
      end_time: null,
    });
    expect(
      await getChatApprovalSummary(
        'sparky_manage_checkin',
        {
          action: 'update_fasting',
          fast_id,
          end_time: '2026-06-02T10:00:00Z',
        },
        'u'
      )
    ).toEqual({
      text: 'Change Fast 2026-06-01 20:00 → now: end → 2026-06-02 10:00, status → COMPLETED',
      kind: 'change',
    });
    read.mockResolvedValue({
      id: fast_id,
      status: 'CANCELLED',
      start_time: new Date('2026-06-01T20:00:00Z'),
      end_time: null,
    });
    expect(
      await getChatApprovalSummary(
        'sparky_manage_checkin',
        { action: 'delete_fasting', fast_id },
        'u'
      )
    ).toEqual({ text: 'Fast 2026-06-01 20:00 → no end', kind: 'delete' });
    read.mockResolvedValue(undefined);
    expect(
      await getChatApprovalSummary(
        'sparky_manage_checkin',
        { action: 'delete_fasting', fast_id },
        'u'
      )
    ).toBeUndefined();
  });

  function toolSet(name: string) {
    const execute = vi.fn(async (input: unknown) => input);
    const tools: ToolSet = {
      [name]: tool({ inputSchema: jsonSchema({ type: 'object' }), execute }),
    };
    const run = (input: unknown) =>
      tools[name]!.execute!(input as never, {} as never);
    return { tools, execute, run };
  }

  it('passes confirmed=true to an allowed call so the tool asks no twice', async () => {
    const { tools, execute, run } = toolSet('sparky_manage_workout_plans');
    confirmApprovedCalls(tools);
    await run({ action: 'update_workout_plan', plan_id: 'p' });
    expect(execute).toHaveBeenLastCalledWith(
      { action: 'update_workout_plan', plan_id: 'p', confirmed: true },
      {}
    );
    await run({ action: 'create_workout_plan' });
    expect(execute).toHaveBeenLastCalledWith(
      { action: 'create_workout_plan' },
      {}
    );
  });

  it('passes confirmed=true to the approved training and run program changes', async () => {
    const { tools, execute, run } = toolSet('sparky_manage_run_program');
    confirmApprovedCalls(tools, 'always_ask');
    for (const input of [
      { action: 'update_own_run_program', program_id: 'p' },
      { action: 'delete_own_run_program', program_id: 'p' },
      { action: 'set_running_goals', race_date: null },
    ]) {
      await run(input);
      expect(execute).toHaveBeenLastCalledWith(
        { ...input, confirmed: true },
        {}
      );
    }
    const planner = toolSet('sparky_plan_training_week');
    confirmApprovedCalls(planner.tools);
    await planner.run({ action: 'undo_training_week', plan_id: 'p' });
    expect(planner.execute).toHaveBeenLastCalledWith(
      { action: 'undo_training_week', plan_id: 'p', confirmed: true },
      {}
    );
  });

  it('refuses overrides where no card can be shown', async () => {
    const { tools, execute, run } = toolSet('sparky_manage_goals');
    refuseUnrenderableApprovals(tools, user);
    expect(await run({ action: 'set_goals', protein: 150 })).toContain(
      'FORBIDDEN'
    );
    expect(execute).not.toHaveBeenCalled();
    await run({ action: 'list_goal_timeline' });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe('replaced check-in values', () => {
  const weigh = { action: 'log_biometrics', weight: 80, weight_unit: 'kg' };

  beforeEach(() => {
    vi.spyOn(preferenceService, 'getUserPreferences').mockResolvedValue({
      default_weight_unit: 'kg',
    } as never);
  });

  it('reports nothing for a first or repeated weight, and a change otherwise', async () => {
    vi.mocked(getCheckInMeasurementsByDate).mockResolvedValue(undefined);
    expect(await findReplacedCheckinValues(weigh, 'u')).toEqual([]);
    vi.mocked(getCheckInMeasurementsByDate).mockResolvedValue({
      weight: '80.00',
    });
    expect(await findReplacedCheckinValues(weigh, 'u')).toEqual([]);
    vi.mocked(getCheckInMeasurementsByDate).mockResolvedValue({
      weight: '82.50',
    });
    expect(await findReplacedCheckinValues(weigh, 'u')).toEqual([
      { label: 'Weight', from: '82.5 kg', to: '80 kg' },
    ]);
    expect(
      await getChatApprovalSummary('sparky_manage_checkin', weigh, 'u')
    ).toEqual({ text: 'Weight 82.5 kg → 80 kg', kind: 'change' });
  });

  it('only asks for custom metrics that keep one value a day or hour', async () => {
    const categories = vi.spyOn(measurementService, 'getCustomCategories');
    vi.mocked(getCustomMeasurementEntriesByDate).mockResolvedValue([
      { category_id: 'c', source: 'manual', value: '5', notes: null },
    ] as never);
    const log = {
      action: 'log_custom_metric',
      category_name: 'Grip',
      value: 7,
    };
    categories.mockResolvedValue([
      { id: 'c', name: 'Grip', frequency: 'All' },
    ] as never);
    expect(await findReplacedCheckinValues(log, 'u')).toEqual([]);
    categories.mockResolvedValue([
      { id: 'c', name: 'Grip', frequency: 'Daily' },
    ] as never);
    expect(await findReplacedCheckinValues(log, 'u')).toEqual([
      { label: 'Grip', from: '5', to: '7' },
    ]);
  });
});

it('checks a check-in that names your own account', async () => {
  vi.mocked(getCheckInMeasurementsByDate).mockResolvedValue({ weight: '80' });
  vi.spyOn(preferenceService, 'getUserPreferences').mockResolvedValue({
    default_weight_unit: 'kg',
  });
  const call = {
    action: 'log_biometrics',
    entry_date: '2026-12-22',
    family_member_id: 'me',
  };
  expect(
    await findReplacedCheckinValues({ ...call, weight: 80.0000001 }, 'u')
  ).toEqual([{ label: 'Weight', from: '80 kg', to: '80.0000001 kg' }]);
  expect(
    await findReplacedCheckinValues(
      { ...call, weight: 82000, weight_unit: 'g' },
      'u'
    )
  ).toEqual([{ label: 'Weight', from: '80000 g', to: '82000 g' }]);
});

it('asks before a sleep log replaces a saved session', async () => {
  const find = vi
    .spyOn(sleepRepository, 'findSameSessionEntry')
    .mockResolvedValue(undefined);
  const call = { action: 'log_sleep', entry_date: '2026-12-22' };
  expect(await findReplacedCheckinValues(call, 'u')).toEqual([]);
  expect(find).toHaveBeenLastCalledWith(
    'u',
    '2026-12-22',
    'manual',
    '2026-12-21T23:00:00.000Z',
    '2026-12-22T07:00:00.000Z'
  );
  find.mockResolvedValue({ id: 's1', duration_in_seconds: 27000 });
  expect(await findReplacedCheckinValues(call, 'u')).toEqual([
    { label: 'Sleep', from: 'saved session of 7.5 h', to: 'this log' },
  ]);
});

it('shows old and new goal values on the card', async () => {
  vi.spyOn(goalService, 'getUserGoals').mockResolvedValue({
    protein: 192.5,
  } as never);
  vi.spyOn(goalRepository, 'getGoalTimeline').mockResolvedValue([]);
  expect(
    await getChatApprovalSummary(
      'sparky_manage_goals',
      { action: 'set_goals', protein: 150, start_date: '2026-12-18' },
      'u'
    )
  ).toEqual({
    text: 'Protein 192.5 g → 150 g, from Dec 18',
    kind: 'change',
  });
});

it('gives a custom-nutrient goal change its date and schedule warning', async () => {
  vi.spyOn(goalRepository, 'getGoalTimeline').mockResolvedValue([
    { goal_date: '2099-02-01' },
  ] as never);
  expect(
    await getChatApprovalSummary(
      'sparky_manage_goals',
      {
        action: 'set_goals',
        custom_nutrients: { Choline: 400 },
        start_date: '2099-01-01',
      },
      'u'
    )
  ).toEqual({
    text: 'Choline → 400, from Jan 1, replacing later scheduled goals',
    kind: 'change',
  });
});

it('does not warn about a scheduled goal beyond the six months', async () => {
  vi.spyOn(goalRepository, 'getGoalTimeline').mockResolvedValue([
    { goal_date: '2099-08-01' },
  ] as never);
  expect(
    await getChatApprovalSummary(
      'sparky_manage_goals',
      {
        action: 'set_goals',
        custom_nutrients: { Choline: 400 },
        start_date: '2099-01-01',
      },
      'u'
    )
  ).toEqual({ text: 'Choline → 400, from Jan 1', kind: 'change' });
});
