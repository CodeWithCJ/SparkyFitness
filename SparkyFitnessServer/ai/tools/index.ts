import { Tool } from 'ai';
import { z } from 'zod';
import {
  CHAT_TOOL_CATEGORY_SLUGS,
  CORE_CHAT_TOOL_CATEGORY_SLUGS,
  isChatToolCategorySlug,
  type ChatToolCategorySlug,
} from '@workspace/shared';
import { ASK_USER_TOOL_NAME } from '@workspace/shared';
import { withFixedActor } from '../../db/poolManager.js';
import { normalizeToolArguments } from './normalizeToolArguments.js';
import { OWN_ACCOUNT_ONLY_TOOLS } from './ownAccountOnlyTools.js';
import { ERRORS, isPermissionDenied } from './errors.js';
import { buildActivitySamplesTools } from './activitySamplesTools.js';
import {
  checkNamedAccount,
  offerFamilyMembers,
  type FamilyMember,
} from './familyMembers.js';
import { buildAllergenTools } from './allergenTools.js';
import { buildAskTools } from './askTools.js';
import { buildCheckinTools } from './checkinTools.js';
import { buildCustomNutrientTools } from './customNutrientTools.js';
import { buildWaterContainerTools } from './waterContainerTools.js';
import { buildCaffeineKineticsTools } from './caffeineKineticsTools.js';
import { buildAchievementTools } from './achievementTools.js';
import { buildBloodAlcoholTools } from './bloodAlcoholTools.js';
import { buildCoachTools } from './coachTools.js';
import { buildCompareTools } from './compareTools.js';
import { buildEngagementTools } from './engagementTools.js';
import { buildExerciseStatsTools } from './exerciseStatsTools.js';
import { buildExerciseTools } from './exerciseTools.js';
import { buildSleepScienceTools } from './sleepScienceTools.js';
import { buildIntegrationsTools } from './integrationsTools.js';
import { buildSyncedDataTools } from './syncedDataTools.js';
import { buildProviderSyncTools } from './providerSyncTools.js';
import { buildProgressPhotoTools } from './progressPhotoTools.js';
import { buildBarcodeTools } from './barcodeTools.js';
import { buildDayStatusTools } from './dayStatusTools.js';
import { buildFavoritesTools } from './favoritesTools.js';
import { buildFoodTools } from './foodTools.js';
import { buildFoodAssistantTools } from './foodAssistantTools.js';
import { buildGoalTools } from './goalTools.js';
import { buildHabitTools } from './habitTools.js';
import { buildMealPlanTools } from './mealPlansTools.js';
import { buildMedicationTools } from './medicationTools.js';
import { buildSymptomTools } from './symptomTools.js';
import { ENABLE_TOOLS_TOOL_NAME, buildMetaTools } from './metaTools.js';
import {
  applyShortToolVersions,
  SHORT_VERSION_TOOLS,
} from './coreToolSchemas.js';
import { buildProfileTools } from './profileTools.js';
import { buildReportTools } from './reportTools.js';
import { buildVisionTools } from './visionTools.js';
import type { FoodPhotoEstimateSink } from './foodPhotoEstimateSink.js';
import { buildWizardTools } from './wizardTools.js';
import { buildWorkoutPlanTools } from './workoutPlanTools.js';
import { buildRunProgramTools } from './runProgramTools.js';
import { buildSeasonPlanTools } from './seasonPlanTools.js';
import { buildTrainingPlannerTools } from './trainingPlannerTools.js';
import { buildWorkoutSplitTools } from './workoutSplitTools.js';

/**
 * Tool surfaces the chatbot can expose:
 * - 'full': every chat-visible tool (the default).
 * - 'core': the food/exercise/measurement logging the system prompt centers
 *   on, plus goals (a coaching chat needs to answer "what are my goals?").
 *   Used for small/local models (e.g. Ollama's default 3B llama3.2) that have
 *   no prompt cache — so the whole tool block is reprocessed every turn — and
 *   select tools more reliably from a smaller surface. Analytics, coaching,
 *   vision, profile, habits, the check-in wizard, and reports are dropped.
 */
