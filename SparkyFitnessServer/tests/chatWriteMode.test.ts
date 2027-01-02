import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatWriteMode } from '@workspace/shared';
import { jsonSchema, tool, type ToolSet } from 'ai';
import {
  createChatApprovalGate,
  refuseUnrenderableApprovals,
  refuseRepeatedAdds,
  refuseWritesWhenReadOnly,
  type ChatWriteRules,
} from '../ai/chatToolApproval.js';
import {
  resolveChatWriteMode,
  resolveTurnCoachId,
} from '../ai/chatWriteMode.js';
import aiCoachRepository from '../models/aiCoachRepository.js';
import chatRepository from '../models/chatRepository.js';
import { getChatWriteMode } from '../models/chatWriteModeRepository.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/chatWriteModeRepository.js', () => ({
  getChatWriteMode: vi.fn(),
}));
vi.mock('../models/aiCoachRepository.js', () => ({
  default: { getCoachById: vi.fn() },
}));
vi.mock('../models/chatRepository.js', () => ({
  default: { getChatHistoryEntryById: vi.fn() },
}));

beforeEach(() => vi.resetAllMocks());

const coach = (mode: ChatWriteMode | null) => ({ write_mode: mode }) as never;

describe('resolveChatWriteMode', () => {
  it.each([
    ['ask_for_edit_delete', null, 'ask_for_edit_delete'],
    ['ask_for_edit_delete', 'always_ask', 'always_ask'],
    ['ask_for_edit_delete', 'read_only', 'read_only'],
    ['always_ask', null, 'always_ask'],
    ['read_only', null, 'read_only'],
    ['read_only', 'always_allow', 'always_allow'],
    ['always_ask', 'ask_for_edit_delete', 'ask_for_edit_delete'],
  ] as const)(
    'with %s, a coach set to %s applies its own choice',
    async (main, own, expected) => {
      vi.mocked(getChatWriteMode).mockResolvedValue(main);
      vi.mocked(aiCoachRepository.getCoachById).mockResolvedValue(coach(own));
      expect(await resolveChatWriteMode('u', 'coach')).toBe(expected);
    }
  );

  it('is read only when the setting cannot be read', async () => {
    vi.mocked(getChatWriteMode).mockRejectedValue(new Error('down'));
    expect(await resolveChatWriteMode('u', null)).toBe('read_only');
  });
});

function toolSet(...names: string[]) {
  const execute = vi.fn(async () => 'ran');
  const tools: ToolSet = Object.fromEntries(
    names.map((name) => [
      name,
      tool({ inputSchema: jsonSchema({ type: 'object' }), execute }),
    ])
  );
  const run = (name: string, input: unknown) =>
    tools[name]!.execute!(input as never, {} as never);
  return { tools, execute, run };
}

function decide(rules: ChatWriteRules, name: string, input: unknown) {
  const gate = createChatApprovalGate(
    [{ role: 'user', content: 'Go.' }],
    new Map(),
    [],
    undefined,
    rules
  );
  return gate.toolApproval({
    toolCall: { type: 'tool-call', toolName: name, toolCallId: 'c', input },
    tools: toolSet(name).tools,
    messages: [],
    toolsContext: {},
    runtimeContext: undefined,
  } as unknown as Parameters<typeof gate.toolApproval>[0]);
}

const logFood = { action: 'log_food' };
const readFood = { action: 'search_meal' };

describe('resolveTurnCoachId', () => {
  const saved = (metadata: object) =>
    vi
      .mocked(chatRepository.getChatHistoryEntryById)
      .mockResolvedValue({ metadata } as never);

  it('keeps the named coach for a new message', async () => {
    expect(await resolveTurnCoachId('u', 'named', undefined)).toBe('named');
  });

  it('answers a card as the coach saved with the reply', async () => {
    saved({ coach_id: 'saved' });
    expect(await resolveTurnCoachId('u', 'named', 'm')).toBe('saved');
    expect(await resolveTurnCoachId('u', null, 'm')).toBe('saved');
  });

  it('answers a card of a reply without a coach as no coach', async () => {
    saved({});
    expect(await resolveTurnCoachId('u', 'named', 'm')).toBeNull();
  });
});

