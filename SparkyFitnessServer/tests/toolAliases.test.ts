import { describe, expect, it, vi } from 'vitest';
import { InvalidToolInputError, NoSuchToolError } from 'ai';
import { buildChatbotTools } from '../ai/tools/index.js';
import {
  MCP_TOOL_READ_ACCESS,
  isToolCallAllowedReadOnly,
} from '../ai/mcp/toolAccess.js';
import {
  REMOVED_ACTIONS,
  REMOVED_TOOLS,
  repairRemovedToolCall,
  resolveRemovedToolCall,
} from '../ai/tools/toolAliases.js';

vi.mock('../services/foodEntryService', () => ({ default: {} }));
vi.mock('../config/logging', () => ({ log: vi.fn() }));

const ID = '11111111-1111-4111-8111-111111111111';
const tools = buildChatbotTools('user-1', 'UTC', 'full', false);

// [old tool, old arguments, new tool, new arguments]
const CASES: [
  string,
  Record<string, unknown>,
  string,
  Record<string, unknown>,
][] = [
  [
    'sparky_list_foods',
    { limit: 5, offset: 10 },
    'sparky_search_foods',
    { limit: 5, offset: 10, sort: 'name' },
  ],
  [
    'sparky_list_foods',
    { search: 'egg' },
    'sparky_search_foods',
    { query: 'egg', sort: 'relevance' },
  ],
  [
    'sparky_get_recent_food_entries',
    {},
    'sparky_get_food_diary',
    { latest: true, limit: 50 },
  ],
  [
    'sparky_list_exercises',
    { search: 'row', limit: 5 },
    'sparky_search_exercises',
    { query: 'row', limit: 5 },
  ],
  [
    'sparky_get_recent_exercise_entries',
    { limit: 200 },
    'sparky_get_exercise_diary',
    { latest: true, include_daily_energy: true, limit: 200 },
  ],
  [
    'sparky_get_dashboard',
    { action: 'daily_summary', date: 'yesterday' },
    'sparky_get_day_status',
    { date: 'yesterday' },
  ],
  [
    'sparky_manage_food',
    {
      action: 'search_food',
      food_name: 'Skyr',
      search_type: 'exact',
      sort: 'most_used',
      used_only: true,
      limit: 5,
      offset: 5,
    },
    'sparky_search_foods',
    {
      query: 'Skyr',
      search_type: 'exact',
      sort: 'most_used',
      used_only: true,
      limit: 5,
      offset: 5,
    },
  ],
  [
    'sparky_manage_food',
    { action: 'list_diary', entry_date: 'today' },
    'sparky_get_food_diary',
    { date: 'today', limit: 50 },
  ],
  [
    'sparky_manage_food',
    { action: 'list_diary', limit: 10, offset: 50 },
    'sparky_get_food_diary',
    { limit: 10, offset: 50 },
  ],
  [
    'sparky_manage_food',
    {
      action: 'get_nutritional_summary',
      start_date: '2026-06-01',
      end_date: '2026-06-07',
    },
    'sparky_get_nutrition_summary',
    { start_date: '2026-06-01', end_date: '2026-06-07' },
  ],
  [
    'sparky_manage_exercise',
    {
      action: 'search_exercises',
      searchTerm: 'row',
      muscleGroup: 'back',
      equipment: ['cable'],
    },
    'sparky_search_exercises',
    { query: 'row', muscle_group: 'back', equipment: ['cable'] },
  ],
  [
    'sparky_manage_exercise',
    { action: 'list_exercise_diary', entry_date: '2026-06-01' },
    'sparky_get_exercise_diary',
    { date: '2026-06-01', include_daily_energy: true, limit: 50 },
  ],
  [
    'sparky_manage_exercise',
    { action: 'get_exercise_details', exercise_id: ID },
    'sparky_get_exercise_details',
    { exercise_id: ID },
  ],
  [
    'sparky_manage_exercise',
    {
      action: 'get_exercise_progress',
      exercise_name: 'Squat',
      start_date: '2026-06-01',
      limit: 5,
    },
    'sparky_get_exercise_progress',
    { exercise_name: 'Squat', start_date: '2026-06-01', limit: 5 },
  ],
  [
    'sparky_manage_goals',
    { action: 'get_goals', target_date: '2026-06-01' },
    'sparky_get_goal_snapshot',
    { target_date: '2026-06-01' },
  ],
  // Used to be read as get_goals.
  [
    'sparky_manage_goals',
    { target_date: '2026-06-01' },
    'sparky_get_goal_snapshot',
    { target_date: '2026-06-01' },
  ],
];

