import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildChatbotTools, buildChatToolSurface } from '../ai/tools/index.js';
import {
  CORE_EXERCISE_ACTIONS,
  CORE_FOOD_ACTIONS,
} from '../ai/tools/coreToolSchemas.js';
import { manageFoodSchema } from '../ai/tools/schemas/food.js';
import { manageExerciseSchema } from '../ai/tools/schemas/exercise.js';

const published = (t: { description?: unknown; inputSchema: unknown }) =>
  JSON.stringify(z.toJSONSchema(t.inputSchema as z.ZodType, { io: 'input' })) +
  String(t.description);

const cases = [
  ['sparky_manage_food', CORE_FOOD_ACTIONS, manageFoodSchema],
  ['sparky_manage_exercise', CORE_EXERCISE_ACTIONS, manageExerciseSchema],
] as const;

describe.each(cases)('core version of %s', (name, actions, fullSchema) => {
  const surface = buildChatToolSurface('core-size', 'UTC');
  const full = surface.fullVersions[name];
  const everyday = surface.tools[name];
  const core = buildChatToolSurface('core-size', 'UTC', undefined, 'core')
    .tools[name];

  it('is less than half the size of the full one', () => {
    expect(published(core).length).toBeLessThan(published(full).length / 2);
  });

  it('starts the full profile on a short version that says how to get more', () => {
    expect(published(everyday).length).toBeLessThan(
      published(full).length * 0.65
    );
    for (const action of actions) {
      expect(everyday.description).toContain(action);
    }
    expect(everyday.description).toContain('sparky_enable_tools');
  });

  it('offers only real actions and describes each one', () => {
    const real = fullSchema.options.map((o) => o.shape.action.value as string);
    for (const action of actions) {
      expect(real).toContain(action);
      expect(core.description).toContain(action);
    }
  });

  it('publishes every field its actions require, and says it is required', () => {
    const json = z.toJSONSchema(core.inputSchema as z.ZodType, {
      io: 'input',
    });
    const fields = Object.keys(json.properties ?? {});
    expect(fields[0]).toBe('action');
    for (const option of fullSchema.options) {
      if (!(actions as readonly string[]).includes(option.shape.action.value))
        continue;
      // The text between the action's name and the end of its line.
      const signature =
        String(core.description)
          .split(`${option.shape.action.value}(`)[1]
          ?.split('\n')[0]
          .split(/[^a-z_?]+/) ?? [];
      for (const [field, schema] of Object.entries(option.shape)) {
        if (field === 'action') continue;
        if ((schema as z.ZodType).safeParse(undefined).success) continue;
        const label = `${option.shape.action.value}.${field}`;
        expect(fields, label).toContain(field);
        // Never called optional ("field?") when the handler requires it.
        expect(
          signature.some((word) => word === field),
          label
        ).toBe(true);
      }
    }
  });

  it('is used by both chat paths but not by MCP', () => {
    const manual = buildChatbotTools('core-size', 'UTC', 'core', true);
    const mcp = buildChatbotTools('core-size', 'UTC', 'core', false);
    expect(manual[name].description).toBe(core.description);
    expect(mcp[name].description).toBe(full.description);
  });
});

it('still refuses an unknown food field in the core version', () => {
  const { tools } = buildChatToolSurface('core-size', 'UTC', undefined, 'core');
  const schema = tools.sparky_manage_food.inputSchema as z.ZodType;
  expect(
    schema.safeParse({ action: 'copy_from_yesterday', mealType: 'lunch' })
      .success
  ).toBe(false);
});

it('takes every nutrient a label can give in the everyday version', () => {
  const shape = createFoodFields();
  const { tools } = buildChatToolSurface('core-size', 'UTC');
  const json = z.toJSONSchema(
    tools.sparky_manage_food.inputSchema as z.ZodType,
    { io: 'input' }
  );
  expect(Object.keys(json.properties ?? {})).toEqual(
    expect.arrayContaining(shape)
  );
});

function createFoodFields(): string[] {
  const option = manageFoodSchema.options.find(
    (o) => o.shape.action.value === 'create_food'
  );
  return Object.keys(option!.shape);
}

it('keeps the place and the score of a workout logged with the short version', () => {
  const input = buildChatToolSurface('core-size', 'UTC', undefined, 'core')
    .tools.sparky_manage_exercise.inputSchema as z.ZodType;
  const call = {
    action: 'log_workout_preset',
    preset_name: 'Fran',
    entry_date: '2026-12-30',
    location: 'Home gym',
    wod_score: { score_type: 'time', elapsed_seconds: 300 },
  };
  expect(input.parse(call)).toMatchObject(call);
  expect(manageExerciseSchema.safeParse(input.parse(call)).success).toBe(true);
});