export type ChatToolProfile = 'full' | 'core';

type ToolMap = Record<string, Tool>;

// Category slug -> the per-domain builders it composes. Iteration order (both
// this map and the array within each entry) IS the composed tool order, so it
// mirrors the historical builder ordering — the Anthropic cache breakpoint
// lands on whatever ends up last (see applyChatProviderTuning), and
// tests/chatbotToolsIndex.test.ts pins the full/core surfaces against it.
/**
 * Per-turn context for one chat turn. Chat passes one on every turn, MCP only
 * the actor, for a family member's account. Built without it, the tools act for
 * the person they were built for. Each builder reads only the fields it needs.
 */
export interface ToolBuildContext {
  /**
   * The signed-in person. Every chat tool acts as them in the database, even
   * in a family member's account.
   */
  actorUserId: string;
  /** Trusted text from the current user turn, used to authorize lasting memory. */
  latestUserText?: string;
  foodPhotoEstimateSink?: FoodPhotoEstimateSink;
  /**
   * The image attached to this turn, as a data URL.
   *
   * A model can see an attached image but cannot put it in a tool call — a
   * tool call is JSON text and the bytes are not something it can transcribe.
   * Asked for an `image_url` it therefore invents one, which the vision tool
   * rejects. Set after the tools are built (the caller has the messages, the
   * builder does not); the tools read it at call time.
   */
  latestImageDataUrl?: string | null;
  /** The active AI service config ID from the current chat session, if known. */
  serviceConfigId?: string | null;
  /** The chat this turn is in; absent for the original chat and over MCP. */
  chatId?: string;
  /**
   * The signed-in person is an admin, so their own AI service may be on a
   * private network. The estimate tools pass it on, as the chat call does.
   */
  actorIsAdmin?: boolean;
  /** Provider-executed web research, offered within the food category only. */
  foodResearchTool?: Tool;
  /**
   * This turn's tools from the outside MCP servers an admin added (see
   * mcpServerTools.ts). Only buildChatToolSurface reads them: they belong to
   * no category, so a hand-picked selection leaves them out.
   */
  outsideTools?: ToolMap;
  /** Who else the signed-in person may work for, from their own account. */
  familyMembers?: readonly FamilyMember[];
}

const CATEGORY_BUILDERS: Record<
  ChatToolCategorySlug,
  ((userId: string, tz: string, ctx?: ToolBuildContext) => ToolMap)[]
> = {
  exercise: [
    (u, tz) => buildExerciseTools(u, tz),
    (u, tz) => buildExerciseStatsTools(u, tz),
    (u, tz) => buildActivitySamplesTools(u, tz),
    (u, tz) => buildWorkoutPlanTools(u, tz),
    (u, tz) => buildRunProgramTools(u, tz),
    (u, tz) => buildTrainingPlannerTools(u, tz),
    (u, tz) => buildSeasonPlanTools(u, tz),
    (u, tz) => buildWorkoutSplitTools(u, tz),
  ],
  food: [
    (_u, _tz, ctx): ToolMap =>
      ctx?.foodResearchTool ? { web_search: ctx.foodResearchTool } : {},
    (u, tz) => buildFoodTools(u, tz),
    (u, tz) => buildDayStatusTools(u, tz),
    (u, _tz, ctx) => buildFoodAssistantTools(u, ctx),
    (u, tz) => buildFavoritesTools(u, tz),
    (u, tz) => buildMealPlanTools(u, tz),
    (u, tz) => buildCustomNutrientTools(u, tz),
    (u, tz) => buildWaterContainerTools(u, tz),
    (u, tz) => buildCaffeineKineticsTools(u, tz),
    (u, tz) => buildBloodAlcoholTools(u, tz),
    (u, tz) => buildAllergenTools(u, tz),
    (u, tz) => buildBarcodeTools(u, tz),
  ],
  checkin: [
    (u, tz) => buildCheckinTools(u, tz),
    (u, tz) => buildProgressPhotoTools(u, tz),
    (u, tz) => buildSleepScienceTools(u, tz),
    (u, tz) => buildSymptomTools(u, tz),
  ],
  goals: [(u, tz) => buildGoalTools(u, tz)],
  coaching: [
    (u, tz) => buildCoachTools(u, tz),
    (u, tz) => buildEngagementTools(u, tz),
    (u) => buildAchievementTools(u),
    (u) => buildWizardTools(u),
  ],
  vision: [
    (u, _tz, ctx) => buildVisionTools(u, ctx?.foodPhotoEstimateSink, ctx),
  ],
  profile: [
    (u) => buildProfileTools(u),
    (u, tz) => buildHabitTools(u, tz),
    (u, tz) => buildIntegrationsTools(u, tz),
    (u, tz) => buildProviderSyncTools(u, tz),
    (u, tz) => buildSyncedDataTools(u, tz),
  ],
  reports: [
    (u, tz) => buildReportTools(u, tz),
    (u, tz) => buildDayStatusTools(u, tz),
    (u, tz) => buildCompareTools(u, tz),
  ],
  medications: [(u, tz) => buildMedicationTools(u, tz)],
};