interface Schema {
  safeParse(value: unknown): { success: boolean };
}

describe('old tool names (#4138)', () => {
  it.each(CASES)('%s %j becomes %s', (name, args, newName, newArgs) => {
    expect(resolveRemovedToolCall(name, args)).toEqual({
      name: newName,
      args: newArgs,
    });
    // The rewritten call passes the schema it is checked against.
    const schema = tools[newName].inputSchema as unknown as Schema;
    expect(schema.safeParse(newArgs).success).toBe(true);
  });

  it('has a case for every old name', () => {
    const covered = new Set(
      CASES.map(([name, args]) => `${name}.${args.action ?? ''}`)
    );
    for (const name of Object.keys(REMOVED_TOOLS)) {
      expect(CASES.map(([tool]) => tool)).toContain(name);
    }
    for (const [name, actions] of Object.entries(REMOVED_ACTIONS)) {
      for (const action of Object.keys(actions)) {
        expect(covered).toContain(`${name}.${action}`);
      }
    }
  });

  it('only points at published tools that never write', () => {
    for (const alias of [
      ...Object.values(REMOVED_TOOLS),
      ...Object.values(REMOVED_ACTIONS).flatMap((a) => Object.values(a)),
    ]) {
      expect(tools).toHaveProperty(alias.tool);
      expect(MCP_TOOL_READ_ACCESS[alias.tool], alias.tool).toBe('read');
    }
    for (const name of Object.keys(REMOVED_TOOLS)) {
      expect(tools).not.toHaveProperty(name);
    }
  });

  it('leaves current names and actions alone', () => {
    for (const [name, args] of [
      ['sparky_get_food_diary', { date: 'today' }],
      ['sparky_manage_food', { action: 'log_food', food_name: 'Egg' }],
      ['sparky_manage_food', {}],
      ['sparky_manage_goals', { action: 'set_goals', calories: 2000 }],
      ['sparky_manage_goals', { target_date: '2026-06-01', calories: 2000 }],
      ['constructor', {}],
      ['sparky_manage_food', { action: 'constructor' }],
    ] as [string, Record<string, unknown>][]) {
      expect(resolveRemovedToolCall(name, args)).toBeNull();
    }
  });

  it('never lets an old read name carry a write', () => {
    for (const args of [
      { action: 'list_diary', delete_entry: { entry_id: ID } },
      { action: 'list_diary', list_diary: { action: 'delete_entry' } },
      { action: 'search_food', update_entry: { action: 'delete_food' } },
    ]) {
      expect(resolveRemovedToolCall('sparky_manage_food', args)).toBeNull();
      expect(isToolCallAllowedReadOnly('sparky_manage_food', args)).toBe(false);
    }
  });

  it('understands the new field names on an old call', () => {
    expect(
      [
        ['sparky_manage_food', { action: 'list_diary', date: '2026-01-01' }],
        ['sparky_manage_food', { action: 'search_food', query: 'egg' }],
        ['sparky_manage_goals', { action: 'get_goals', date: '2026-01-01' }],
        [
          'sparky_manage_goals',
          { action: 'get_goals', entry_date: '2026-01-01' },
        ],
        [
          'sparky_manage_food',
          { action: 'get_nutritional_summary', date: '2026-01-01' },
        ],
        ['sparky_list_foods', { query: 'egg' }],
        [
          'sparky_manage_food',
          { action: 'list_diary', start_date: '2026-01-01', limit: 5 },
        ],
      ].map(
        ([name, args]) =>
          resolveRemovedToolCall(name as string, args as object)?.args
      )
    ).toEqual([
      { date: '2026-01-01', limit: 50 },
      { query: 'egg' },
      { target_date: '2026-01-01' },
      { target_date: '2026-01-01' },
      { date: '2026-01-01' },
      { query: 'egg', sort: 'relevance' },
      { start_date: '2026-01-01', limit: 5 },
    ]);
  });

  it.each([
    ['sparky_manage_food', 'list_diary'],
    ['sparky_manage_exercise', 'list_exercise_diary'],
  ])('%s %s keeps entry_date over a different date', (name, action) => {
    expect(
      resolveRemovedToolCall(name, {
        action,
        entry_date: '2026-01-01',
        date: '2026-01-02',
      })?.args.date
    ).toBe('2026-01-01');
  });

  it('reads fields nested under the old action name', () => {
    expect(
      resolveRemovedToolCall('sparky_manage_food', {
        action: 'list_diary',
        list_diary: { entry_date: '2026-01-01' },
      })
    ).toEqual({
      name: 'sparky_get_food_diary',
      args: { date: '2026-01-01', limit: 50 },
    });
  });

  it('refuses a guessed action when a field does not belong to it', () => {
    expect(
      resolveRemovedToolCall(
        'sparky_manage_food',
        { action: 'search_food', food_name: 'Egg', quantity: 2 },
        { onlyKnownArgs: true }
      )
    ).toBeNull();
  });

  it('moves a guessed read that also carries paging', () => {
    expect(
      resolveRemovedToolCall(
        'sparky_manage_exercise',
        {
          action: 'list_exercise_diary',
          entry_date: '2026-01-01',
          limit: 10,
          notes: '',
        },
        { onlyKnownArgs: true }
      )?.name
    ).toBe('sparky_get_exercise_diary');
  });
});

