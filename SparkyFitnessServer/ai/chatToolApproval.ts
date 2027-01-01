import { asksToClear } from './tools/schemas/common.js';
import type { ToolApprovalConfiguration, ToolSet } from 'ai';
import type { ChatWriteMode } from '@workspace/shared';
import { ERRORS } from './tools/errors.js';
import {
  callRunsOnly,
  isToolAvailableReadOnly,
  isToolCallAllowedReadOnly,
} from './mcp/toolAccess.js';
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

export type ResultStep = {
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
    sparky_manage_checkin: ['delete_fasting'],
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
    sparky_manage_run_program: [
      'start_run_program',
      'realign_run_program',
      'update_own_run_program',
      'delete_own_run_program',
    ],
    sparky_manage_symptoms: ['delete_definition'],
    sparky_manage_water_containers: ['delete_water_container'],
    sparky_plan_training_week: ['apply_training_week', 'undo_training_week'],
    sparky_plan_season: [
      'create_season_plan',
      'change_season_blocks',
      'start_season_block',
      'skip_season_block',
    ],
    sparky_manage_workout_plans: ['delete_workout_plan'],
  };

/** set_running_goals with a null: it clears the race or the weekly distance. */
export function clearsRunningGoals(
  name: string,
  args: Record<string, unknown>
): boolean {
  return (
    name === 'sparky_manage_run_program' &&
    args.action === 'set_running_goals' &&
    [
      args.weekly_distance_km,
      args.race_date,
      args.race_name,
      args.race_distance_km,
    ].some(asksToClear)
  );
}

export function isDestructiveToolCall(name: string, input: unknown): boolean {
  if (resetsGoalDirection(name, input)) return true;
  if (!Object.hasOwn(DESTRUCTIVE_ACTIONS, name)) return false;
  if (!input || typeof input !== 'object') return false;
  // A check-in call without an action is never read as a delete, so only one
  // that names it asks.
  if (name === 'sparky_manage_checkin')
    return namesAction(input, DESTRUCTIVE_ACTIONS[name]);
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
          'set_running_goals',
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
    clearsRunningGoals(name, args) ||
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

// Calls that replace saved data. Like deletes, they ask before they run. A
// write action that is in neither list only adds, and
// tests/chatToolApproval.test.ts fails until a new one is sorted.
export const OVERRIDE_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  sparky_manage_checkin: ['update_fasting'],
  sparky_manage_custom_nutrients: ['update_custom_nutrient'],
  sparky_manage_exercise: [
    'update_exercise',
    'update_exercise_entry',
    'update_workout_preset',
  ],
  sparky_manage_food: [
    'update_entry',
    'update_food',
    'update_food_variant',
    'set_food_notes',
    'set_food_barcode',
  ],
  sparky_manage_goals: ['set_goals'],
  sparky_manage_medications: ['update_entry', 'update_medication'],
  sparky_manage_profile: ['update_profile', 'update_preferences'],
  sparky_manage_run_program: [
    'set_run_program_enabled',
    'repeat_run_program_week',
    'move_run_program',
    'adjust_run_program_running',
    'set_run_program_schedule',
    'set_running_goals',
  ],
  sparky_manage_symptoms: ['update_definition'],
  sparky_manage_water_containers: ['update_water_container'],
  sparky_manage_workout_plans: ['update_workout_plan', 'apply_plan_changes'],
  sparky_get_sleep_science: ['recalculate_baseline'],
};

// Tools that guess an old write action when a call has none. The other override
// tools also delete, so a call without an action already asks there.
const INFERS_OVERRIDE = new Set([
  'sparky_manage_goals',
  'sparky_manage_profile',
]);
const READ_ONLY_ARGS = new Set(['action', 'date', 'target_date']);

/** Whether a call replaces saved data, whatever wrapper names the action. */
export function isOverrideToolCall(name: string, input: unknown): boolean {
  if (!Object.hasOwn(OVERRIDE_ACTIONS, name)) return false;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const actions = OVERRIDE_ACTIONS[name];
  const args = input as Record<string, unknown>;
  if (
    !args.action &&
    INFERS_OVERRIDE.has(name) &&
    Object.keys(args).some((key) => !READ_ONLY_ARGS.has(key))
  )
    return true;
  return namesAction(args, actions);
}

