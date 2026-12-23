import type { ToolApprovalConfiguration, ToolSet } from 'ai';
import { ERRORS } from './tools/errors.js';
import { callRunsOnly, isToolCallAllowedReadOnly } from './mcp/toolAccess.js';
import {
  familyMemberIdOf,
  isNamedIn,
  type FamilyMember,
} from './tools/familyMembers.js';

export interface ApprovalMessage {
  id?: string;
  role: string;
  content?: unknown;
  parts?: ApprovalPart[];
}

export interface ApprovalPart {
  type: string;
  text?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  toolCallId?: string;
  approval?: { id: string; approved?: boolean; reason?: string };
}

type ResultStep = {
  toolResults?: ReadonlyArray<{ toolName: string }>;
  content?: ReadonlyArray<{ type: string; toolName?: string }>;
  toolCalls?: ReadonlyArray<{ toolName: string; input?: unknown }>;
};

export const CHAT_APPROVAL_EXEMPT_TOOLS = new Set([
  'sparky_ask_user', // Renders a question locally; sends nothing outside and changes no data.
  'sparky_enable_tools', // Widens this request's local tool selection only.
  'sparky_daily_checkin_wizard', // Returns a fixed question; persists nothing and makes no requests.
]);

export const DESTRUCTIVE_ACTIONS: Readonly<Record<string, readonly string[]>> =
  {
    sparky_manage_allergens: ['remove_allergen'],
    sparky_manage_custom_nutrients: ['delete_custom_nutrient'],
    sparky_manage_exercise: [
      'delete_exercise_entry',
      'delete_workout_preset',
      'merge_exercises',
    ],
    sparky_manage_favorites: ['remove_favorite'],
    sparky_manage_food: ['delete_entry', 'delete_food', 'merge_foods'],
    sparky_food_assistant_state: ['forget_preference', 'cancel_task'],
    sparky_manage_meal_plans: ['delete_meal_plan'],
    sparky_manage_medications: [
      'delete_entry',
      'delete_medication',
      'delete_schedule',
    ],
    sparky_manage_progress_photos: ['delete_photo'],
    sparky_manage_run_program: ['start_run_program', 'realign_run_program'],
    sparky_manage_symptoms: ['delete_definition'],
    sparky_manage_water_containers: ['delete_water_container'],
    sparky_manage_workout_plans: ['delete_workout_plan'],
  };

export function isDestructiveToolCall(name: string, input: unknown): boolean {
  if (resetsGoalDirection(name, input)) return true;
  if (!Object.hasOwn(DESTRUCTIVE_ACTIONS, name)) return false;
  if (!input || typeof input !== 'object') return false;
  const args: Record<string, unknown> = { ...input };
  if (rewritesEntries(name, args)) return true;
  // Only action wrappers are lifted by the handlers. Ordinary nested data must
  // not replace the outer action and bypass a destructive-call approval.
  for (const [key, value] of Object.entries(input)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (DESTRUCTIVE_ACTIONS[name].includes(key)) return true;
      const nested: Record<string, unknown> = { ...value };
      if (nested.mode === 'delete' || nested.mode === 'delete_with_history')
        return true;
      // normalizeActionArgs lets a wrapper's own action win over its key.
      if (
        typeof nested.action === 'string' &&
        DESTRUCTIVE_ACTIONS[name].includes(nested.action)
      )
        return true;
      if (
        [
          'set_food_notes',
          'update_entry',
          'update_medication',
          'set_run_program_schedule',
          'update_food_variant',
        ].includes(key)
      ) {
        Object.assign(args, nested);
        args.action = Object.hasOwn(nested, 'action') ? nested.action : key;
      }
    }
  }
  if (args.mode === 'delete' || args.mode === 'delete_with_history')
    return true;
  // With no action the handler infers one, and an id alone can mean delete.
  if (!args.action) return true;
  if (typeof args.action !== 'string') return false;
  return (
    DESTRUCTIVE_ACTIONS[name].includes(args.action) ||
    (name === 'sparky_manage_food' &&
      args.action === 'set_food_notes' &&
      typeof args.notes === 'string' &&
      args.notes.trim() === '') ||
    (name === 'sparky_manage_medications' &&
      ['update_entry', 'update_medication'].includes(args.action) &&
      (args.notes === null || args.notes === '')) ||
    (name === 'sparky_manage_run_program' &&
      args.action === 'set_run_program_schedule' &&
      args.end_date === null) ||
    isEntryRewrite(name, args)
  );
}

