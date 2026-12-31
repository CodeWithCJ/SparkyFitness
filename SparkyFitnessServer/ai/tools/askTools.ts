import { tool } from 'ai';
import { z } from 'zod';
import {
  ASK_USER_MODES,
  ASK_USER_TOOL_NAME,
  MAX_ASK_USER_OPTIONS,
  MAX_ASK_USER_OPTION_LENGTH,
  MIN_ASK_USER_OPTIONS,
} from '@workspace/shared';
import { formatZodError } from './errors.js';

const AskUserSchema = z.object({
  mode: z
    .enum(ASK_USER_MODES)
    .describe(
      "'choose': the options are the different matches a lookup returned. 'ask': a value that cannot be guessed, such as the weight of one pancake."
    ),
  question: z
    .string()
    .min(1)
    .describe('Shown above the options. Also write it in your reply text.'),
  options: z
    .array(z.string().min(1).max(MAX_ASK_USER_OPTION_LENGTH))
    .min(MIN_ASK_USER_OPTIONS)
    .max(MAX_ASK_USER_OPTIONS)
    .describe(
      `${MIN_ASK_USER_OPTIONS}-${MAX_ASK_USER_OPTIONS} different short answers, worded as the user would say them ("75g each"), at most ${MAX_ASK_USER_OPTION_LENGTH} characters. For foods, the concise product name; add the serving size only to tell two apart.`
    ),
});

/**
 * Chat-only clarification tool: renders the options as tappable quick-reply
 * chips in the chat UI (tapping one just sends that text as the user's next
 * message, so the model sees an ordinary reply).
 *
 * The agent loop is stopped as soon as this is called — see the
 * hasToolCall(ASK_USER_TOOL_NAME) stop condition in services/chatService.ts —
 * so the model cannot answer its own question. execute() is a stateless echo:
 * it exists only so the tool call always has a matching tool result (an
 * unanswered tool_use is rejected by Anthropic/OpenAI), and so the memoized
 * tool map stays shareable across requests. The chips are rendered from the
 * recorded tool call itself, not from this return value.
 *
 * Not part of the MCP surface: an MCP client has no chip UI and would just
 * receive a dead question.
 */
export function buildAskTools() {
  return {
    [ASK_USER_TOOL_NAME]: tool({
      description:
        'Asks the user a question with tappable options before an action a wrong guess would spoil: several really different matches, or a value with no safe default. ' +
        'Not for details you can default (meal, today, one clear match), that another tool can answer, or that the user already gave. Log nothing until they reply.',
      inputSchema: AskUserSchema,
      execute: async (rawArgs) => {
        const parsed = AskUserSchema.safeParse(rawArgs);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        return `Presented ${parsed.data.options.length} options to the user. Stop and wait for their reply — do not answer for them.`;
      },
    }),
  };
}
