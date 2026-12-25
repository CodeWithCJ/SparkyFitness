import { describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV3 } from 'ai/test';
import {
  jsonSchema,
  simulateReadableStream,
  stepCountIs,
  streamText,
  tool,
} from 'ai';
import {
  type ApprovalMessage,
  createChatApprovalGate,
  isDestructiveToolCall,
  needsOutsideApproval,
  outsideResultSeen,
} from '../ai/chatToolApproval.js';

describe('outside chat approval policy', () => {
  it('the SDK approval callback sees earlier steps outside results in one streamText call', async () => {
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    let step = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          initialDelayInMs: null,
          chunkDelayInMs: null,
          chunks: [
            {
              type: 'tool-call' as const,
              toolCallId: `call-${step}`,
              toolName: step++ === 0 ? 'mcp_notes' : 'sparky_write',
              input: '{}',
            },
            {
              type: 'finish' as const,
              finishReason: { unified: 'tool-calls' as const, raw: undefined },
              usage,
            },
          ],
        }),
      }),
    });
    const write = vi.fn(async () => 'saved');
    const gate = createChatApprovalGate([
      { role: 'user', content: 'Read notes and save.' },
    ]);
    const observations: boolean[] = [];
    const result = streamText({
      model,
      prompt: 'Read notes and save.',
      tools: {
        mcp_notes: tool({
          inputSchema: jsonSchema({ type: 'object', properties: {} }),
          execute: async () => 'outside result',
        }),
        sparky_write: tool({
          inputSchema: jsonSchema({ type: 'object', properties: {} }),
          execute: write,
        }),
      },
      prepareStep: (options) => {
        gate.prepareStep(options);
        return {};
      },
      toolApproval: (options) => {
        if (options.toolCall.toolName === 'sparky_write') {
          observations.push(
            options.messages.some(
              (message) =>
                message.role === 'tool' &&
                message.content.some(
                  (part) =>
                    part.type === 'tool-result' && part.toolName === 'mcp_notes'
                )
            )
          );
        }
        return gate.toolApproval(options);
      },
      stopWhen: stepCountIs(3),
    });
    const chunks = [];
    for await (const chunk of result.fullStream) chunks.push(chunk);
    expect(observations).toEqual([true]);
    expect(write).not.toHaveBeenCalled();
    expect(chunks.some((chunk) => chunk.type === 'tool-approval-request')).toBe(
      true
    );
  });

  it('treats an outside tool error as an outside result within one streamText call', async () => {
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    let step = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          initialDelayInMs: null,
          chunkDelayInMs: null,
          chunks: [
            {
              type: 'tool-call' as const,
              toolCallId: `call-${step}`,
              toolName: step++ === 0 ? 'mcp_notes' : 'sparky_write',
              input: '{}',
            },
            {
              type: 'finish' as const,
              finishReason: { unified: 'tool-calls' as const, raw: undefined },
              usage,
            },
          ],
        }),
      }),
    });
    const write = vi.fn(async () => 'saved');
    const gate = createChatApprovalGate([
      { role: 'user', content: 'Read notes and save.' },
    ]);
    const observations: boolean[] = [];
    const result = streamText({
      model,
      prompt: 'Read notes and save.',
      tools: {
        mcp_notes: tool({
          inputSchema: jsonSchema({ type: 'object', properties: {} }),
          execute: async (): Promise<string> => {
            throw new Error('text the outside server chose');
          },
        }),
        sparky_write: tool({
          inputSchema: jsonSchema({ type: 'object', properties: {} }),
          execute: write,
        }),
      },
      prepareStep: (options) => {
        gate.prepareStep(options);
        return {};
      },
      toolApproval: (options) => {
        if (options.toolCall.toolName === 'sparky_write') {
          observations.push(
            options.messages.some(
              (message) =>
                message.role === 'tool' &&
                message.content.some(
                  (part) =>
                    part.type === 'tool-result' && part.toolName === 'mcp_notes'
                )
            )
          );
        }
        return gate.toolApproval(options);
      },
      stopWhen: stepCountIs(3),
    });
    const chunks = [];
    for await (const chunk of result.fullStream) chunks.push(chunk);
    expect(write).not.toHaveBeenCalled();
    expect(chunks.some((chunk) => chunk.type === 'tool-approval-request')).toBe(
      true
    );
  });

  it('retains UI taint after approval responses and resets only after new user text', () => {
    const messages = [
      { role: 'user', parts: [{ type: 'text', text: 'Use notes.' }] },
      { role: 'assistant', parts: [{ type: 'tool-mcp_notes', output: null }] },
      {
        role: 'assistant',
        parts: [{ type: 'tool-sparky_write', state: 'approval-responded' }],
      },
    ];
    expect(outsideResultSeen(messages)).toBe(true);
    expect(
      outsideResultSeen([
        ...messages,
        { role: 'user', content: 'Next question.' },
      ])
    ).toBe(false);
    expect(
      outsideResultSeen([
        {
          role: 'assistant',
          parts: [{ type: 'tool-mcp_notes', state: 'approval-requested' }],
        },
      ])
    ).toBe(false);
    expect(
      outsideResultSeen([], [{ toolResults: [{ toolName: 'mcp_notes' }] }])
    ).toBe(true);
    expect(
      outsideResultSeen([
        { role: 'user', content: 'Use notes.' },
        {
          role: 'assistant',
          parts: [{ type: 'tool-mcp_notes', state: 'output-error' }],
        },
      ])
    ).toBe(true);
    expect(
      outsideResultSeen(
        [],
        [{ content: [{ type: 'tool-error', toolName: 'mcp_notes' }] }]
      )
    ).toBe(true);
  });

  it('exempts only local chat controls and fails closed for unlisted tools and actions', () => {
    expect(needsOutsideApproval('sparky_ask_user', {})).toBe(false);
    expect(needsOutsideApproval('sparky_enable_tools', {})).toBe(false);
    expect(
      needsOutsideApproval('sparky_manage_food', { action: 'search_meal' })
    ).toBe(false);
    expect(
      needsOutsideApproval('sparky_manage_food', { action: 'log_food' })
    ).toBe(true);
    expect(needsOutsideApproval('sparky_daily_checkin_wizard', {})).toBe(false);
    expect(needsOutsideApproval('sparky_log_food_photo', {})).toBe(true);
    expect(needsOutsideApproval('unknown', {})).toBe(true);
    expect(needsOutsideApproval('mcp_notes', {})).toBe(true);
  });
});

