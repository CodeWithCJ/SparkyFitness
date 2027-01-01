import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildChatToolSurface } from '../ai/tools/index.js';
import {
  allowedAfterTrustedResults,
  createChatApprovalGate,
  isDestructiveToolCall,
} from '../ai/chatToolApproval.js';
import { familyMembersPrompt, isNamedIn } from '../ai/tools/familyMembers.js';
import { canActForUser } from '../utils/actForUser.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

vi.mock('../utils/actForUser.js', () => ({ canActForUser: vi.fn() }));

const ME = '00000000-0000-4000-b200-000000000001';
const ALEX = '00000000-0000-4000-b200-000000000002';

const surface = (
  familyMembers?: { id: string; name: string }[],
  accountUserId = ME
) =>
  buildChatToolSurface(accountUserId, 'UTC', {
    actorUserId: ME,
    familyMembers,
  }).tools;
const published = (tools: ReturnType<typeof surface>) =>
  Object.entries(tools).map(([name, t]) => [
    name,
    t.description,
    z.toJSONSchema(t.inputSchema as z.ZodType, { io: 'input' }),
  ]);
const takesFamily = (tools: ReturnType<typeof surface>) =>
  published(tools)
    .filter(([, , schema]) =>
      JSON.stringify(schema).includes('family_member_id')
    )
    .map(([name]) => name);

