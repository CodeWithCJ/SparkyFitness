import { tool } from 'ai';
import { z } from 'zod';
import {
  CHAT_TOOL_CATEGORY_SLUGS,
  type ChatToolCategorySlug,
} from '@workspace/shared';
import { formatZodError } from './errors.js';

/**
 * One-line capability summary per category, surfaced in the tool description
 * so the model can pick the right categories to enable, and reused by the
 * system prompt's dormant-domain listing. Capabilities only, no tool names:
 * the model sees a category's tools once it is enabled, and these strings are
 * sent with every request.
 */
export const CATEGORY_SUMMARIES: Record<ChatToolCategorySlug, string> = {
  food: 'log meals and water, search foods, diary and what is left today, favorites, meal plans, food preferences and recipe tasks, caffeine, blood alcohol, custom nutrients, water containers, allergens, barcodes',
  exercise:
    'log workouts, exercise search, alternatives, history and statistics, workout feedback, heart rate and speed within an activity, workout plans and next workouts, run programs, race seasons, ready-made strength programs',
  checkin:
    'weight, measurements, mood, sleep, fasting, symptoms, progress photos, sleep science',
  goals: 'view and change goals and targets',
  reports:
    'daily and weekly summaries, trends, TDEE, calorie balance, whether two tracked things go together or changed since a habit started',
  coaching:
    'coaching plans, calorie target review, nudges, patterns, check-in wizard',
  vision:
    'analyze food photos, estimate described meals, scan nutrition labels',
  profile:
    'profile, preferences, units, timezone, habits, connected integrations, synced data',
  medications: 'medication and GLP-1 tracking',
};

const EnableToolsSchema = z.object({
  categories: z
    .array(z.enum(CHAT_TOOL_CATEGORY_SLUGS))
    .min(1)
    .describe('Categories to load'),
});

export const ENABLE_TOOLS_TOOL_NAME = 'sparky_enable_tools';

/**
 * Chat-only escalation tool: when the request needs a tool domain that is not
 * currently loaded, the model calls this with the missing category slugs and
 * the server exposes those tools on the next agent step (see prepareStep in
 * services/chatService.ts). execute() is stateless — it only validates and
 * confirms — so the memoized tool map stays safely shareable across requests;
 * the actual widening is derived from the recorded tool call itself. Not part
 * of the MCP surface (MCP clients always see the full tool set).
 */
export function buildMetaTools() {
  return {
    [ENABLE_TOOLS_TOOL_NAME]: tool({
      description:
        'Loads more tools when the request needs one you do not have. Call it BEFORE saying something cannot be done. Categories: ' +
        CHAT_TOOL_CATEGORY_SLUGS.map(
          (slug) => `${slug} (${CATEGORY_SUMMARIES[slug]})`
        ).join('; ') +
        '.',
      inputSchema: EnableToolsSchema,
      execute: async (rawArgs) => {
        const parsed = EnableToolsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const categories = [...new Set(parsed.data.categories)];
        return `Enabled tool categories: ${categories.join(', ')}. The tools are now available — continue with the user's request.`;
      },
    }),
  };
}