// "default" in set_goals' goal_directions deletes the user's chosen direction,
// a saved target range included. Other direction edits are ordinary writes.
// Wrappers are searched like rewritesEntries does, so a lifted one still counts.
function resetsGoalDirection(name: string, input: unknown): boolean {
  if (name !== 'sparky_manage_goals') return false;
  let found = false;
  let tooDeep = false;
  const seen = new Set<object>();
  const walk = (value: unknown, depth = 0): void => {
    if (found || !value || typeof value !== 'object' || seen.has(value)) return;
    if (depth > 32) {
      tooDeep = true;
      return;
    }
    seen.add(value);
    if (Array.isArray(value)) return value.forEach((v) => walk(v, depth + 1));
    const obj = value as Record<string, unknown>;
    const directions = obj.goal_directions;
    if (
      directions &&
      typeof directions === 'object' &&
      Object.values(directions).includes('default')
    ) {
      found = true;
      return;
    }
    Object.values(obj).forEach((v) => walk(v, depth + 1));
  };
  walk(input);
  return found || tooDeep;
}

// The executor lifts wrappers, wrappers inside wrappers and a wrapper's own
// action, in its own order. Rather than replay that, card any call that names
// update_food_variant anywhere and sets update_existing_entries anywhere.
function rewritesEntries(name: string, args: Record<string, unknown>): boolean {
  if (name !== 'sparky_manage_food') return false;
  let names = false;
  let flag = false;
  let tooDeep = false;
  const seen = new Set<object>();
  const walk = (value: unknown, depth = 0): void => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    if (depth > 32) {
      tooDeep = true;
      return;
    }
    seen.add(value);
    if (Array.isArray(value)) return value.forEach((v) => walk(v, depth + 1));
    const obj = value as Record<string, unknown>;
    if (Object.hasOwn(obj, 'update_food_variant')) names = true;
    if (obj.action === 'update_food_variant') names = true;
    if (obj.update_existing_entries) flag = true;
    Object.values(obj).forEach((v) => walk(v, depth + 1));
  };
  walk(args);
  return tooDeep || (names && flag);
}

// Rewrites every diary entry of the variant and can delete photo files, with
// no undo. The schema hands over a boolean; truthy, so an unparsed value
// still gets a card.
export function isEntryRewrite(
  name: string,
  args: Record<string, unknown>
): boolean {
  return (
    name === 'sparky_manage_food' &&
    args.action === 'update_food_variant' &&
    Boolean(args.update_existing_entries)
  );
}

export function needsOutsideApproval(name: string, input: unknown): boolean {
  return (
    name.startsWith('mcp_') ||
    (!CHAT_APPROVAL_EXEMPT_TOOLS.has(name) &&
      !isToolCallAllowedReadOnly(name, input))
  );
}

// Adding food or water shows up in the diary, where the person can fix it.
const TRUSTED_RESULT_FOOD_ACTIONS = [
  'create_food',
  'log_food',
  'log_external_food',
  'log_water',
];

/**
 * Tools from servers the admin trusts (`provider_options.trust_results`), by
 * chat name, and whether the server marks each one read-only.
 */
export type TrustedChatTools = ReadonlyMap<string, { readOnly: boolean }>;

/**
 * Whether a call may skip the outside card when every outside result this
 * turn came from a server the admin trusts: adding food or water, or a
 * trusted tool its server marks read-only. Edits still ask, and so do a
 * trusted server's other tools and anything in a family member's account.
 * Deletes always do.
 */
export function allowedAfterTrustedResults(
  name: string,
  input: unknown,
  trustedTools: TrustedChatTools
): boolean {
  return (
    trustedTools.get(name)?.readOnly === true ||
    (name === 'sparky_manage_food' &&
      familyMemberIdOf(input) === undefined &&
      callRunsOnly(input, TRUSTED_RESULT_FOOD_ACTIONS))
  );
}

const isOutsideToolName = (name?: string): name is string =>
  !!name && (name.startsWith('mcp_') || name === 'web_search');

export function outsideResultSeen(
  messages: readonly ApprovalMessage[],
  steps: readonly ResultStep[] = []
): boolean {
  return outsideResultTools(messages, steps).size > 0;
}

// The outside tools whose results (or errors) chat has seen since the person
// last wrote.
function outsideResultTools(
  messages: readonly ApprovalMessage[],
  steps: readonly ResultStep[]
): Set<string> {
  let lastUser = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message.role === 'user' &&
      ((typeof message.content === 'string' && !!message.content.trim()) ||
        (
          message.parts ??
          (Array.isArray(message.content) ? message.content : [])
        ).some(
          (part: ApprovalPart) => part.type === 'text' && !!part.text?.trim()
        ))
    ) {
      lastUser = index;
      break;
    }
  }
  const seen = new Set<string>();
  for (const message of messages.slice(lastUser + 1)) {
    if (message.role !== 'assistant') continue;
    const parts: readonly ApprovalPart[] =
      message.parts ?? (Array.isArray(message.content) ? message.content : []);
    for (const part of parts) {
      if (
        (part.type.startsWith('tool-mcp_') ||
          part.type === 'tool-web_search') &&
        // An error's text came from the outside server too.
        ((Object.hasOwn(part, 'output') && part.output !== undefined) ||
          part.state === 'output-error')
      )
        seen.add(part.type.slice('tool-'.length));
    }
  }
  for (const step of steps) {
    for (const result of step.toolResults ?? []) {
      if (isOutsideToolName(result.toolName)) seen.add(result.toolName);
    }
    // A tool error is not in toolResults, and its text is the server's.
    for (const part of step.content ?? []) {
      if (part.type === 'tool-error' && isOutsideToolName(part.toolName))
        seen.add(part.toolName);
    }
  }
  return seen;
}