// Composition order: the core categories first (a strict prefix of the full
// set, preserved from the original layout), then the full-only categories.
const CATEGORY_ORDER: ChatToolCategorySlug[] = [
  'exercise',
  'food',
  'checkin',
  'goals',
  'coaching',
  'vision',
  'profile',
  'reports',
  'medications',
];

// Resolves the category set to compose: an explicit (already-validated,
// non-empty) selection wins; otherwise the profile's default set ('core' ->
// the shared core slugs, 'full' -> every category). Exported so chatService
// can derive the same activeTools set from buildChatToolSurface's full map
// without duplicating the resolution rule.
export function resolveCategories(
  profile: ChatToolProfile,
  categories?: readonly string[]
): Set<ChatToolCategorySlug> {
  if (categories && categories.length > 0) {
    const valid = categories.filter(isChatToolCategorySlug);
    if (valid.length > 0) return new Set(valid);
  }
  return new Set(
    profile === 'core'
      ? CORE_CHAT_TOOL_CATEGORY_SLUGS
      : CHAT_TOOL_CATEGORY_SLUGS
  );
}

// Composes the raw per-domain tool builders for the resolved category set. The
// MCP-only dev tools are intentionally not part of this surface.
function composeTools(
  userId: string,
  tz: string,
  profile: ChatToolProfile,
  categories?: readonly string[],
  ctx?: ToolBuildContext
): ToolMap {
  const selected = resolveCategories(profile, categories);
  const tools: ToolMap = {};
  for (const slug of CATEGORY_ORDER) {
    if (!selected.has(slug)) continue;
    for (const build of CATEGORY_BUILDERS[slug]) {
      Object.assign(tools, build(userId, tz, ctx));
    }
  }
  return tools;
}

// Composes every category's tools plus a per-category name index, used by
// buildChatToolSurface to build the always-full chat map and let the caller
// derive activeTools per request without recomposing anything.
function composeAllToolsWithIndex(
  userId: string,
  tz: string,
  ctx?: ToolBuildContext
): {
  tools: ToolMap;
  toolNamesByCategory: Record<ChatToolCategorySlug, string[]>;
} {
  const tools: ToolMap = {};
  const toolNamesByCategory = {} as Record<ChatToolCategorySlug, string[]>;
  for (const slug of CATEGORY_ORDER) {
    const names: string[] = [];
    for (const build of CATEGORY_BUILDERS[slug]) {
      const built = build(userId, tz, ctx);
      Object.assign(tools, built);
      names.push(...Object.keys(built));
    }
    toolNamesByCategory[slug] = names;
  }
  return { tools, toolNamesByCategory };
}

