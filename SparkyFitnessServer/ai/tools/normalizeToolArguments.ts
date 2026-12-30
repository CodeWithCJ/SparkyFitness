import { manageFoodInput } from './schemas/food.js';

// Models often send null for omitted optional fields. Both SDKs validate
// before execute(), so normalize these the same way in chat and HTTP MCP.
export function normalizeToolArguments(name: string, input: unknown): unknown {
  // Keep unknown top-level fields for the strict food schema. Dropping a
  // misspelled selector like mealType: null would allow a whole-day copy.
  const shape =
    name === 'sparky_manage_food' ? manageFoodInput.shape : undefined;
  const normalized = omitNullFields(input, shape);
  return name === 'sparky_plan_training_week'
    ? keepDroppedDays(input, normalized)
    : normalized;
}

// A dropped lifting day is moves[].to = null, which is a real value there:
// without it the move fails validation and the fewer-days option cannot run.
function keepDroppedDays(input: unknown, normalized: unknown): unknown {
  if (!input || typeof input !== 'object' || !normalized) return normalized;
  const { moves } = input as { moves?: unknown };
  if (!Array.isArray(moves)) return normalized;
  return {
    ...(normalized as Record<string, unknown>),
    moves: moves.map((move: unknown) =>
      move && typeof move === 'object' && (move as { to?: unknown }).to === null
        ? { ...(omitNullFields(move) as object), to: null }
        : omitNullFields(move)
    ),
  };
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