function latestUserText(messages: readonly ApprovalMessage[]): string {
  const message = messages.filter((m) => m.role === 'user').at(-1);
  if (!message) return '';
  if (typeof message.content === 'string' && !message.parts)
    return message.content;
  const parts =
    message.parts ?? (Array.isArray(message.content) ? message.content : []);
  return parts
    .map((part: ApprovalPart) => (part.type === 'text' ? part.text : ''))
    .join(' ');
}

// A change in the account of someone the user's latest message doesn't name.
function isUnnamedFamilyWrite(
  name: string,
  input: unknown,
  messages: readonly ApprovalMessage[],
  members: readonly FamilyMember[]
): boolean {
  const id = familyMemberIdOf(input);
  return (
    id !== undefined &&
    name.startsWith('sparky_') &&
    needsOutsideApproval(name, input) &&
    !isNamedIn(latestUserText(messages), id, members)
  );
}

// Whether the loaded messages include work in a family member's account. Its
// data may then be in the model's context, on later turns too.
function familyAccountUsed(
  messages: readonly ApprovalMessage[],
  steps: readonly ResultStep[]
): boolean {
  return (
    messages.some((message) =>
      (
        message.parts ?? (Array.isArray(message.content) ? message.content : [])
      ).some(
        (part: ApprovalPart) =>
          part.type.startsWith('tool-sparky_') &&
          familyMemberIdOf(part.input) !== undefined
      )
    ) ||
    steps.some((step) =>
      step.toolCalls?.some(
        (call) =>
          call.toolName.startsWith('sparky_') &&
          familyMemberIdOf(call.input) !== undefined
      )
    )
  );
}

/**
 * Outside servers are the user's own choice, so a family member's data must not
 * reach one: after a call in their account, those tools are off.
 *
 * `trustedTools` are the tools from servers the admin trusts. When they gave
 * every outside result this turn, adding food or water, or calling a trusted
 * read-only tool, needs no card.
 */
export function createChatApprovalGate(
  messages: readonly ApprovalMessage[],
  trustedTools: TrustedChatTools = new Map(),
  familyMembers: readonly FamilyMember[] = []
) {
  let steps: readonly ResultStep[] = [];
  const toolApproval: ToolApprovalConfiguration<ToolSet, unknown> = ({
    toolCall,
    tools,
  }) => {
    const { toolName, input } = toolCall;
    if (!tools || !Object.hasOwn(tools, toolName)) return 'denied';
    if (toolName.startsWith('mcp_') && familyAccountUsed(messages, steps)) {
      return 'denied';
    }
    if (
      isDestructiveToolCall(toolName, input) ||
      isUnnamedFamilyWrite(toolName, input, messages, familyMembers)
    )
      return 'user-approval';
    const seen = outsideResultTools(messages, steps);
    if (seen.size === 0 || !needsOutsideApproval(toolName, input)) {
      return 'not-applicable';
    }
    return [...seen].every((name) => trustedTools.has(name)) &&
      allowedAfterTrustedResults(toolName, input, trustedTools)
      ? 'not-applicable'
      : 'user-approval';
  };
  return {
    toolApproval,
    prepareStep: (options: { steps: readonly ResultStep[] }) => {
      steps = options.steps;
    },
    restrictActiveTools: (names: readonly string[]) => {
      const outsideSeen = outsideResultSeen(messages, steps);
      const familyUsed = familyAccountUsed(messages, steps);
      return names.filter(
        (name) =>
          !(outsideSeen && name === 'web_search') &&
          !(familyUsed && name.startsWith('mcp_'))
      );
    },
  };
}

export function refuseUnrenderableApprovals(
  tools: ToolSet,
  messages: readonly ApprovalMessage[]
): void {
  if (!outsideResultSeen(messages)) return;
  for (const [name, current] of Object.entries(tools)) {
    if (!current.execute) continue;
    const execute = current.execute;
    tools[name] = {
      ...current,
      execute: (input, options) =>
        needsOutsideApproval(name, input)
          ? ERRORS.FORBIDDEN(
              'This call requires approval in streaming chat with approval support.'
            )
          : execute(input, options),
    };
  }
}
