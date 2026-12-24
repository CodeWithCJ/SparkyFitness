import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolExecutionOptions } from 'ai';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  registerDevTools,
  registerRegistryTools,
} from '../ai/mcp/mcpAdapter.js';

type Options = ToolExecutionOptions<Record<string, unknown>>;
const execute = vi.fn<(_args: unknown, options: Options) => Promise<string>>();
const probe = { inputSchema: z.object({}), execute };

vi.mock('../ai/tools/index.js', () => ({
  buildChatbotTools: () => ({ registry_probe: probe }),
}));
vi.mock('../ai/tools/devTools.js', () => ({
  buildDevTools: () => ({ dev_probe: probe }),
}));

it('isolates execution options across sequential and concurrent MCP calls', async () => {
  const server = new McpServer({ name: 'server', version: '1.0.0' });
  const client = new Client({ name: 'client', version: '1.0.0' });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  registerRegistryTools(server, 'user', 'UTC');
  registerDevTools(server, 'user');

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = async (name: string) => {
      const result = await client.callTool({ name, arguments: {} });
      expect(result.content).toEqual([{ type: 'text', text: 'ok' }]);
    };
    execute.mockResolvedValue('ok');
    await call('registry_probe');

    // Keep the next registry call open until the dev tool has also entered execute.
    let release!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    execute.mockReturnValueOnce(pending);
    const inFlight = call('registry_probe');
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    await call('dev_probe');
    release('ok');
    await inFlight;

    const calls = execute.mock.calls.map(([, options]) => options);
    expect(calls).toHaveLength(3);
    for (const options of calls) {
      expect(options.toolCallId).toEqual(expect.any(String));
      expect(options.toolCallId).not.toBe('');
      expect(options.messages).toEqual([]);
      expect(options.context).toEqual({});
    }
    expect(new Set(calls).size).toBe(3);
    expect(new Set(calls.map((o) => o.toolCallId)).size).toBe(3);
    expect(new Set(calls.map((o) => o.messages)).size).toBe(3);
    expect(new Set(calls.map((o) => o.context)).size).toBe(3);
  } finally {
    await client.close();
    await server.close();
  }
});