// Chat and MCP can work in a family member's account, so every tool runs with
// the signed-in person fixed as the actor. Each tool is replaced rather than
// edited so a tool object shared between builds never keeps another person's
// actor.
function fixToolActor(
  tools: ToolMap,
  actorUserId: string,
  accountUserId: string
): void {
  const inFamilyAccount = actorUserId !== accountUserId;
  for (const [name, t] of Object.entries(tools)) {
    const { execute } = t;
    if (!execute) continue;
    tools[name] = {
      ...t,
      execute:
        inFamilyAccount && OWN_ACCOUNT_ONLY_TOOLS.has(name)
          ? async () => ERRORS.OWN_ACCOUNT_ONLY()
          : async (...args: Parameters<typeof execute>) => {
              try {
                return await withFixedActor(actorUserId, () =>
                  execute(...args)
                );
              } catch (error) {
                if (isPermissionDenied(error)) return ERRORS.NOT_ALLOWED();
                throw error;
              }
            },
    };
  }
}

// Only from the signed-in person's own account: after a Profile Switcher switch
// the whole chat already works in the other one.
function addFamilyMembers(
  tools: ToolMap,
  userId: string,
  ctx?: ToolBuildContext
): Set<string> {
  if (!ctx || ctx.actorUserId !== userId) return new Set();
  return offerFamilyMembers(
    tools,
    ctx.actorUserId,
    ctx.familyMembers,
    (accountUserId, tz) =>
      buildChatbotTools(accountUserId, tz, 'full', true, undefined, false, {
        actorUserId: ctx.actorUserId,
      })
  );
}

function prepareInputSchemas(
  tools: ToolMap,
  forFamily: ReadonlySet<string>
): void {
  // Null-tolerant input: wrap each published schema so null-valued optional
  // fields are stripped before validation. z.preprocess preserves the emitted
  // JSON schema (object type, properties, enums) the model sees — only the
  // runtime parse changes. Chat-only: MCP strips nulls upstream itself.
  for (const name of Object.keys(tools)) {
    const t = tools[name] as Tool & { inputSchema?: unknown };
    if (t.inputSchema instanceof z.ZodType) {
      t.inputSchema = z.preprocess(
        (input, ctx) =>
          checkNamedAccount(
            normalizeToolArguments(name, input),
            ctx,
            forFamily.has(name)
          ),
        t.inputSchema as z.ZodType
      ) as unknown as typeof t.inputSchema;
    }
  }
}

// Applies chat-provider tuning that only matters when the tools are sent to an
// LLM provider through the AI SDK. The MCP surface skips this — MCP publishes
// the schemas over JSON-RPC where strict-mode flags and Anthropic cache
// markers are meaningless.
function applyChatProviderTuning(
  tools: ToolMap,
  forFamily: ReadonlySet<string>
): void {
  prepareInputSchemas(tools, forFamily);
  // The published flat schemas are advisory; real validation is the strict
  // per-action union inside each handler. Strict provider-side mode must stay
  // off: OpenAI's Responses API treats an omitted flag as "attempt strict
  // mode" and then forces models to emit every published property, producing
  // placeholder junk that the per-action validation rejects.
  const names = Object.keys(tools);
  for (const name of names) {
    tools[name].strict = false;
  }

  // Anthropic prompt caching: tag the final tool as a cache breakpoint so the
  // entire (static, user-independent) tool-schema block — the bulk of every
  // request prefix — is written once and re-read across the multi-step agent
  // loop and conversation turns. Provider-namespaced: non-Anthropic providers
  // ignore it (and auto-cache on their own). MUST be the LAST tool the SDK
  // emits (Anthropic caches the prefix up to & including the marked tool). This
  // relies on the AI SDK preserving Object.values() order when building the
  // Anthropic `tools` array — true today; tests/chatbotToolsIndex.test.ts
  // asserts the marker lands on the final composed tool so a domain reorder or
  // new trailing domain can't silently drop caching. Merge, don't overwrite,
  // so any future providerOptions on this tool (e.g. deferLoading) survive.
  const lastTool = tools[names[names.length - 1]];
  if (lastTool) {
    lastTool.providerOptions = {
      ...lastTool.providerOptions,
      anthropic: {
        ...(lastTool.providerOptions?.anthropic as
          Record<string, unknown> | undefined),
        cacheControl: { type: 'ephemeral' },
      },
    };
  }
}