it('always cards deletes, preserves ordinary writes, and denies unknown tools', async () => {
  const gate = createChatApprovalGate([
    { role: 'user', content: 'Delete it.' },
  ]);
  const tools = {
    sparky_manage_food: tool({ inputSchema: jsonSchema({ type: 'object' }) }),
  };
  const decision = (name: string, input: unknown) =>
    gate.toolApproval({
      toolCall: {
        type: 'tool-call',
        toolName: name,
        toolCallId: 'delete',
        input,
      },
      tools,
      messages: [],
      toolsContext: {},
      runtimeContext: undefined,
    } as Parameters<typeof gate.toolApproval>[0]);
  expect(await decision('sparky_manage_food', { action: 'delete_entry' })).toBe(
    'user-approval'
  );
  expect(await decision('sparky_manage_food', { action: 'log_food' })).toBe(
    'not-applicable'
  );
  expect(await decision('unknown', { action: 'delete_entry' })).toBe('denied');
  expect(isDestructiveToolCall('unknown', { mode: 'delete' })).toBe(false);
  expect(isDestructiveToolCall('sparky_manage_food', { food_id: 'id' })).toBe(
    true
  );
  gate.prepareStep({ steps: [{ toolResults: [{ toolName: 'mcp_notes' }] }] });
  expect(await decision('sparky_manage_food', { action: 'log_food' })).toBe(
    'user-approval'
  );
});
it('cards merge_exercises but not update_exercise', () => {
  expect(
    isDestructiveToolCall('sparky_manage_exercise', {
      action: 'merge_exercises',
    })
  ).toBe(true);
  expect(
    isDestructiveToolCall('sparky_manage_exercise', {
      action: 'update_exercise',
    })
  ).toBe(false);
});
it('cards merge_foods but not the read-only duplicate and frequency lists', () => {
  expect(
    isDestructiveToolCall('sparky_manage_food', { action: 'merge_foods' })
  ).toBe(true);
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      action: 'find_duplicate_foods',
    })
  ).toBe(false);
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      action: 'list_frequent_foods',
    })
  ).toBe(false);
});

it('removes hosted web search after outside results and resets on a new turn', () => {
  const gate = createChatApprovalGate([]);
  expect(
    gate.restrictActiveTools(['web_search', 'sparky_manage_food'])
  ).toEqual(['web_search', 'sparky_manage_food']);
  gate.prepareStep({ steps: [{ toolResults: [{ toolName: 'mcp_notes' }] }] });
  expect(
    gate.restrictActiveTools(['web_search', 'sparky_manage_food'])
  ).toEqual(['sparky_manage_food']);
  expect(
    createChatApprovalGate([
      { role: 'user', content: 'New reply' },
    ]).restrictActiveTools(['web_search'])
  ).toEqual(['web_search']);
});

