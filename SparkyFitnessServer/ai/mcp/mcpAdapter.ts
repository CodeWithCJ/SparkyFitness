import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolExecutionOptions } from 'ai';
import { buildChatbotTools } from '../tools/index.js';
import { buildDevTools } from '../tools/devTools.js';
import { isToolErrorText, toolError } from '../tools/errors.js';
import {
  isReadOnlyTool,
  isToolAvailableReadOnly,
  isToolCallAllowedReadOnly,
} from './toolAccess.js';

// Registry handlers read only rawArgs (no abortSignal/messages/context), so a
// stub satisfies the execute() signature.
const EXEC_STUB: ToolExecutionOptions<Record<string, unknown>> = {
  toolCallId: 'mcp',
  messages: [],
  context: {},
};

// The slice of an AI-SDK tool() this adapter uses; inputSchema is the bare
// zod-4 object and execute returns a plain string by the registry contract.
interface RegistryTool {
  description?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  inputSchema: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  execute?: (
    args: unknown,
    options: ToolExecutionOptions<Record<string, unknown>>
  ) => Promise<any> | any;
}

export interface RegisterToolsOptions {
  /** The caller is a read-only API key: skip or refuse tools that write. */
  readOnly?: boolean;
}

export interface RegisterRegistryToolsOptions extends RegisterToolsOptions {
  /**
   * The signed-in person, when `userId` is a family member's account. The tools
   * then act as them in the database, so their Family Access grant applies.
   */
  actorUserId?: string;
}

// Registers a name->tool map onto an McpServer, reusing each tool's zod-4 schema
// and execute(). Shared by the registry and dev-tool registration so both wrap
// the plain-string return into MCP { content: [...] } identically.
function registerToolMap(
  mcpServer: McpServer,
  tools: Record<string, RegistryTool>,
  { readOnly = false }: RegisterToolsOptions = {}
): void {
  for (const [name, t] of Object.entries(tools)) {
    // A read-only key only sees tools that read at least something.
    if (readOnly && !isToolAvailableReadOnly(name)) continue;
    mcpServer.registerTool(
      name,
      // registerTool validates args against this flat schema, then execute()
      // re-parses with its strict per-action union — double-validation is fine.
      {
        description: t.description,
        inputSchema: t.inputSchema,
        ...(isReadOnlyTool(name)
          ? { annotations: { readOnlyHint: true } }
          : {}),
      },
      async (args: unknown) => {
        // Tools that mix reads and writes stay listed for a read-only key, so
        // the action is checked per call.
        if (readOnly && !isToolCallAllowedReadOnly(name, args)) {
          const action = (args as { action?: unknown } | undefined)?.action;
          return {
            content: [
              {
                type: 'text' as const,
                text: toolError(
                  'READ_ONLY_API_KEY',
                  `This API key is read-only, so action '${String(action)}' of ${name} is not allowed.`,
                  'Use a read action, or an API key with full access.'
                ),
              },
            ],
            isError: true,
          };
        }
        const out = await t.execute!(args, EXEC_STUB);
        // Registry handlers return plain strings; guard anyway.
        const text = typeof out === 'string' ? out : JSON.stringify(out);
        // Registry failures come back as ERRORS.* strings by contract; flag
        // them so MCP clients can distinguish failures from results instead
        // of parsing prose.
        return {
          content: [{ type: 'text' as const, text }],
          ...(isToolErrorText(text) ? { isError: true } : {}),
        };
      }
    );
  }
}

// Re-publishes the in-process chatbot tool registry as MCP tools, reusing each
// tool's zod-4 schema and execute() so MCP clients and the chatbot share one
// surface with identical output text.
export function registerRegistryTools(
  mcpServer: McpServer,
  userId: string,
  tz: string,
  profile: 'full' | 'core' = 'full',
  { actorUserId, ...options }: RegisterRegistryToolsOptions = {}
): void {
  // providerTuning=false: MCP publishes schemas over JSON-RPC, so the
  // chat-only provider settings (strict flag, Anthropic cache breakpoint)
  // are skipped for a clean provider-independent surface.
  const tools = buildChatbotTools(
    userId,
    tz,
    profile,
    false,
    undefined,
    false,
    actorUserId ? { actorUserId } : undefined
  ) as unknown as Record<string, RegistryTool>;
  registerToolMap(mcpServer, tools, options);
}

// Registers the admin-only dev tools (kept out of buildChatbotTools so the
// chatbot never sees them). The route gates this on DEV_TOOLS_ENABLED + an admin
// caller, so non-admins never get these in tools/list.
export function registerDevTools(
  mcpServer: McpServer,
  userId: string,
  options: RegisterToolsOptions = {}
): void {
  const tools = buildDevTools(userId) as unknown as Record<
    string,
    RegistryTool
  >;
  registerToolMap(mcpServer, tools, options);
}