// Memoized per (userId, tz, profile, tuning): the Zod schemas are module-level
// constants, but the ~35 tool() wrappers and closures were being rebuilt on
// every chat message and every MCP request. Entries expire so a user's
// timezone change is picked up within a minute; execute() closures are
// stateless, so reuse across concurrent requests is safe. Callers must not
// mutate the returned map.
const TOOL_CACHE_TTL_MS = 60_000;
const TOOL_CACHE_MAX_ENTRIES = 500;
const toolCache = new Map<string, { tools: ToolMap; expiresAt: number }>();

/**
 * Composes the in-process chatbot tool set for generateText/streamText.
 * Handlers close over `userId`, the account being worked in, and its IANA
 * timezone, used for "today" defaults and day bucketing. The tools act as
 * `ctx.actorUserId` in the database (see fixToolActor), so in a family
 * member's account their Family Access grant applies; services that record who
 * made an entry get that person via actorUserIdFor.
 *
 * `providerTuning` (default true) applies the chat/AI-SDK provider settings
 * (strict off, Anthropic cache breakpoint). The MCP adapter passes false to
 * publish a clean provider-independent surface.
 *
 * `categories` is an optional, already-validated runtime tool-category
 * selection (see @workspace/shared). When present and non-empty it defines the
 * composed tool set; otherwise the profile's default set is used.
 *
 * `includeAskTool` (default false) appends the chat-only sparky_ask_user
 * quick-reply tool. Only the manual-category chat path passes true (and only on
 * the 'full' profile) — MCP has no chip UI to render it, and it belongs to no
 * category, so it can never be composed by a category selection.
 */
export function buildChatbotTools(
  userId: string,
  tz: string,
  profile: ChatToolProfile = 'full',
  providerTuning = true,
  categories?: readonly string[],
  includeAskTool = false,
  ctx?: ToolBuildContext
): ToolMap {
  // Normalize the selection into the cache key so two requests with different
  // category sets don't share a memoized map. Sorted for order-independence.
  const validCategories = (categories ?? []).filter(isChatToolCategorySlug);
  const categoryKey =
    validCategories.length > 0 ? [...validCategories].sort().join(',') : 'all';
  const key = `${providerTuning ? 'chat' : 'mcp'}|${profile}|${categoryKey}|${includeAskTool ? 'ask' : 'noask'}|${tz}|${userId}`;
  const now = Date.now();
  // A build context is per-turn (the vision category closes over this turn's
  // estimate sink), so a cached map would hand one turn's sink to the next.
  // Only image turns pass one, and those already spend seconds in a vision
  // call, so skipping the cache there costs nothing measurable.
  const cacheable = ctx === undefined;
  const cached = cacheable ? toolCache.get(key) : undefined;
  if (cached && cached.expiresAt > now) {
    return cached.tools;
  }

  const tools = composeTools(userId, tz, profile, categories, ctx);
  // Composed last so applyChatProviderTuning's Anthropic cache breakpoint lands
  // on it: when present it is always present, so the marker position stays
  // stable no matter which categories were selected.
  if (includeAskTool) {
    Object.assign(tools, buildAskTools());
  }
  if (providerTuning) {
    if (profile === 'core') applyShortToolVersions(tools, 'core');
    applyChatProviderTuning(tools, addFamilyMembers(tools, userId, ctx));
  }
  // MCP passes a context only when it acts in a family member's account.
  if (providerTuning || ctx) {
    fixToolActor(tools, ctx?.actorUserId ?? userId, userId);
  }

  if (!cacheable) return tools;

  if (toolCache.size >= TOOL_CACHE_MAX_ENTRIES) {
    // Simple pressure valve: drop the oldest entries (insertion order).
    const firstKey = toolCache.keys().next().value;
    if (firstKey !== undefined) toolCache.delete(firstKey);
  }
  toolCache.set(key, { tools, expiresAt: now + TOOL_CACHE_TTL_MS });
  return tools;
}