/** Whether a call names one of `actions` at any depth, wrappers included. */
function namesAction(input: unknown, actions: readonly string[]): boolean {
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
    if (
      (typeof obj.action === 'string' && actions.includes(obj.action)) ||
      Object.entries(obj).some(
        ([key, nested]) =>
          actions.includes(key) && !!nested && typeof nested === 'object'
      )
    ) {
      found = true;
      return;
    }
    Object.values(obj).forEach((v) => walk(v, depth + 1));
  };
  walk(input);
  return found || tooDeep;
}

// Actions whose tool asks for confirmed=true before it changes anything.
const CONFIRMED_ACTIONS = new Set([
  'update_workout_preset',
  'delete_workout_preset',
  'update_workout_plan',
  'delete_workout_plan',
  'apply_plan_changes',
  'start_run_program',
  'set_run_program_enabled',
  'repeat_run_program_week',
  'move_run_program',
  'adjust_run_program_running',
  'set_run_program_schedule',
  'realign_run_program',
  'import_workout_split',
  'apply_training_week',
  'undo_training_week',
  'set_running_goals',
  'create_own_run_program',
  'update_own_run_program',
  'delete_own_run_program',
  'create_season_plan',
  'change_season_blocks',
  'start_season_block',
  'skip_season_block',
]);

function withConfirmed(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const args: Record<string, unknown> = { ...input };
  let confirms =
    typeof args.action === 'string' && CONFIRMED_ACTIONS.has(args.action);
  for (const [key, value] of Object.entries(args)) {
    if (!CONFIRMED_ACTIONS.has(key)) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    args[key] = { ...value, confirmed: true };
    confirms = true;
  }
  return confirms ? { ...args, confirmed: true } : input;
}

/** The person's "When Sparky wants to change your data" setting for a turn. */
export interface ChatWriteRules {
  mode: ChatWriteMode;
  /** Outside tools their server marks `readOnlyHint`, by chat name. */
  readOnlyOutsideTools?: ReadonlySet<string>;
}

const DEFAULT_WRITE_RULES: ChatWriteRules = { mode: 'ask_for_edit_delete' };

/** Whether a call can change anything, here or on an outside server. */
function isWriteCall(
  name: string,
  input: unknown,
  { readOnlyOutsideTools }: ChatWriteRules
): boolean {
  if (name === 'web_search') return false;
  if (name.startsWith('mcp_')) return !readOnlyOutsideTools?.has(name);
  return needsOutsideApproval(name, input);
}

/** Read only: refuse every change when it runs, whatever the model was told. */
export function refuseWritesWhenReadOnly(
  tools: ToolSet,
  rules: ChatWriteRules
): void {
  if (rules.mode !== 'read_only') return;
  for (const [name, current] of Object.entries(tools)) {
    if (!current.execute) continue;
    const execute = current.execute;
    tools[name] = {
      ...current,
      execute: (input, options) =>
        isWriteCall(name, input, rules)
          ? ERRORS.FORBIDDEN(
              'Chat is set to read only, so nothing was changed. The person can change this in AI settings, or in the coach settings for a coach. To read instead, call with an explicit read action.'
            )
          : execute(input, options),
    };
  }
}

// Same fields in any order make the same call.
const callKey = (name: string, input: unknown): string =>
  `${name}:${JSON.stringify(input, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
        )
      : value
  )}`;

// Adds that record the current value of something, with the fields that name
// what the value belongs to (none: there is only one). Sending the same value
// again is a repeat, unless another value was saved for it in between: then it
// sets it back. The day is not compared, because a model writes one day in
// several ways ("today") and saving a value again does no harm.
const VALUE_SETTING_ACTIONS: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  sparky_manage_habits: { log_habit: ['habit_id'] },
  sparky_manage_checkin: {
    log_biometrics: ['action'],
    log_custom_metric: ['action', 'category_name'],
    log_sleep: ['action'],
  },
  sparky_manage_symptoms: {
    update_severity: ['id'],
    end_episode: ['id'],
    mark_symptom_free: [],
    mark_no_bowel_movement: [],
  },
  sparky_manage_water_containers: { set_primary_water_container: [] },
};