describe('ask before every change', () => {
  const rules: ChatWriteRules = {
    mode: 'always_ask',
    readOnlyOutsideTools: new Set(['mcp_lookup']),
  };

  it('cards adds and leaves reads alone', async () => {
    expect(await decide(rules, 'sparky_manage_food', logFood)).toBe(
      'user-approval'
    );
    expect(await decide(rules, 'sparky_manage_food', readFood)).toBe(
      'not-applicable'
    );
    expect(await decide(rules, 'mcp_lookup', {})).toBe('not-applicable');
    expect(await decide(rules, 'mcp_send', {})).toBe('user-approval');
  });

  it('refuses adds where no card can be shown', async () => {
    const { tools, execute, run } = toolSet('sparky_manage_food');
    refuseUnrenderableApprovals(tools, [], undefined, rules);
    expect(await run('sparky_manage_food', logFood)).toContain('FORBIDDEN');
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('always allow', () => {
  const rules: ChatWriteRules = { mode: 'always_allow' };

  it('cards neither deletes nor edits', async () => {
    for (const action of ['delete_entry', 'update_entry']) {
      expect(await decide(rules, 'sparky_manage_food', { action })).toBe(
        'not-applicable'
      );
    }
  });

  it('still refuses them where no card can be shown', async () => {
    const { tools, execute, run } = toolSet('sparky_manage_food');
    refuseUnrenderableApprovals(tools, [], undefined, rules);
    expect(
      await run('sparky_manage_food', { action: 'delete_entry' })
    ).toContain('FORBIDDEN');
    expect(execute).not.toHaveBeenCalled();
  });

  it('still cards a change in an unnamed family account', async () => {
    expect(
      await decide(rules, 'sparky_manage_food', {
        ...logFood,
        family_member_id: '00000000-0000-4000-8000-000000000001',
      })
    ).toBe('user-approval');
  });
});

describe('chat without cards', () => {
  it('sees an outside result fetched during the same request', async () => {
    const { tools, run } = toolSet('sparky_manage_food');
    const steps: { toolResults: { toolName: string }[] }[] = [];
    refuseUnrenderableApprovals(
      tools,
      [{ role: 'user', content: 'Go.' }],
      undefined,
      { mode: 'ask_for_edit_delete' },
      () => steps
    );
    expect(await run('sparky_manage_food', logFood)).toBe('ran');
    steps.push({ toolResults: [{ toolName: 'web_search' }] });
    expect(await run('sparky_manage_food', logFood)).toContain('FORBIDDEN');
  });
});

describe('read only', () => {
  const rules: ChatWriteRules = { mode: 'read_only' };

  it('refuses every change when it runs, without a card', async () => {
    const { tools, execute, run } = toolSet('sparky_manage_food', 'mcp_send');
    refuseWritesWhenReadOnly(tools, rules);
    for (const input of [
      logFood,
      { action: 'delete_entry' },
      { action: 'search_meal', search_meal: { delete_entry: {} } },
    ]) {
      expect(await run('sparky_manage_food', input)).toContain('read only');
      expect(await decide(rules, 'sparky_manage_food', input)).toBe(
        'not-applicable'
      );
    }
    expect(await run('mcp_send', {})).toContain('read only');
    expect(execute).not.toHaveBeenCalled();
    expect(await run('sparky_manage_food', readFood)).toBe('ran');
  });

  it('does not send tools that only write', () => {
    const gate = createChatApprovalGate([], new Map(), [], undefined, rules);
    expect(
      gate.restrictActiveTools([
        'sparky_manage_food',
        'sparky_log_food_photo',
        'sparky_get_food_diary',
        'sparky_ask_user',
        'mcp_send',
      ])
    ).toEqual([
      'sparky_manage_food',
      'sparky_get_food_diary',
      'sparky_ask_user',
    ]);
  });
});

describe('refuseRepeatedAdds', () => {
  const setup = (output = 'Logged.', name = 'sparky_manage_food') => {
    const execute = vi.fn(async () => output);
    const tools = { [name]: { execute } } as unknown as ToolSet;
    refuseRepeatedAdds(tools);
    // Calls of one step share the messages; each later step has more of them.
    const run = (input: unknown, step: number) =>
      tools[name].execute!(input, {
        toolCallId: 'call',
        messages: Array.from({ length: step }, () => ({
          role: 'user',
          content: '',
        })),
      } as never);
    return { execute, run };
  };
  const log = { action: 'log_food', food_name: 'Banana', quantity: 1 };

  it('does not save the same thing again in a later step', async () => {
    const { execute, run } = setup();
    await run(log, 1);
    const again = { quantity: 1, food_name: 'Banana', action: 'log_food' };
    expect(await run(again, 3)).toContain('Already saved');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('runs equal calls sent together, other values and reads', async () => {
    const { execute, run } = setup();
    await run(log, 1);
    await run(log, 1);
    await run({ ...log, quantity: 2 }, 3);
    await run({ action: 'lookup_food_nutrition', food_name: 'Banana' }, 3);
    await run({ action: 'lookup_food_nutrition', food_name: 'Banana' }, 5);
    expect(execute).toHaveBeenCalledTimes(5);
  });

  it('retries after a failure and after a delete', async () => {
    const failed = setup('Error [VALIDATION]: no');
    await failed.run(log, 1);
    await failed.run(log, 3);
    expect(failed.execute).toHaveBeenCalledTimes(2);
    const { execute, run } = setup();
    await run(log, 1);
    await run({ action: 'delete_entry', entry_id: 'x' }, 3);
    await run(log, 5);
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('lets a value be set back to what it was', async () => {
    const { execute, run } = setup('Saved.', 'sparky_manage_habits');
    const habit = { action: 'log_habit', habit_id: 'h', entry_date: 'today' };
    await run({ ...habit, completed: true }, 1);
    // The same day, written another way.
    await run({ ...habit, entry_date: '2026-12-30', completed: false }, 3);
    expect(await run({ ...habit, completed: true }, 5)).toBe('Saved.');
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['sparky_manage_checkin', { action: 'log_custom_metric', value: 5 }],
    ['sparky_manage_symptoms', { action: 'update_severity', severity: 5 }],
  ])('still saves an equal %s value once', async (name, call) => {
    const { execute, run } = setup('Saved.', name);
    await run(call, 1);
    expect(await run(call, 3)).toContain('Already saved');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'another metric',
      { action: 'log_custom_metric', category_name: 'Grip', value: 5 },
      { action: 'log_custom_metric', category_name: 'Pushups', value: 9 },
    ],
    [
      'a mood',
      { action: 'log_mood', mood_value: 80 },
      { action: 'log_biometrics', weight: 80 },
    ],
  ])('still saves %s once after an unrelated value', async (_n, a, b) => {
    const { execute, run } = setup('Saved.', 'sparky_manage_checkin');
    await run(a, 1);
    await run(b, 3);
    expect(await run(a, 5)).toContain('Already saved');
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('lets a running sync be checked again', async () => {
    const { execute, run } = setup('Running.', 'sparky_sync_providers');
    await run({ check_only: true }, 1);
    expect(await run({ check_only: true }, 3)).toBe('Running.');
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('says how to log more water', async () => {
    const { run } = setup();
    const water = { action: 'log_water', amount_ml: 250 };
    await run(water, 1);
    expect(await run(water, 3)).toContain('log the rest as one');
  });

  it('remembers what was added when a delete is refused', async () => {
    const { execute, run } = setup();
    await run(log, 1);
    execute.mockResolvedValueOnce('Error [FORBIDDEN]: not here');
    await run({ action: 'delete_entry', entry_id: 'x' }, 3);
    expect(await run(log, 5)).toContain('Already saved');
  });

  it('sets the primary container again after a new one took its place', async () => {
    const { execute, run } = setup('Saved.', 'sparky_manage_water_containers');
    const primary = { action: 'set_primary_water_container', id: 'a' };
    const create = { action: 'create_water_container', is_primary: true };
    await run(primary, 1);
    await run(create, 3);
    expect(await run(create, 5)).toContain('Already saved');
    expect(await run(primary, 7)).toBe('Saved.');
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it.each([
    [
      'sparky_log_food_photo',
      '❌ No recent food photo analysis to log. Call sparky_analyze_food_image with the photo or sparky_estimate_meal_description with a description first, then log its result.',
    ],
    ['sparky_manage_checkin', 'No active fasting session.'],
    [
      'sparky_manage_checkin',
      'Account: "Sam \\"S\\" Lee"\n\nNo active fasting session.',
    ],
    [
      'sparky_plan_season',
      'Skipping a block cannot be undone. Confirm with the user first. If they agree, call this action again with confirmed=true. Nothing was changed.',
    ],
  ])('retries %s after it saved nothing', async (name, message) => {
    const { execute, run } = setup(message, name);
    const call = { action: 'log_fasting', save_mode: 'one_food' };
    await run(call, 1);
    expect(await run(call, 3)).toBe(message);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('does not call an empty copy saved', async () => {
    const empty = '✅ No entries found to copy from the source date.';
    const { run } = setup(empty);
    const copy = { action: 'copy_from_yesterday', meal_type: 'lunch' };
    await run(copy, 1);
    expect(await run(copy, 3)).toBe(empty);
  });
});
