import { ERRORS } from './errors.js';
import type { ToolCallRepairFunction, ToolExecutionOptions, ToolSet } from 'ai';
import { callRunsOnly } from '../mcp/toolAccess.js';
import { FAMILY_MEMBER_FIELD, namedAccounts } from './familyMembers.js';

/**
 * Old names of tools and `sparky_manage_*` actions that duplicated another
 * tool (issue #4138). They are no longer published, but a client with a cached
 * tool list, or a model repeating a name from a saved chat, still gets the
 * tool that took over. Every target only reads data.
 *
 * This is for one release: delete this file and its callers after that. The
 * sparky_manage_* tools also read a call without an action through it (they
 * guess an old action), so decide there first what such a call should do.
 */
interface ToolAlias {
  tool: string;
  /** Old argument name -> the target's name for it. Others are dropped. */
  args: Readonly<Record<string, string>>;
  /** Arguments the old name implied. */
  implied?: (args: Record<string, unknown>) => Record<string, unknown>;
}

export interface ResolvedToolCall {
  name: string;
  args: Record<string, unknown>;
}

const isBlank = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '');

const PAGE = { limit: 'limit', offset: 'offset' };
const RANGE = {
  date: 'date',
  start_date: 'start_date',
  end_date: 'end_date',
};
const EXERCISE = {
  exercise_id: 'exercise_id',
  exercise_name: 'exercise_name',
};

export const REMOVED_TOOLS: Readonly<Record<string, ToolAlias>> = {
  sparky_list_foods: {
    tool: 'sparky_search_foods',
    args: { search: 'query', ...PAGE },
    // The list never put the foods the user logs first.
    implied: ({ search, query }) => ({
      sort: isBlank(search) && isBlank(query) ? 'name' : 'relevance',
    }),
  },
  sparky_get_recent_food_entries: {
    tool: 'sparky_get_food_diary',
    args: PAGE,
    implied: () => ({ latest: true, limit: 50 }),
  },
  sparky_list_exercises: {
    tool: 'sparky_search_exercises',
    args: { search: 'query', ...PAGE },
  },
  sparky_get_recent_exercise_entries: {
    tool: 'sparky_get_exercise_diary',
    args: PAGE,
    implied: () => ({ latest: true, include_daily_energy: true, limit: 50 }),
  },
  sparky_get_dashboard: {
    tool: 'sparky_get_day_status',
    args: { date: 'date' },
  },
};

export const REMOVED_ACTIONS: Readonly<
  Record<string, Readonly<Record<string, ToolAlias>>>
> = {
  sparky_manage_food: {
    search_food: {
      tool: 'sparky_search_foods',
      args: {
        food_name: 'query',
        search_type: 'search_type',
        sort: 'sort',
        used_only: 'used_only',
        ...PAGE,
      },
    },
    list_diary: {
      tool: 'sparky_get_food_diary',
      // Last, so entry_date wins over a different date.
      args: { ...RANGE, ...PAGE, entry_date: 'date' },
      implied: () => ({ limit: 50 }),
    },
    get_nutritional_summary: {
      tool: 'sparky_get_nutrition_summary',
      args: RANGE,
    },
  },
  sparky_manage_exercise: {
    search_exercises: {
      tool: 'sparky_search_exercises',
      args: {
        searchTerm: 'query',
        muscleGroup: 'muscle_group',
        equipment: 'equipment',
        ...PAGE,
      },
    },
    list_exercise_diary: {
      tool: 'sparky_get_exercise_diary',
      // Last, so entry_date wins over a different date.
      args: { ...RANGE, ...PAGE, entry_date: 'date' },
      implied: () => ({ include_daily_energy: true, limit: 50 }),
    },
    get_exercise_details: {
      tool: 'sparky_get_exercise_details',
      args: EXERCISE,
    },
    get_exercise_progress: {
      tool: 'sparky_get_exercise_progress',
      args: { ...EXERCISE, ...RANGE, ...PAGE },
    },
  },
  sparky_manage_goals: {
    get_goals: {
      tool: 'sparky_get_goal_snapshot',
      args: {
        date: 'target_date',
        entry_date: 'target_date',
        target_date: 'target_date',
      },
    },
  },
};

function applyAlias(
  alias: ToolAlias,
  given: Record<string, unknown>
): ResolvedToolCall {
  const args: Record<string, unknown> = { ...alias.implied?.(given) };
  // The kept tool's own names count as well: dropping them would answer
  // another question (today instead of the date asked for).
  for (const to of Object.values(alias.args)) {
    if (!isBlank(given[to])) args[to] = given[to];
  }
  for (const [from, to] of Object.entries(alias.args)) {
    if (!isBlank(given[from])) args[to] = given[from];
  }
  return { name: alias.tool, args };
}