/** The fields naming what a value-setting call sets, else undefined. */
const valueFields = (
  name: string,
  input: unknown
): readonly string[] | undefined =>
  Object.entries(VALUE_SETTING_ACTIONS[name] ?? {}).find(([action]) =>
    callRunsOnly(input, [action])
  )?.[1];

const fieldText = (input: unknown, field: string): string => {
  const args = (input ?? {}) as Record<string, unknown>;
  return String(args[field] ?? '').toLowerCase();
};

/** Whether two calls name the same thing, for the same person. */
const sameTarget = (
  fields: readonly string[],
  one: unknown,
  other: unknown
): boolean =>
  ['family_member_id', ...fields].every(
    (field) => fieldText(one, field) === fieldText(other, field)
  );

// Tools report a failure in a few ways: an error, a warning, a request to
// confirm first, or a copy that found nothing. None of these saved anything.
const NOTHING_SAVED =
  /^(?:Error \[|❌|⚠️|No |Not possible|Not enough)|Nothing was (?:changed|deleted|saved)|Confirm with the user first|No entries found to copy|The original copy found no entries/;

// A reply about a family member starts with a line naming the account.
const ACCOUNT_LINE = /^Account: "(?:[^"\\]|\\.)*"\s*/;

const addedNothing = (output: unknown): boolean =>
  typeof output === 'string' &&
  NOTHING_SAVED.test(output.replace(ACCOUNT_LINE, ''));

/**
 * One request never adds the same thing twice: a model that doubts its own
 * save sends it again, and the diary would hold it twice. Calls sent together
 * in one step all run, since that is how two equal items are logged. A delete
 * or an edit in between clears the memory, so saving again after it works.
 * `tools` must belong to a single request.
 */
export function refuseRepeatedAdds(tools: ToolSet): void {
  const added = new Map<
    string,
    { step: number; name: string; input: unknown; fields?: readonly string[] }
  >();
  for (const [name, current] of Object.entries(tools)) {
    if (!current.execute || !name.startsWith('sparky_')) continue;
    // A running sync is checked by sending the same call again.
    if (name === 'sparky_sync_providers') continue;
    const execute = current.execute;
    tools[name] = {
      ...current,
      execute: async (input, options) => {
        if (
          isDestructiveToolCall(name, input) ||
          isOverrideToolCall(name, input)
        ) {
          const output: unknown = await execute(input, options);
          // A refused or failed change leaves what was added in place.
          if (!addedNothing(output)) added.clear();
          return output;
        }
        if (needsOutsideApproval(name, input)) {
          const key = callKey(name, input);
          // Every call of one step sees the same messages.
          const step = options.messages.length;
          const saved = added.get(key);
          if (saved && saved.step < step)
            return `Already saved earlier in this reply with exactly these values, so it was not saved again. Tell the user it is saved. ${
              callRunsOnly(input, ['log_water'])
                ? 'If they drank more than this, log the rest as one different amount.'
                : 'If they want it twice, change the quantity of the saved entry.'
            }`;
          const output: unknown = await execute(input, options);
          if (addedNothing(output)) return output;
          // Another save for the same thing may have changed its value.
          for (const [earlier, call] of added)
            if (
              call.fields &&
              earlier !== key &&
              call.name === name &&
              sameTarget(call.fields, call.input, input)
            )
              added.delete(earlier);
          added.set(key, {
            step,
            name,
            input,
            fields: valueFields(name, input),
          });
          return output;
        }
        return execute(input, options);
      },
    };
  }
}

/**
 * The card is the confirmation. In chat that shows cards, a delete or override
 * only runs after Allow, so the tool must not ask a second time in text.
 */
