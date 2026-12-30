import { describe, expect, it, vi } from 'vitest';
import { asSchema, tool, type JSONSchema7, type ToolSet } from 'ai';
import { z } from 'zod';
import { buildChatToolSurface } from '../ai/tools/index.js';
import { slimToolSchemas } from '../ai/tools/slimToolSchemas.js';
import { dateSchema, withDayNote } from '../ai/tools/schemas/common.js';

const jsonOf = async (t: { inputSchema?: unknown }) =>
  (await asSchema(t.inputSchema as Parameters<typeof asSchema>[0])
    .jsonSchema) as JSONSchema7;

describe('slimToolSchemas', () => {
  it('keeps every field, choice and required mark of every chat tool', async () => {
    const { tools } = buildChatToolSurface('slim', 'UTC');
    const slim: ToolSet = { ...tools };
    slimToolSchemas(slim);
    for (const name of Object.keys(tools)) {
      const before = await jsonOf(tools[name]);
      const after = await jsonOf(slim[name]);
      const fields = Object.entries(before.properties ?? {});
      expect(Object.keys(after.properties ?? {}), name).toEqual(
        fields.map(([key]) => key)
      );
      expect(after.required, name).toEqual(before.required);
      for (const [key, value] of fields) {
        const was = value as JSONSchema7;
        const now = after.properties?.[key] as JSONSchema7;
        expect(now.enum, `${name}.${key}`).toEqual(was.enum);
        if (was.description) {
          expect(now.description, `${name}.${key}`).toBeTruthy();
        }
      }
    }
  });

  it('drops what only the server checks, and still says how to write a date', async () => {
    const tools: ToolSet = {
      sparky_x: tool({
        inputSchema: z.object({
          day: dateSchema.optional().describe(withDayNote('Target date')),
          count: z.number().min(0).max(10),
        }),
        execute: async () => 'ok',
      }),
    };
    slimToolSchemas(tools);
    expect((await jsonOf(tools.sparky_x)).properties).toEqual({
      day: { type: 'string', description: 'Target date. (YYYY-MM-DD)' },
      count: { type: 'number', maximum: 10 },
    });
  });

  it('still checks calls against the full schema', async () => {
    const { tools } = buildChatToolSurface('slim', 'UTC');
    const slim: ToolSet = { ...tools };
    slimToolSchemas(slim);
    const { validate } = asSchema(slim.sparky_manage_food.inputSchema);
    const check = async (input: unknown) => (await validate!(input)).success;
    expect(await check({ action: 'log_water', amount_ml: 200 })).toBe(true);
    expect(await check({ action: 'log_water', amount_ml: -1 })).toBe(false);
    expect(await check({ action: 'log_water', nonsense: 1 })).toBe(false);
    // Blank optional fields are still cleaned before the check.
    expect(
      await check({ action: 'log_water', amount_ml: 200, food_id: null })
    ).toBe(true);
  });

  it('leaves other servers and provider tools alone', () => {
    const outside = tool({
      inputSchema: z.object({ a: z.string().min(3) }),
      execute: vi.fn(),
    });
    const tools: ToolSet = { mcp_x: outside, web_search: outside };
    slimToolSchemas(tools);
    expect(tools.mcp_x).toBe(outside);
    expect(tools.web_search).toBe(outside);
  });
});
