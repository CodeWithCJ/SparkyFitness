import { describe, expect, it, vi } from 'vitest';
import { buildChatbotTools } from '../ai/tools/index.js';
import { buildDevTools } from '../ai/tools/devTools.js';
import {
  MCP_TOOL_READ_ACCESS,
  isReadOnlyTool,
  isToolAvailableReadOnly,
  isToolCallAllowedReadOnly,
} from '../ai/mcp/toolAccess.js';

// Same load-time workaround as tests/mcpRoutes.test.ts.
vi.mock('../services/foodEntryService', () => ({
  default: { getFoodEntriesByDateRange: vi.fn() },
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));

interface ActionSchema {
  options?: unknown;
  unwrap?: () => ActionSchema;
  _def?: { entries?: Record<string, string>; innerType?: ActionSchema };
}

// The action field is a zod enum, sometimes wrapped (optional/default).
function enumValues(schema: ActionSchema | undefined): string[] | null {
  if (!schema) return null;
  if (Array.isArray(schema.options)) return schema.options as string[];
  if (schema._def?.entries) return Object.values(schema._def.entries);
  return enumValues(schema._def?.innerType ?? schema.unwrap?.());
}

function actionValues(tool: unknown): string[] | null {
  const schema = (
    tool as { inputSchema?: { shape?: Record<string, ActionSchema> } }
  ).inputSchema;
  return enumValues(schema?.shape?.action);
}

const ALL_TOOLS: Record<string, unknown> = {
  ...buildChatbotTools('user', 'UTC', 'full', false),
  ...buildDevTools('user'),
};

describe('MCP_TOOL_READ_ACCESS (#2678)', () => {
  it('only names tools that exist', () => {
    for (const name of Object.keys(MCP_TOOL_READ_ACCESS)) {
      expect(ALL_TOOLS, name).toHaveProperty(name);
    }
  });

  it('only names actions that exist, and only on tools with an action', () => {
    for (const [name, access] of Object.entries(MCP_TOOL_READ_ACCESS)) {
      if (access === 'read') continue;
      const actions = actionValues(ALL_TOOLS[name]);
      expect(actions, `${name} has an action enum`).not.toBeNull();
      for (const action of access) {
        expect(actions, `${name}.${action}`).toContain(action);
      }
      // A list that names every action would be a fully read-only tool.
      expect(access.length, name).toBeLessThan(actions!.length);
    }
  });

  it('treats unknown tools and unknown actions as writes', () => {
    expect(isToolAvailableReadOnly('sparky_not_a_tool')).toBe(false);
    expect(isToolCallAllowedReadOnly('sparky_not_a_tool', {})).toBe(false);
    expect(
      isToolCallAllowedReadOnly('sparky_manage_food', { action: 'log_food' })
    ).toBe(false);
    expect(isToolCallAllowedReadOnly('sparky_manage_food', {})).toBe(false);
    expect(
      isToolCallAllowedReadOnly('sparky_manage_food', { action: 'search_meal' })
    ).toBe(true);
    expect(isToolCallAllowedReadOnly('sparky_get_food_diary', {})).toBe(true);
    for (const action of ['list_frequent_foods', 'find_duplicate_foods']) {
      expect(
        isToolCallAllowedReadOnly('sparky_manage_food', { action }),
        action
      ).toBe(true);
    }
  });

  it('keeps a write wrapped at any depth away from read-only keys', () => {
    for (const args of [
      {
        action: 'search_meal',
        search_meal: { delete_entry: { entry_id: 'e' } },
      },
      {
        action: 'search_meal',
        search_meal: { list_meal_types: { action: 'merge_foods' } },
      },
      { action: 'search_meal', search_meal: { action: null } },
    ]) {
      expect(isToolCallAllowedReadOnly('sparky_manage_food', args)).toBe(false);
    }
    expect(
      isToolCallAllowedReadOnly('sparky_manage_food', {
        action: 'search_meal',
        search_meal: { entry_date: 'today' },
      })
    ).toBe(true);
  });

  it('keeps known writers away from read-only keys', () => {
    expect(isToolAvailableReadOnly('sparky_log_food_photo')).toBe(false);
    for (const [tool, action] of [
      ['sparky_manage_food', 'delete_entry'],
      ['sparky_manage_food', 'merge_foods'],
      ['sparky_manage_food', 'create_meal'],
      ['sparky_manage_exercise', 'delete_exercise_entry'],
      ['sparky_manage_medications', 'delete_medication'],
      ['sparky_manage_workout_plans', 'delete_workout_plan'],
      ['sparky_get_sleep_science', 'recalculate_baseline'],
    ] as const) {
      expect(isToolCallAllowedReadOnly(tool, { action }), action).toBe(false);
    }
    expect(
      isToolCallAllowedReadOnly('sparky_plan_training_week', {
        action: 'suggest_training_week',
      })
    ).toBe(true);
    expect(
      isToolCallAllowedReadOnly('sparky_plan_training_week', {
        action: 'apply_training_week',
      })
    ).toBe(false);
    for (const [action, allowed] of [
      ['get_season_plan', true],
      ['preview_season_plan', true],
      ['create_season_plan', false],
      ['start_season_block', false],
      ['change_season_blocks', false],
      ['skip_season_block', false],
    ] as const) {
      expect(
        isToolCallAllowedReadOnly('sparky_plan_season', { action }),
        action
      ).toBe(allowed);
    }
    // Reading the run program is allowed; rebuilding it is not.
    expect(
      isToolCallAllowedReadOnly('sparky_manage_run_program', {
        action: 'get_run_program',
      })
    ).toBe(true);
    for (const action of [
      'get_running_goals',
      'list_own_run_programs',
      'get_own_run_program',
    ]) {
      expect(
        isToolCallAllowedReadOnly('sparky_manage_run_program', { action }),
        action
      ).toBe(true);
    }
    for (const [action, allowed] of [
      ['get_training_calendar', true],
      ['undo_training_week', false],
    ] as const) {
      expect(
        isToolCallAllowedReadOnly('sparky_plan_training_week', { action }),
        action
      ).toBe(allowed);
    }
    // Searching the Free Exercise DB catalog only reads; importing writes.
    expect(
      isToolCallAllowedReadOnly('sparky_manage_exercise', {
        action: 'search_free_exercise_db',
      })
    ).toBe(true);
    expect(
      isToolCallAllowedReadOnly('sparky_manage_exercise', {
        action: 'import_free_exercise_db',
      })
    ).toBe(false);
    for (const action of [
      'realign_run_program',
      'set_running_goals',
      'create_own_run_program',
      'update_own_run_program',
      'delete_own_run_program',
      'adjust_run_program_running',
    ]) {
      expect(
        isToolCallAllowedReadOnly('sparky_manage_run_program', { action }),
        action
      ).toBe(false);
    }
    expect(isReadOnlyTool('sparky_manage_food')).toBe(false);
    expect(isReadOnlyTool('sparky_get_food_diary')).toBe(true);
  });
});