export function confirmApprovedCalls(
  tools: ToolSet,
  mode: ChatWriteMode = 'ask_for_edit_delete'
): void {
  for (const [name, current] of Object.entries(tools)) {
    if (!current.execute) continue;
    const execute = current.execute;
    tools[name] = {
      ...current,
      execute: (input, options) =>
        execute(
          mode === 'always_allow' ||
            mode === 'always_ask' ||
            isDestructiveToolCall(name, input) ||
            isOverrideToolCall(name, input)
            ? withConfirmed(input)
            : input,
          options
        ),
    };
  }
}

/**
 * Whether a call that only adds by its action would replace a value already
 * saved, such as a second weight for the same day.
 */
export type ReplacesSavedValue = (
  name: string,
  input: unknown
) => Promise<boolean>;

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
// Whether a tool has any use in a read-only chat.
function canOnlyRead(name: string, rules: ChatWriteRules): boolean {
  if (name === 'web_search' || CHAT_APPROVAL_EXEMPT_TOOLS.has(name))
    return true;
  return name.startsWith('mcp_')
    ? !isWriteCall(name, {}, rules)
    : isToolAvailableReadOnly(name);
}

export function createChatApprovalGate(
  messages: readonly ApprovalMessage[],
  trustedTools: TrustedChatTools = new Map(),
  familyMembers: readonly FamilyMember[] = [],
  replacesSavedValue?: ReplacesSavedValue,
  rules: ChatWriteRules = DEFAULT_WRITE_RULES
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
    // No card for a change that will be refused anyway.
    if (rules.mode === 'read_only' && isWriteCall(toolName, input, rules))
      return 'not-applicable';
    if (
      (rules.mode === 'always_ask' && isWriteCall(toolName, input, rules)) ||
      (rules.mode !== 'always_allow' &&
        (isDestructiveToolCall(toolName, input) ||
          isOverrideToolCall(toolName, input))) ||
      isUnnamedFamilyWrite(toolName, input, messages, familyMembers)
    )
      return 'user-approval';
    const outsideDecision = () => {
      const seen = outsideResultTools(messages, steps);
      if (seen.size === 0 || !needsOutsideApproval(toolName, input)) {
        return 'not-applicable';
      }
      return [...seen].every((name) => trustedTools.has(name)) &&
        allowedAfterTrustedResults(toolName, input, trustedTools)
        ? 'not-applicable'
        : 'user-approval';
    };
    if (
      rules.mode !== 'always_allow' &&
      replacesSavedValue &&
      toolName === 'sparky_manage_checkin'
    ) {
      return replacesSavedValue(toolName, input).then((replaces) =>
        replaces ? 'user-approval' : outsideDecision()
      );
    }
    return outsideDecision();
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
          (rules.mode !== 'read_only' || canOnlyRead(name, rules)) &&
          !(outsideSeen && name === 'web_search') &&
          !(familyUsed && name.startsWith('mcp_'))
      );
    },
  };
}

/**
 * For chat that can't show a card: refuse every call that would need one.
 * Always allow does not loosen this, because what an outside or web result of
 * the same request asked for could not be put to the person.
 */
export function refuseUnrenderableApprovals(
  tools: ToolSet,
  messages: readonly ApprovalMessage[],
  replacesSavedValue?: ReplacesSavedValue,
  rules: ChatWriteRules = DEFAULT_WRITE_RULES,
  currentSteps: () => readonly ResultStep[] = () => []
): void {
  for (const [name, current] of Object.entries(tools)) {
    if (!current.execute) continue;
    const execute = current.execute;
    const refuse = () =>
      ERRORS.FORBIDDEN(
        'This call requires approval in streaming chat with approval support.'
      );
    tools[name] = {
      ...current,
      execute: (input, options) => {
        if (
          (rules.mode === 'always_ask' && isWriteCall(name, input, rules)) ||
          isDestructiveToolCall(name, input) ||
          isOverrideToolCall(name, input) ||
          (needsOutsideApproval(name, input) &&
            outsideResultSeen(messages, currentSteps()))
        )
          return refuse();
        if (replacesSavedValue && name === 'sparky_manage_checkin') {
          return replacesSavedValue(name, input).then((replaces) =>
            replaces ? refuse() : execute(input, options)
          );
        }
        return execute(input, options);
      },
    };
  }
}