// Fields nested under the action's name, as normalizeActionArgs reads them.
function liftNested(
  given: Record<string, unknown>,
  actions: readonly string[]
): Record<string, unknown> {
  const flat = { ...given };
  for (const action of actions) {
    const nested = flat[action];
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) {
      continue;
    }
    delete flat[action];
    Object.assign(flat, { action }, nested);
  }
  return flat;
}

/**
 * The call to run instead of one that uses an old name, or null when `name`
 * and its action are current. A call that also carries another action (as a
 * nested object) is left alone, so an old read name never covers for a write.
 * With `onlyKnownArgs`, so is a call with a field the old action did not take
 * (paging aside, and `date` on a search):
 * for a guessed action, that field means the guess is wrong.
 */
export function resolveRemovedToolCall(
  name: string,
  rawArgs: unknown,
  {
    inferAction = true,
    onlyKnownArgs = false,
  }: { inferAction?: boolean; onlyKnownArgs?: boolean } = {}
): ResolvedToolCall | null {
  const given =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  if (Object.hasOwn(REMOVED_TOOLS, name)) {
    return applyAlias(REMOVED_TOOLS[name], given);
  }
  if (!Object.hasOwn(REMOVED_ACTIONS, name)) return null;
  const actions = REMOVED_ACTIONS[name];
  // target_date alone used to mean get_goals.
  if (
    inferAction &&
    name === 'sparky_manage_goals' &&
    isBlank(given.action) &&
    !isBlank(given.target_date) &&
    Object.keys(given).every((key) => key === 'action' || key === 'target_date')
  ) {
    return applyAlias(actions.get_goals, given);
  }
  if (!callRunsOnly(given, Object.keys(actions))) return null;
  const flat = liftNested(given, Object.keys(actions));
  const alias = actions[String(flat.action)];
  // A day changes nothing for an action that never took one.
  const takesDay = Object.keys(alias.args).some((key) => key.endsWith('_date'));
  if (
    onlyKnownArgs &&
    Object.keys(flat).some(
      (key) =>
        key !== 'action' &&
        key !== 'limit' &&
        key !== 'offset' &&
        (key !== 'date' || takesDay) &&
        !isBlank(flat[key]) &&
        !Object.hasOwn(alias.args, key) &&
        !Object.values(alias.args).includes(key)
    )
  ) {
    return null;
  }
  return applyAlias(alias, flat);
}

/**
 * The error for a call that would need a removed action but could not be moved
 * (its other fields do not fit), or null. The action was usually guessed, so
 * the message does not name it.
 */
export function removedActionError(
  name: string,
  action: unknown,
  validActions: readonly string[]
): string | null {
  const actions = Object.hasOwn(REMOVED_ACTIONS, name)
    ? REMOVED_ACTIONS[name]
    : {};
  if (typeof action !== 'string' || !Object.hasOwn(actions, action)) {
    return null;
  }
  return ERRORS.VALIDATION(
    `The fields do not say what to do. Set action to one of: ${validActions.join(', ')}. To read instead, use ${actions[action].tool}, or another sparky_get_* or sparky_search_* tool that fits.`
  );
}

/** Runs a resolved call on a tool of the same builder. */
export async function runTool(
  tools: Record<string, unknown>,
  call: ResolvedToolCall,
  options: ToolExecutionOptions<Record<string, unknown>>
): Promise<string> {
  const target = tools[call.name] as {
    execute: (args: unknown, options: unknown) => Promise<string>;
  };
  return target.execute(call.args, options);
}

/** Chat: rewrites a call the SDK refused because it uses an old name. */
export const repairRemovedToolCall: ToolCallRepairFunction<ToolSet> = async ({
  toolCall,
}) => {
  let args: unknown;
  try {
    args = JSON.parse(toolCall.input || '{}');
  } catch {
    return null;
  }
  // Kept because the rewrite drops fields it doesn't know, and without this one
  // the call would read the user's own account.
  const accounts = [...namedAccounts(args)];
  if (accounts.length > 1) return null;
  const resolved = resolveRemovedToolCall(toolCall.toolName, args);
  return resolved
    ? {
        ...toolCall,
        toolName: resolved.name,
        input: JSON.stringify({
          ...resolved.args,
          ...(accounts.length === 1 && { [FAMILY_MEMBER_FIELD]: accounts[0] }),
        }),
      }
    : null;
};