describe('chat tools for a family member', () => {
  it('publishes the same tools as before to someone with no access to anyone', () => {
    expect(takesFamily(surface([]))).toEqual([]);
    expect(published(surface([]))).toEqual(published(surface()));
  });

  it('is off after a Profile Switcher switch', () => {
    expect(takesFamily(surface([{ id: ALEX, name: 'Alex' }], ALEX))).toEqual(
      []
    );
  });

  it('leaves out the tools that only work in your own account', () => {
    const tools = surface([{ id: ALEX, name: 'Alex' }]);
    const offered = takesFamily(tools);
    expect(
      Object.keys(tools).filter((name) => !offered.includes(name))
    ).toEqual([
      'sparky_manage_run_program',
      'sparky_plan_training_week',
      'sparky_plan_season',
      'sparky_food_assistant_state',
      'sparky_get_blood_alcohol',
      'sparky_get_achievements',
      'sparky_daily_checkin_wizard',
      'sparky_analyze_food_image',
      'sparky_estimate_meal_description',
      'sparky_log_food_photo',
      'sparky_scan_label',
      'sparky_manage_profile',
      'sparky_sync_providers',
      'sparky_compare_metrics',
      'sparky_ask_user',
      'sparky_enable_tools',
    ]);
  });

  it.each([
    ['sparky_analyze_food_image', [{ id: ALEX, name: 'Alex' }]],
    ['sparky_manage_food', []],
  ])(
    'rejects a named account %s cannot work in (members: %j)',
    (tool, members) => {
      const schema = surface(members)[tool].inputSchema as z.ZodType;
      expect(schema.safeParse({}).success).toBe(true);
      expect(schema.safeParse({ family_member_id: ALEX }).success).toBe(false);
    }
  );

  it('makes every call say whose account it is for', () => {
    const schema = surface([{ id: ALEX, name: 'Alex' }]).sparky_manage_food
      .inputSchema as z.ZodType;
    const log = { action: 'log_food', food_name: 'oats' };
    expect(schema.safeParse(log).success).toBe(false);
    expect(schema.safeParse({ ...log, family_member_id: 'me' }).success).toBe(
      true
    );
  });

  it('lifts only the account from a matching action wrapper', () => {
    const schema = surface([{ id: ALEX, name: 'Alex' }]).sparky_manage_food
      .inputSchema as z.ZodType;
    const log = { action: 'log_food', food_name: 'oats' };
    const account = { family_member_id: ALEX };
    expect(schema.parse({ ...log, log_food: account })).toEqual({
      ...log,
      ...account,
    });
    const copy = { action: 'copy_from_yesterday' };
    expect(schema.safeParse({ ...copy, log_food: account }).success).toBe(
      false
    );
    expect(
      schema.safeParse({
        ...copy,
        copy_from_yesterday: { ...account, mealType: 'breakfast' },
      }).success
    ).toBe(false);
  });

  it('still refuses unknown fields where a tool did before', () => {
    const schema = surface([{ id: ALEX, name: 'Alex' }]).sparky_get_day_status
      .inputSchema as z.ZodType;
    const call = { family_member_id: ALEX };
    expect(schema.safeParse(call).success).toBe(true);
    expect(schema.safeParse({ ...call, made_up: 1 }).success).toBe(false);
  });

  it("keeps a tool's own checks across fields", () => {
    const schema = surface([{ id: ALEX, name: 'Alex' }])
      .sparky_get_health_summary.inputSchema as z.ZodType;
    const range = (start_date: string, end_date: string) =>
      schema.safeParse({ family_member_id: 'me', start_date, end_date });
    expect(range('2026-01-01', '2026-01-02').success).toBe(true);
    expect(range('2026-01-02', '2026-01-01').success).toBe(false);
  });

  it('runs an own-account call as before once nobody shares with them', () => {
    const schema = surface([]).sparky_manage_food.inputSchema as z.ZodType;
    const log = { action: 'log_food', food_name: 'oats' };
    expect(schema.parse({ ...log, family_member_id: 'me' })).toEqual(
      schema.parse(log)
    );
  });

  it('rejects a call that names two accounts', () => {
    const schema = surface([{ id: ALEX, name: 'Alex' }]).sparky_manage_food
      .inputSchema as z.ZodType;
    expect(
      schema.safeParse({
        family_member_id: ALEX,
        log_food: { food_name: 'oats', family_member_id: 'me' },
      }).success
    ).toBe(false);
  });

  it('returns an error to the model when the access check fails', async () => {
    vi.mocked(canActForUser).mockRejectedValueOnce(new Error('no database'));
    const { execute } = surface([
      { id: ALEX, name: 'Alex' },
    ]).sparky_manage_food;
    expect(
      await execute!(
        { action: 'search_meal', family_member_id: ALEX },
        toolOpts
      )
    ).toMatch(/^Error \[DB_ERROR\]/);
  });

  it('keeps asking before a delete, and before a write after outside results', () => {
    expect(
      isDestructiveToolCall('sparky_manage_food', {
        action: 'delete_entry',
        family_member_id: ALEX,
      })
    ).toBe(true);
    const log = { action: 'log_food', food_name: 'oats' };
    expect(
      allowedAfterTrustedResults('sparky_manage_food', log, new Map())
    ).toBe(true);
    expect(
      allowedAfterTrustedResults(
        'sparky_manage_food',
        { ...log, family_member_id: ALEX },
        new Map()
      )
    ).toBe(false);
  });

  it.each([
    [
      'earlier in the conversation',
      [
        {
          role: 'assistant',
          parts: [
            {
              type: 'tool-sparky_get_food_diary',
              input: { family_member_id: ALEX },
            },
          ],
        },
      ],
      [],
    ],
    [
      'earlier in this turn',
      [],
      [
        {
          toolCalls: [
            {
              toolName: 'sparky_manage_food',
              input: { family_member_id: ALEX },
            },
          ],
        },
      ],
    ],
  ])(
    'turns outside tools off after a family account was used %s',
    async (_when, messages, steps) => {
      const names = ['mcp_notes__search', 'sparky_manage_food'];
      const call = {
        toolCall: { toolName: names[0], toolCallId: 'c', input: {} },
        tools: { [names[0]]: {} },
      } as never;
      const own = createChatApprovalGate([]);
      expect(own.restrictActiveTools(names)).toEqual(names);
      const gate = createChatApprovalGate(messages);
      gate.prepareStep({ steps });
      expect(gate.restrictActiveTools(names)).toEqual([names[1]]);
      expect(
        await (gate.toolApproval as (options: never) => unknown)(call)
      ).toBe('denied');
    }
  );

  it.each([
    ["Log oats for Alex's breakfast", 'not-applicable'],
    ['log oats for ÁLEX', 'not-applicable'],
    ['Log oats for my breakfast', 'user-approval'],
    ['Ask Alexandra about oats', 'user-approval'],
  ])(
    'asks before writing for someone the latest message does not name: %s',
    async (text, decision) => {
      const members = [{ id: ALEX, name: 'Alex Doe' }];
      const messages = [
        { role: 'user', content: 'Log eggs for Alex' },
        { role: 'assistant', content: 'Logged for Alex.' },
        { role: 'user', parts: [{ type: 'text', text }] },
      ];
      const ask = (
        gate: ReturnType<typeof createChatApprovalGate>,
        input: object
      ) =>
        (gate.toolApproval as (options: never) => unknown)({
          toolCall: { toolName: 'sparky_manage_food', toolCallId: 'c', input },
          tools: { sparky_manage_food: {} },
        } as never);
      const gate = createChatApprovalGate(messages, new Map(), members);
      const log = { action: 'log_food', food_name: 'oats' };
      expect(await ask(gate, { ...log, family_member_id: ALEX })).toBe(
        decision
      );
      expect(await ask(gate, { ...log, family_member_id: 'me' })).toBe(
        'not-applicable'
      );
      expect(
        await ask(gate, { action: 'search_meal', family_member_id: ALEX })
      ).toBe('not-applicable');
    }
  );

  it('leaves outside tools on when one has a family_member_id of its own', () => {
    const names = ['mcp_notes__search'];
    const input = { family_member_id: 'someone' };
    const gate = createChatApprovalGate([
      {
        role: 'assistant',
        parts: [{ type: `tool-${names[0]}`, state: 'output-available', input }],
      },
    ]);
    gate.prepareStep({
      steps: [{ toolCalls: [{ toolName: names[0], input }] }],
    });
    expect(gate.restrictActiveTools(names)).toEqual(names);
  });

  it.each([
    ['Log oats for Will', 'Will Smith', true],
    ["Log oats for Will's breakfast", 'Will Smith', true],
    ['Will Smith had oats', 'Will Smith', true],
    ['I will have oats for my breakfast', 'Will Smith', false],
    ['Will you log oats for me?', 'Will Smith', false],
    ['Log eggs. Will oats fit too?', 'Will Smith', false],
    ['log oats for will', 'Will Smith', false],
    ['Log oats for my breakfast', 'my', false],
    ['Can I have oats?', 'I', false],
    ['Log Rose Hip Tea for me', 'Rose Doe', false],
    ['Log a Wild Rose bar for me', 'Rose Doe', false],
    ["Add Dave's Killer Bread for me", 'Dave Doe', false],
    ["Annie's Mac & Cheese for me", 'Annie Mac', false],
    ['Log Rose Hip Tea for Rose', 'Rose Doe', true],
    ['Give Rose two eggs', 'Rose Doe', true],
    ["Here's Rose's lunch: two eggs", 'Rose Doe', true],
    ['Log eggs for Rose. Log toast for me', 'Rose Doe', true],
  ])('counts only a word written as a name: %s (%s)', (text, name, named) => {
    expect(isNamedIn(text, ALEX, [{ id: ALEX, name }])).toBe(named);
  });

  it.each([
    ['Log oats for Alex', false],
    ['Log this for me', false],
    ['Log a banana', false],
    ['Log oats for a@me.test', true],
  ])('needs the email to tell two people apart: %s', (text, named) => {
    const members = [
      { id: ALEX, name: 'Alex', email: 'a@me.test' },
      { id: ME, name: 'Alex', email: 'b@me.test' },
    ];
    expect(isNamedIn(text, ALEX, members)).toBe(named);
  });

  it('never takes a missing name as said', () => {
    const members = [{ id: ALEX, name: '', email: 'a@me.test' }];
    expect(isNamedIn('No, log it for me', ALEX, members)).toBe(false);
    expect(familyMembersPrompt(members)).toContain(
      '"No display name (a@me.test)"'
    );
  });

  it('quotes names as data', () => {
    expect(familyMembersPrompt([{ id: ALEX, name: 'Al "x"' }])).toContain(
      `[{"id":"${ALEX}","name":"Al \\"x\\""}]`
    );
  });
});