describe('repairRemovedToolCall', () => {
  const repair = (toolName: string, input: string) => {
    const toolCall = {
      type: 'tool-call' as const,
      toolCallId: 'call-1',
      toolName,
      input,
    };
    return repairRemovedToolCall({
      toolCall,
      tools,
      system: undefined,
      instructions: undefined,
      messages: [],
      inputSchema: async () => ({}),
      error: Object.hasOwn(REMOVED_TOOLS, toolName)
        ? new NoSuchToolError({ toolName })
        : new InvalidToolInputError({ toolName, toolInput: input, cause: '' }),
    });
  };

  it('rewrites an old tool and an old action', async () => {
    expect(await repair('sparky_get_dashboard', '')).toMatchObject({
      toolCallId: 'call-1',
      toolName: 'sparky_get_day_status',
      input: '{}',
    });
    expect(
      await repair('sparky_manage_food', '{"action":"list_diary"}')
    ).toMatchObject({
      toolName: 'sparky_get_food_diary',
      input: '{"limit":50}',
    });
  });

  it('keeps whose account the call is for', async () => {
    const input = (call: Awaited<ReturnType<typeof repair>>) =>
      JSON.parse(call!.input);
    expect(
      input(await repair('sparky_get_dashboard', '{"family_member_id":"a"}'))
    ).toEqual({ family_member_id: 'a' });
    expect(
      input(
        await repair(
          'sparky_manage_food',
          '{"action":"list_diary","list_diary":{"entry_date":"2026-01-02","family_member_id":"a"}}'
        )
      )
    ).toEqual({ date: '2026-01-02', limit: 50, family_member_id: 'a' });
    expect(
      await repair(
        'sparky_manage_food',
        '{"action":"list_diary","family_member_id":"me","list_diary":{"family_member_id":"a"}}'
      )
    ).toBeNull();
  });

  it('leaves any other broken call to the SDK', async () => {
    expect(await repair('sparky_nope', '{}')).toBeNull();
    expect(await repair('sparky_manage_food', '{"action":')).toBeNull();
  });
});