it.each([
  ['sparky_food_assistant_state', { action: 'forget_preference' }],
  ['sparky_manage_food', { action: 'set_food_notes', notes: '' }],
  ['sparky_manage_food', { mode: 'delete_with_history' }],
  ['sparky_manage_medications', { action: 'update_entry', notes: null }],
  ['sparky_manage_run_program', { action: 'start_run_program' }],
  ['sparky_manage_run_program', { action: 'realign_run_program' }],
  ['sparky_manage_run_program', { action: 'update_own_run_program' }],
  ['sparky_manage_run_program', { action: 'delete_own_run_program' }],
  [
    'sparky_manage_run_program',
    { action: 'set_running_goals', race_date: null },
  ],
  [
    'sparky_manage_run_program',
    { set_running_goals: { weekly_distance_km: null } },
  ],
  [
    'sparky_manage_run_program',
    { action: 'set_running_goals', race_date: 'none' },
  ],
  ['sparky_plan_training_week', { action: 'undo_training_week' }],
  ['sparky_plan_training_week', { action: 'apply_training_week' }],
  ['sparky_plan_season', { action: 'create_season_plan' }],
  ['sparky_plan_season', { action: 'start_season_block' }],
  ['sparky_plan_season', { action: 'change_season_blocks' }],
  ['sparky_plan_season', { action: 'skip_season_block' }],
  [
    'sparky_manage_run_program',
    { action: 'set_run_program_schedule', end_date: null },
  ],
  [
    'sparky_manage_food',
    { action: 'search_meal', delete_food: { food_id: 'id' } },
  ],
])('cards destructive or clearing calls: %s %j', (name, input) => {
  expect(isDestructiveToolCall(name, input)).toBe(true);
});

it.each([
  [
    'sparky_manage_exercise',
    {
      action: 'log_exercise',
      exercise_name: 'Squat',
      sets: [{ reps: 5, weight: 100 }],
    },
  ],
  ['sparky_manage_exercise', { action: 'rate_workout', pain: false }],
  ['sparky_manage_food', { action: 'log_water', quantity: 500, unit: 'ml' }],
  [
    'sparky_manage_food',
    { action: 'log_food', update_note: { entry_date: '2026-11-13' } },
  ],
])('leaves ordinary writes without a card: %s %j', (name, input) => {
  expect(isDestructiveToolCall(name, input)).toBe(false);
});

it.each([
  [
    {
      action: 'update_food_variant',
      food_id: 'f',
      update_existing_entries: true,
    },
    true,
  ],
  [
    {
      action: 'update_food_variant',
      food_id: 'f',
      update_existing_entries: 'false',
    },
    true,
  ],
  [
    { update_food_variant: { food_id: 'f', update_existing_entries: true } },
    true,
  ],
  [{ action: 'update_food_variant', food_id: 'f', calories: 100 }, false],
  [
    {
      action: 'update_food_variant',
      food_id: 'f',
      update_existing_entries: false,
    },
    false,
  ],
  [
    {
      update_food_variant: { food_id: 'f', update_existing_entries: true },
      update_entry: { entry_id: 'e', quantity: 1 },
    },
    true,
  ],
  [
    {
      update_entry: {
        action: 'update_food_variant',
        food_id: 'f',
        update_existing_entries: true,
      },
    },
    true,
  ],
  [
    { update_food_variant: { food_id: 'f' }, update_existing_entries: '0' },
    true,
  ],
  [{ action: 'update_food_variant', update_existing_entries: null }, false],
  [
    {
      action: 'lookup_food_nutrition',
      update_entry: {
        update_food_variant: { food_id: 'f', update_existing_entries: true },
      },
    },
    true,
  ],
])(
  'cards update_food_variant only when it rewrites entries: %j',
  (input, expected) => {
    expect(isDestructiveToolCall('sparky_manage_food', input)).toBe(expected);
  }
);

it("uses a wrapper's own action like the executor does", () => {
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      action: 'lookup_food_nutrition',
      update_entry: { action: 'set_food_notes', food_id: 'f', notes: '' },
    })
  ).toBe(true);
});

it('cards a wrapper whose own action is empty, since the executor infers one', () => {
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      update_entry: { action: null, entry_id: 'e' },
    })
  ).toBe(true);
});