type PublishedTool = Pick<Tool, 'description' | 'inputSchema'>;

interface ChatToolSurface {
  tools: ToolMap;
  /**
   * What the full version of a shortened tool publishes, for a turn that needs
   * it. Same name and handler, so only these two are swapped (full profile).
   */
  fullVersions: Record<string, PublishedTool>;
  toolNamesByCategory: Record<ChatToolCategorySlug, string[]>;
}

// Memoized per (profile, userId, tz): same TTL/eviction policy as buildChatbotTools.
const surfaceCache = new Map<
  string,
  { surface: ChatToolSurface; expiresAt: number }
>();

/**
 * Composes the full chat tool surface — every domain's tools plus the
 * sparky_enable_tools escalation tool — for use with the AI SDK's
 * `activeTools`/`prepareStep`. Unlike buildChatbotTools, the returned map is
 * always the complete set; per-request narrowing happens via `activeTools`
 * in chatService.ts so a model can still call sparky_enable_tools mid-request
 * to escalate into tools that weren't initially active. Chat-only: the MCP
 * adapter keeps using buildChatbotTools directly (no escalation tool there).
 */
export function buildChatToolSurface(
  userId: string,
  tz: string,
  ctx?: ToolBuildContext,
  profile: ChatToolProfile = 'full'
): ChatToolSurface {
  const key = `${profile}|${tz}|${userId}`;
  const now = Date.now();
  // Same rule as buildChatbotTools: a per-turn context must never be cached,
  // or one turn's photo-estimate sink would be handed to the next.
  const cacheable = ctx === undefined;
  const cached = cacheable ? surfaceCache.get(key) : undefined;
  if (cached && cached.expiresAt > now) {
    return cached.surface;
  }

  const { tools, toolNamesByCategory } = composeAllToolsWithIndex(
    userId,
    tz,
    ctx
  );
  const fullTools: ToolMap =
    profile === 'full'
      ? Object.fromEntries(
          Object.values(SHORT_VERSION_TOOLS).map((name) => [
            name,
            { ...tools[name] },
          ])
        )
      : {};
  applyShortToolVersions(tools, profile);
  // After Sparky's own tools and before the two below, which keeps the cache
  // breakpoint on the escalation tool. Their names all start with mcp_, which
  // no built-in tool uses, so none can replace one.
  Object.assign(tools, ctx?.outsideTools);
  // The quick-reply tool is composed for every surface but only made active for
  // the 'full' profile (see activeToolNames in chatService.ts); it belongs to no
  // category, so it is not in toolNamesByCategory.
  Object.assign(tools, buildAskTools());
  // The escalation tool must be composed last so applyChatProviderTuning's
  // Anthropic cache breakpoint lands on it — it is always present and always
  // active, so the marker is always sent regardless of per-request narrowing.
  Object.assign(tools, buildMetaTools());
  applyChatProviderTuning(tools, addFamilyMembers(tools, userId, ctx));
  prepareInputSchemas(fullTools, addFamilyMembers(fullTools, userId, ctx));
  fixToolActor(tools, ctx?.actorUserId ?? userId, userId);

  const fullVersions = Object.fromEntries(
    Object.entries(fullTools).map(([name, { description, inputSchema }]) => [
      name,
      { description, inputSchema },
    ])
  );
  const surface: ChatToolSurface = { tools, fullVersions, toolNamesByCategory };
  if (!cacheable) return surface;

  if (surfaceCache.size >= TOOL_CACHE_MAX_ENTRIES) {
    const firstKey = surfaceCache.keys().next().value;
    if (firstKey !== undefined) surfaceCache.delete(firstKey);
  }
  surfaceCache.set(key, { surface, expiresAt: now + TOOL_CACHE_TTL_MS });
  return surface;
}

export { ENABLE_TOOLS_TOOL_NAME, ASK_USER_TOOL_NAME, SHORT_VERSION_TOOLS };
