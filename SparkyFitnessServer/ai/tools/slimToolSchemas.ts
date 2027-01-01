import { asSchema, jsonSchema, type JSONSchema7, type ToolSet } from 'ai';
import { DAY_INPUT_REGEX, DAY_TIMEZONE_NOTE } from './schemas/common.js';

// Text length limits this long are never a hint the model needs.
const LONG_TEXT = 100;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// The "a blank text means not set" alternative the number fields accept.
const isBlankText = (value: unknown) =>
  isObject(value) && value.type === 'string' && value.pattern === '^\\s*$';

function slimNode(node: Record<string, unknown>, root = false): JSONSchema7 {
  const out: Record<string, unknown> = {};
  let description =
    typeof node.description === 'string'
      ? node.description.replace(DAY_TIMEZONE_NOTE, '').trim()
      : undefined;
  if (node.pattern === DAY_INPUT_REGEX.source) {
    if (!description?.includes('YYYY-MM-DD')) {
      description = `${description ?? ''} (YYYY-MM-DD)`.trim();
    }
  }
  if (description) out.description = description;

  for (const [key, value] of Object.entries(node)) {
    switch (key) {
      case '$schema':
      case 'description':
      case 'minLength':
        break;
      case 'pattern':
        if (!description) out.pattern = value;
        break;
      case 'format':
        if (!/\bUUID\b/i.test(description ?? '')) out.format = value;
        break;
      case 'maxLength':
        if (Number(value) < LONG_TEXT) out.maxLength = value;
        break;
      case 'minimum':
        if (value !== 0) out.minimum = value;
        break;
      case 'maximum':
      case 'exclusiveMaximum':
        if (Number(value) < 2_000_000_000) out[key] = value;
        break;
      case 'additionalProperties':
        if (isObject(value)) {
          if (Object.keys(value).length > 0) out[key] = slimNode(value);
        } else if (root) out[key] = value;
        break;
      case 'properties':
        out[key] = Object.fromEntries(
          Object.entries(value as Record<string, unknown>).map(([name, v]) => [
            name,
            isObject(v) ? slimNode(v) : v,
          ])
        );
        break;
      case 'anyOf': {
        const options = (value as unknown[])
          .filter((option) => !isBlankText(option))
          .map((option) => (isObject(option) ? slimNode(option) : option));
        // One option left: say it directly, keeping this node's description.
        if (options.length === 1 && isObject(options[0])) {
          Object.assign(out, options[0], description && { description });
        } else out.anyOf = options;
        break;
      }
      case 'items':
        out.items = isObject(value) ? slimNode(value) : value;
        break;
      default:
        out[key] = value;
    }
  }
  return out as JSONSchema7;
}

/** The published form of a tool's fields without what only the server needs. */
export const slimJsonSchema = (schema: JSONSchema7): JSONSchema7 =>
  slimNode(schema as Record<string, unknown>, true);

/**
 * Publishes shorter field descriptions for chat. Long length limits, patterns
 * a description covers and the time zone note on each date cost thousands of tokens on every request and
 * tell the model nothing it acts on. Only what the model reads changes: every
 * call is still checked against the full schema.
 */
export function slimToolSchemas(tools: ToolSet): void {
  for (const [name, current] of Object.entries(tools)) {
    // Provider-run tools (web_search) and outside servers' tools are not ours.
    if (!name.startsWith('sparky_') || !current.inputSchema) continue;
    const full = asSchema(current.inputSchema);
    tools[name] = {
      ...current,
      inputSchema: jsonSchema(
        async () => slimJsonSchema(await full.jsonSchema),
        { validate: full.validate }
      ),
    } as typeof current;
  }
}