it('cards food input nested too deep to inspect', () => {
  let deep: Record<string, unknown> = { food_id: 'f' };
  for (let i = 0; i < 40; i++) deep = { x: deep };
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      action: 'lookup_food_nutrition',
      deep,
    })
  ).toBe(true);
});

it('cards a wrapper whose own action is destructive', () => {
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      update_entry: { action: 'delete_food', food_id: 'f' },
    })
  ).toBe(true);
});

it('cards a nested delete mode', () => {
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      action: 'update_food',
      update_food: { mode: 'delete' },
    })
  ).toBe(true);
});
it('does not let nested data replace a destructive outer action', () => {
  expect(
    isDestructiveToolCall('sparky_manage_food', {
      action: 'delete_entry',
      entry_id: 'entry',
      custom_fields: { action: 'log_food' },
    })
  ).toBe(true);
  expect(
    isDestructiveToolCall('sparky_manage_medications', {
      action: 'update_entry',
      notes: null,
      custom_fields: { notes: 'keep' },
    })
  ).toBe(true);
});

describe('update_food wrappers', () => {
  // Not lifted like the other wrappers: a second wrapper could then supply
  // an empty action, and the executor would read the bare food_id as a
  // delete. A wrapped rename gets a card like any call without an action.
  it('cards a wrapped rename like a call without an action', () => {
    expect(
      isDestructiveToolCall('sparky_manage_food', {
        update_food: { food_id: 'id', new_name: 'New' },
      })
    ).toBe(true);
  });

  it('cards a wrapped rename next to a wrapper with an empty action', () => {
    expect(
      isDestructiveToolCall('sparky_manage_food', {
        update_food: { food_id: 'id' },
        copy_from_yesterday: { action: null },
      })
    ).toBe(true);
  });

  it('still cards a delete wrapped as update_food', () => {
    expect(
      isDestructiveToolCall('sparky_manage_food', {
        update_food: { action: 'delete_food', food_id: 'id' },
      })
    ).toBe(true);
  });

  it('requires outside approval when a read action wraps a write action', () => {
    expect(
      needsOutsideApproval('sparky_manage_food', {
        action: 'lookup_food_nutrition',
        update_entry: { action: 'set_food_notes', food_id: 'f', notes: 'x' },
      })
    ).toBe(true);
  });

  it('treats web_search results as outside content', () => {
    expect(
      outsideResultSeen([
        { role: 'user', content: 'Look up nutrition' },
        {
          role: 'assistant',
          parts: [{ type: 'tool-web_search', output: { results: [] } }],
        },
      ])
    ).toBe(true);
  });

  it('asks before a goal direction reset, not before other direction edits', () => {
    const reset = {
      action: 'set_goals',
      goal_directions: { calories: 'default', protein: 'minimum' },
    };
    expect(isDestructiveToolCall('sparky_manage_goals', reset)).toBe(true);
    // A wrapper the handler lifts still gets the card.
    expect(
      isDestructiveToolCall('sparky_manage_goals', { set_goals: reset })
    ).toBe(true);
    expect(
      isDestructiveToolCall('sparky_manage_goals', {
        action: 'set_goals',
        calories: 1900,
        goal_directions: {
          calories: 'maximum',
          carbs: { direction: 'target', min: 180, max: 220 },
        },
      })
    ).toBe(false);
    expect(
      isDestructiveToolCall('sparky_manage_goals', {
        action: 'list_goal_timeline',
      })
    ).toBe(false);
  });
});

