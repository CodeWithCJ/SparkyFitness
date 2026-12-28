import { manageFoodInput } from './schemas/food.js';

// Models often send null for omitted optional fields. Both SDKs validate
// before execute(), so normalize these the same way in chat and HTTP MCP.
export function normalizeToolArguments(name: string, input: unknown): unknown {
  // Keep unknown top-level fields for the strict food schema. Dropping a
  // misspelled selector like mealType: null would allow a whole-day copy.
  const shape =
    name === 'sparky_manage_food' ? manageFoodInput.shape : undefined;
  return omitNullFields(input, shape);
}

function omitNullFields(value: unknown, shape?: object): unknown {
  if (Array.isArray(value)) return value.map((item) => omitNullFields(item));
  if (!value || typeof value !== 'object') return value;

  const fields: Record<string, unknown> = { ...value };
  for (const [key, item] of Object.entries(fields)) {
    if (shape && !Object.hasOwn(shape, key)) continue;
    if (item === null) delete fields[key];
    else fields[key] = omitNullFields(item);
  }
  return fields;
}