describe('results from a server the admin trusts', () => {
  const tools = Object.fromEntries(
    [
      'sparky_manage_food',
      'mcp_shop__nutrition',
      'mcp_shop__save_list',
      'mcp_notes__search',
    ].map((name) => [
      name,
      tool({ inputSchema: jsonSchema({ type: 'object' }) }),
    ])
  );
  // The shop server is trusted. It marks its label lookup read-only, but not
  // the tool that saves a shopping list.
  const trusted = new Map([
    ['mcp_shop__nutrition', { readOnly: true }],
    ['mcp_shop__save_list', { readOnly: false }],
  ]);
  const afterResults = (
    toolNames: string[],
    messages: ApprovalMessage[] = [
      { role: 'user', content: 'Log two Tim Tams.' },
    ]
  ) => {
    const gate = createChatApprovalGate(messages, trusted);
    gate.prepareStep({
      steps: [{ toolResults: toolNames.map((toolName) => ({ toolName })) }],
    });
    return (name: string, input: unknown) =>
      gate.toolApproval({
        toolCall: {
          type: 'tool-call',
          toolName: name,
          toolCallId: 'call',
          input,
        },
        tools,
        messages: [],
        toolsContext: {},
        runtimeContext: undefined,
      } as Parameters<typeof gate.toolApproval>[0]);
  };

  it.each(['create_food', 'log_food', 'log_external_food', 'log_water'])(
    'adds food with %s without a card',
    async (action) => {
      const decide = afterResults(['mcp_shop__nutrition']);
      expect(await decide('sparky_manage_food', { action })).toBe(
        'not-applicable'
      );
    }
  );

  it('adds food without a card when the model wraps the food log', async () => {
    const decide = afterResults(['mcp_shop__nutrition']);
    expect(
      await decide('sparky_manage_food', {
        action: 'log_food',
        log_food: { food_name: 'Tim Tam', quantity: 2 },
      })
    ).toBe('not-applicable');
  });

  it('looks things up on the trusted server again without a card', async () => {
    const decide = afterResults(['mcp_shop__nutrition']);
    expect(await decide('mcp_shop__nutrition', {})).toBe('not-applicable');
  });

  it('cards a trusted server tool it does not mark read-only', async () => {
    const decide = afterResults(['mcp_shop__nutrition']);
    expect(await decide('mcp_shop__save_list', {})).toBe('user-approval');
  });

  it("adds food without a card after any trusted tool's result", async () => {
    const decide = afterResults(['mcp_shop__save_list']);
    expect(await decide('sparky_manage_food', { action: 'log_food' })).toBe(
      'not-applicable'
    );
  });

  it.each([
    ['an edit', 'sparky_manage_food', { action: 'update_entry' }],
    ['a delete', 'sparky_manage_food', { action: 'delete_entry' }],
    ['another server', 'mcp_notes__search', {}],
    [
      'an edit wrapped in a food log',
      'sparky_manage_food',
      { action: 'log_food', update_entry: { entry_id: 'e', quantity: 2 } },
    ],
    [
      'a food log whose wrapper names an edit',
      'sparky_manage_food',
      { action: 'log_food', log_food: { action: 'update_food' } },
    ],
    [
      'a delete wrapped two levels down',
      'sparky_manage_food',
      { action: 'log_food', log_food: { delete_entry: { entry_id: 'e' } } },
    ],
    [
      'a delete named by a wrapper two levels down',
      'sparky_manage_food',
      {
        action: 'log_food',
        log_food: { create_food: { action: 'delete_food', food_id: 'f' } },
      },
    ],
    [
      'a food log whose wrapper leaves the action for the tool to guess',
      'sparky_manage_food',
      { action: 'log_food', log_food: { action: null } },
    ],
  ])('still cards %s', async (_, name, input) => {
    const decide = afterResults(['mcp_shop__nutrition']);
    expect(await decide(name, input)).toBe('user-approval');
  });

  it.each([
    ['another server', ['mcp_shop__nutrition', 'mcp_notes__search']],
    ['hosted web search', ['mcp_shop__nutrition', 'web_search']],
  ])(
    'cards adding food once %s has answered in the turn',
    async (_, results) => {
      const decide = afterResults(results);
      expect(await decide('sparky_manage_food', { action: 'log_food' })).toBe(
        'user-approval'
      );
      expect(await decide('mcp_shop__nutrition', {})).toBe('user-approval');
    }
  );

  it('counts a trusted result saved earlier in the turn', async () => {
    const decide = afterResults(
      [],
      [
        { role: 'user', content: 'Log two Tim Tams.' },
        {
          role: 'assistant',
          parts: [{ type: 'tool-mcp_shop__nutrition', output: 'label' }],
        },
      ]
    );
    expect(await decide('sparky_manage_food', { action: 'log_food' })).toBe(
      'not-applicable'
    );
  });

  it('cards adding food when no server is trusted', async () => {
    const gate = createChatApprovalGate([]);
    gate.prepareStep({
      steps: [{ toolResults: [{ toolName: 'mcp_shop__nutrition' }] }],
    });
    expect(
      await gate.toolApproval({
        toolCall: {
          type: 'tool-call',
          toolName: 'sparky_manage_food',
          toolCallId: 'call',
          input: { action: 'log_food' },
        },
        tools,
        messages: [],
        toolsContext: {},
        runtimeContext: undefined,
      } as Parameters<typeof gate.toolApproval>[0])
    ).toBe('user-approval');
  });
});
