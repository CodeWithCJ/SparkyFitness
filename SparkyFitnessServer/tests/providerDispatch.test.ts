import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  dispatchAiRequest,
  toStrictJsonSchema,
  type DispatchRequest,
  type JsonSchemaNode,
  type ProviderConfig,
} from '../ai/providerDispatch.js';
import { OutboundUrlBlockedError } from '../utils/outboundUrlPolicy.js';
import { resetLearnedRejections } from '../ai/modelCapabilities.js';
import convert from 'heic-convert';
import sharp from 'sharp';

// Fixed "JPEG" bytes returned by the mocked transcoder. Declared via vi.hoisted
// so the hoisted vi.mock('heic-convert') factory below can reference it.
const { TRANSCODED_JPEG_BYTES } = vi.hoisted(() => ({
  TRANSCODED_JPEG_BYTES: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
}));
const convertMock = vi.mocked(convert);
const TRANSCODED_JPEG_B64 = Buffer.from(TRANSCODED_JPEG_BYTES).toString(
  'base64'
);

// Real magic-byte prefixes for the format sniffer. A JPEG starts FF D8 FF; a
// HEIC file is an ISO-BMFF `ftyp` box (offset 4) whose brand (offset 8) is a
// HEIF brand ('heic' here).
const REAL_JPEG_B64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
]).toString('base64');
const REAL_HEIC_B64 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
]).toString('base64');
// Same HEIC container but with an UPPERCASE 'HEIC' brand, to exercise the
// case-insensitive brand check.
const REAL_HEIC_UPPER_B64 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x48, 0x45, 0x49, 0x43,
]).toString('base64');

// Mock the undici Agent so the Ollama path never constructs a real agent.
// (global.fetch is mocked per-test; the dispatcher option is ignored by it.)
vi.mock('undici', () => {
  // Regular function (not arrow) so it is constructable via `new Agent(...)`.
  const Agent = vi.fn(function () {
    return { destroy: vi.fn() };
  });
  const buildConnector = vi.fn(() => vi.fn());
  // Pass-through, so assertions on the dispatcher still see the Agent.
  const Dispatcher1Wrapper = vi.fn(function (inner: unknown) {
    return inner;
  });
  const EnvHttpProxyAgent = vi.fn(function () {
    return { destroy: vi.fn(), proxied: true };
  });
  return {
    default: { Agent, buildConnector, Dispatcher1Wrapper, EnvHttpProxyAgent },
    EnvHttpProxyAgent,
    Agent,
    buildConnector,
    Dispatcher1Wrapper,
  };
});

// Mock heic-convert so tests don't need real HEIC bytes. Default: succeed,
// returning fixed "JPEG" bytes. Individual tests override with mockRejected* to
// exercise the transcode-failure fallback.
vi.mock('heic-convert', () => ({
  default: vi.fn(async () => TRANSCODED_JPEG_BYTES),
}));

const SCHEMA: JsonSchemaNode = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    nested: {
      type: 'object',
      properties: { x: { type: 'number' } },
      required: ['x'],
    },
  },
  required: ['answer', 'nested'],
  propertyOrdering: ['answer', 'nested'],
  additionalProperties: false,
};

const SAMPLE = { answer: 'hello', nested: { x: 1 } };
const SCHEMA_NAME = 'my_schema';
const IMG = { base64: 'aW1nMQ==', mimeType: 'image/jpeg' };

function makeProvider(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    service_type: 'openai',
    api_key: 'sk-test',
    model_name: 'gpt-4o-mini',
    ...overrides,
  };
}

function baseRequest(
  overrides: Partial<DispatchRequest> = {}
): DispatchRequest {
  return {
    provider: makeProvider(),
    prompt: 'Do the thing.',
    jsonSchema: SCHEMA,
    schemaName: SCHEMA_NAME,
    ...overrides,
  };
}

type FetchMock = ReturnType<typeof vi.fn>;

function mockFetch(
  jsonBody: unknown,
  init: { ok?: boolean; status?: number } = {}
): FetchMock {
  const m = vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    text: async () =>
      typeof jsonBody === 'string' ? jsonBody : JSON.stringify(jsonBody),
    json: async () => jsonBody,
  });
  global.fetch = m as typeof global.fetch;
  return m;
}

function googleBody(payload: unknown) {
  return { candidates: [{ content: { parts: [{ text: payload }] } }] };
}
function openAiBody(payload: unknown, extra: Record<string, unknown> = {}) {
  return {
    choices: [
      { finish_reason: 'stop', message: { content: payload, ...extra } },
    ],
  };
}
// GPT-6 models on OpenAI answer through the Responses API.
function responsesBody(payload: unknown) {
  return {
    status: 'completed',
    output: [
      { type: 'message', content: [{ type: 'output_text', text: payload }] },
    ],
  };
}
// Structured requests use JSON outputs (`output_config.format`), so the payload
// arrives as the text of a `text` block.
function anthropicJsonBody(payload: unknown) {
  return {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  };
}
function ollamaBody(payload: unknown) {
  return { message: { content: payload } };
}

function captured(m: FetchMock): {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
} {
  const call = m.mock.calls[0];
  const init = call[1] as { headers: Record<string, string>; body: string };
  return {
    url: call[0] as string,
    headers: init.headers,
    body: JSON.parse(init.body) as Record<string, unknown>,
  };
}

const originalFetch = global.fetch;
const PRIVATE_NETWORK_POLICY = {
  allowPrivateNetwork: true,
  reason: 'admin' as const,
};
afterEach(() => {
  global.fetch = originalFetch;
});
beforeEach(() => {
  vi.clearAllMocks();
});

describe('dispatchAiRequest — preconditions', () => {
  it('returns unsupported_provider for an unknown service_type', async () => {
    const m = vi.fn();
    global.fetch = m as typeof global.fetch;
    const result = await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'cohere' }) })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('unsupported_provider');
    expect(m).not.toHaveBeenCalled();
  });

  it.each(['openai', 'google', 'anthropic', 'groq', 'opencode_go'])(
    'returns api_key_missing for %s without an api_key',
    async (serviceType) => {
      const m = vi.fn();
      global.fetch = m as typeof global.fetch;
      const result = await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: serviceType,
            api_key: undefined,
          }),
        })
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.category).toBe('api_key_missing');
      expect(m).not.toHaveBeenCalled();
    }
  );

  it('does NOT require an api_key for ollama', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(result.ok).toBe(true);
    expect(m).toHaveBeenCalled();
    // The Agent reaches Node's fetch through the handler-API bridge, not raw.
    const init = m.mock.calls[0][1] as { dispatcher?: unknown };
    const { default: undici } = await import('undici');
    expect(vi.mocked(undici.Dispatcher1Wrapper)).toHaveBeenCalledWith(
      init.dispatcher
    );
  });

  it('blocks localhost custom URLs by default', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
      })
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('private_network_forbidden');
    expect(m).not.toHaveBeenCalled();
  });

  it('maps wrapped connector policy failures to private_network_forbidden', async () => {
    const blocked = new OutboundUrlBlockedError(
      'AI service URL resolves to a private address.'
    );
    const m = vi
      .fn()
      .mockRejectedValue(new TypeError('fetch failed', { cause: blocked }));
    global.fetch = m as typeof global.fetch;

    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'custom',
          custom_url: 'https://llm.example.com/v1',
        }),
      })
    );

    expect(result).toEqual({
      ok: false,
      category: 'private_network_forbidden',
      status: 403,
      detail: blocked.message,
    });
  });

  // Regression: a stored URL fetch could never use (malformed, credentials) is a
  // provider-config failure, not a policy denial — even under a trusted policy it
  // must not masquerade as private_network_forbidden (whose client copy tells the
  // user to ask an admin about private-network access).
  it('reports a shape-invalid custom_url as upstream_error, not private_network_forbidden', async () => {
    const m = vi.fn();
    global.fetch = m as typeof global.fetch;

    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'custom',
          custom_url: 'http://user:pass@llm.example.com/v1',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe('upstream_error');
      expect(result.detail).toContain('credentials');
    }
    expect(m).not.toHaveBeenCalled();
  });

  // Regression: keyless local servers (LM Studio, llama.cpp) must work on the
  // dispatch path the same way they already do on the chat path. Previously a
  // blank key hard-failed here with api_key_missing while chat tolerated it,
  // so chat worked but photo/label-scan/unit-conversion silently failed.
  it.each(['openai_compatible', 'custom'])(
    'does NOT require an api_key for %s and sends a no-key bearer',
    async (serviceType) => {
      const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
      const result = await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: serviceType,
            api_key: undefined,
            custom_url: 'https://example.local/v1',
          }),
        })
      );
      expect(result.ok).toBe(true);
      expect(m).toHaveBeenCalled();
      const { headers } = captured(m);
      expect(headers.Authorization).toBe('Bearer no-key');
    }
  );

  it.each(['ollama', 'openai_compatible', 'custom'])(
    'returns custom_url_missing for %s with a blank custom_url',
    async (serviceType) => {
      const m = vi.fn();
      global.fetch = m as typeof global.fetch;
      const result = await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: serviceType,
            api_key: serviceType === 'ollama' ? undefined : 'sk-test',
            custom_url: '   ',
          }),
        })
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.category).toBe('custom_url_missing');
      expect(m).not.toHaveBeenCalled();
    }
  );

  it('transcodes HEIC to JPEG and dispatches it', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        images: [{ base64: 'aGVsbG8=', mimeType: 'image/heic' }],
      })
    );
    expect(result.ok).toBe(true);
    expect(convertMock).toHaveBeenCalledOnce();
    // The upstream request must carry the re-encoded JPEG, not the HEIC bytes.
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image') as {
      source: { media_type: string; data: string };
    };
    expect(imagePart.source.media_type).toBe('image/jpeg');
    expect(imagePart.source.data).toBe(TRANSCODED_JPEG_B64);
  });

  it('passes a JPEG mislabeled as HEIC straight through without transcoding (sniffs the bytes)', async () => {
    // Android's photo picker hands the app decoded JPEG bytes but labels them
    // image/heic; the server must trust the bytes, not the label.
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        images: [{ base64: REAL_JPEG_B64, mimeType: 'image/heic' }],
      })
    );
    expect(result.ok).toBe(true);
    expect(convertMock).not.toHaveBeenCalled();
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image') as {
      source: { media_type: string; data: string };
    };
    expect(imagePart.source.media_type).toBe('image/jpeg');
    expect(imagePart.source.data).toBe(REAL_JPEG_B64);
  });

  it('transcodes when the bytes are really HEIC even if the client mislabels the mime', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        images: [{ base64: REAL_HEIC_B64, mimeType: 'image/jpeg' }],
      })
    );
    expect(result.ok).toBe(true);
    expect(convertMock).toHaveBeenCalledOnce();
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image') as {
      source: { media_type: string; data: string };
    };
    expect(imagePart.source.media_type).toBe('image/jpeg');
    expect(imagePart.source.data).toBe(TRANSCODED_JPEG_B64);
  });

  it('fails loud (no bypass) when a real HEIC mislabeled as JPEG fails to transcode', async () => {
    // Regression: a genuine HEIC sent as image/jpeg that cannot be decoded must
    // NOT fall through to the provider with its jpeg label; the mime is
    // corrected to the sniffed HEIC so the unsupported_media check catches it.
    convertMock.mockRejectedValueOnce(new Error('decode failed'));
    const m = vi.fn();
    global.fetch = m as typeof global.fetch;
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'anthropic' }),
        images: [{ base64: REAL_HEIC_B64, mimeType: 'image/jpeg' }],
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('unsupported_media');
    expect(m).not.toHaveBeenCalled();
  });

  it('detects HEIC with an uppercase ftyp brand (case-insensitive)', async () => {
    mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        images: [{ base64: REAL_HEIC_UPPER_B64, mimeType: 'image/jpeg' }],
      })
    );
    expect(result.ok).toBe(true);
    expect(convertMock).toHaveBeenCalledOnce();
  });

  it('does not crash on a malformed image entry (non-string base64)', async () => {
    mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        images: [{ base64: 123 as unknown as string, mimeType: 'image/jpeg' }],
      })
    );
    expect(result.ok).toBe(true);
  });

  it('normalizes uppercase/whitespace HEIC mime types before the transcode check', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        images: [{ base64: 'aGVsbG8=', mimeType: '  IMAGE/HEIC  ' }],
      })
    );
    expect(result.ok).toBe(true);
    expect(convertMock).toHaveBeenCalledOnce();
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image') as {
      source: { media_type: string };
    };
    expect(imagePart.source.media_type).toBe('image/jpeg');
  });

  it('does not crash when an image mime type is missing (non-string)', async () => {
    mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        // Untyped external JSON (api-fitness/MCP) can omit mimeType; the
        // normalizer must tolerate it instead of throwing on .trim().
        images: [
          { base64: 'aGVsbG8=', mimeType: undefined as unknown as string },
        ],
      })
    );
    expect(result.ok).toBe(true);
    expect(convertMock).not.toHaveBeenCalled();
  });

  it('falls back to unsupported_media when HEIC transcoding fails', async () => {
    convertMock.mockRejectedValueOnce(new Error('not a valid HEIC file'));
    const m = vi.fn();
    global.fetch = m as typeof global.fetch;
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'anthropic' }),
        images: [{ base64: 'bm90LWhlaWM=', mimeType: 'image/heif' }],
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('unsupported_media');
    // Failed transcode must not ship bytes upstream.
    expect(m).not.toHaveBeenCalled();
  });

  it('also transcodes HEIC for google (we convert uniformly, no provider gate)', async () => {
    const m = mockFetch(googleBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
        images: [{ base64: 'aGVsbG8=', mimeType: 'image/heic' }],
      })
    );
    expect(result.ok).toBe(true);
    expect(convertMock).toHaveBeenCalledOnce();
    // Gemini also receives the re-encoded JPEG, not the original HEIC bytes.
    const { body } = captured(m);
    const parts = (
      body.contents as Array<{ parts: Array<Record<string, unknown>> }>
    )[0].parts;
    const imagePart = parts.find((p) => p.inline_data !== undefined) as {
      inline_data: { mime_type: string; data: string };
    };
    expect(imagePart.inline_data.mime_type).toBe('image/jpeg');
    expect(imagePart.inline_data.data).toBe(TRANSCODED_JPEG_B64);
  });
});

describe('OpenCode Go dispatch', () => {
  it('uses the OpenCode Go chat endpoint and required session header', async () => {
    const m = mockFetch(openAiBody('ready'));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'opencode_go',
          model_name: 'glm-5.3-flash',
        }),
        sessionId: 'stable-conversation-session',
        jsonSchema: undefined,
      })
    );

    expect(result).toMatchObject({ ok: true, text: 'ready' });
    expect(captured(m)).toMatchObject({
      url: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
      headers: {
        Authorization: 'Bearer sk-test',
        'x-opencode-session': 'stable-conversation-session',
      },
      body: { model: 'glm-5.3-flash' },
    });
  });

  it('generates a session header for one-shot requests without a session id', async () => {
    const m = mockFetch(openAiBody('ready'));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'opencode_go' }),
      })
    );

    expect(captured(m).headers['x-opencode-session']).toMatch(
      /^[0-9a-f-]{36}$/
    );
  });
});

describe('dispatchAiRequest — text-only structured request shapes', () => {
  it.each(['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol'])(
    'uses Responses with strict structured output for %s',
    async (model) => {
      const m = mockFetch({
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: JSON.stringify(SAMPLE) }],
          },
        ],
      });
      const result = await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({ model_name: model }),
          temperature: 0,
        })
      );
      const { url, body } = captured(m);
      expect(url).toBe('https://api.openai.com/v1/responses');
      expect(body.reasoning).toEqual({ effort: 'medium' });
      expect(body.temperature).toBeUndefined();
      expect(body.messages).toBeUndefined();
      expect(body.text).toMatchObject({
        format: { type: 'json_schema', name: SCHEMA_NAME, strict: true },
      });
      expect(result).toMatchObject({ ok: true, json: SAMPLE });
    }
  );

  it('classifies filtered Responses output as refused, without accepting partial text', async () => {
    mockFetch({
      status: 'incomplete',
      incomplete_details: { reason: 'content_filter' },
      output_text: JSON.stringify(SAMPLE),
    });
    const result = await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ model_name: 'gpt-6-astra' }) })
    );
    expect(result).toMatchObject({ ok: false, category: 'refused' });
  });
  it('extracts answer JSON without reasoning or provider tool content', async () => {
    mockFetch({
      output: [
        {
          type: 'reasoning',
          text: 'private reasoning',
          content: [{ type: 'reasoning_text', text: 'private analysis' }],
        },
        { type: 'web_search_call', text: 'search metadata' },
        {
          type: 'message',
          role: 'assistant',
          content: [
            { type: 'reasoning_text', text: 'not an answer' },
            { type: 'output_text', text: JSON.stringify(SAMPLE) },
          ],
        },
      ],
    });
    const result = await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ model_name: 'gpt-6-astra' }) })
    );
    expect(result).toMatchObject({
      ok: true,
      json: SAMPLE,
      text: JSON.stringify(SAMPLE),
    });
  });
  it('does not parse partial Responses output as a successful result', async () => {
    mockFetch({
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output_text: JSON.stringify(SAMPLE),
    });
    const result = await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ model_name: 'gpt-6-astra' }) })
    );
    expect(result).toMatchObject({ ok: false, category: 'truncated' });
  });
  it('openai sends strict json_schema with a strict-transformed schema', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(baseRequest());
    const { url, headers, body } = captured(m);
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(headers.Authorization).toBe('Bearer sk-test');
    const rf = body.response_format as {
      type: string;
      json_schema: { name: string; strict: boolean; schema: JsonSchemaNode };
    };
    expect(rf.type).toBe('json_schema');
    expect(rf.json_schema.name).toBe(SCHEMA_NAME);
    expect(rf.json_schema.strict).toBe(true);
    // Strict transform: additionalProperties:false everywhere, propertyOrdering gone.
    expect(rf.json_schema.schema.additionalProperties).toBe(false);
    expect(rf.json_schema.schema.properties?.nested).toMatchObject({
      additionalProperties: false,
    });
    expect(rf.json_schema.schema.propertyOrdering).toBeUndefined();
    // Text-only: content is a plain string, not an array of blocks.
    const messages = body.messages as Array<{ content: unknown }>;
    expect(typeof messages[0].content).toBe('string');
    expect(body.provider).toBeUndefined();
  });

  it('groq mirrors openai strict json_schema but without provider.require_parameters', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'groq' }) })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((body.response_format as { type: string }).type).toBe('json_schema');
    expect(body.provider).toBeUndefined();
  });

  it('xai routes to api.x.ai and mirrors openai strict json_schema without provider.require_parameters', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'xai' }) })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://api.x.ai/v1/chat/completions');
    expect((body.response_format as { type: string }).type).toBe('json_schema');
    expect(body.provider).toBeUndefined();
  });

  it('perplexity routes to api.perplexity.ai/v1/responses and uses strict json_schema', async () => {
    const m = mockFetch({ output_text: JSON.stringify(SAMPLE) });
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'perplexity',
          model_name: 'sonar',
        }),
      })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://api.perplexity.ai/v1/responses');
    expect((body.response_format as { type: string }).type).toBe('json_schema');
    expect(body.input).toBeDefined();
    expect(body.messages).toBeUndefined();
    expect(body.preset).toBe('fast');
    expect(body.model).toBeUndefined();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.json).toEqual(SAMPLE);
    }
  });

  it('perplexity maps custom Anthropic models with model and max_output_tokens', async () => {
    const m = mockFetch({ output_text: JSON.stringify(SAMPLE) });
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'perplexity',
          model_name: 'anthropic/claude-sonnet-4-6',
        }),
      })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://api.perplexity.ai/v1/responses');
    expect(body.model).toBe('anthropic/claude-sonnet-4-6');
    expect(body.preset).toBeUndefined();
    expect(body.max_output_tokens).toBe(4096);
    expect(result.ok).toBe(true);
  });

  it('perplexity formats vision requests with input_image and input_text in Responses schema', async () => {
    const m = mockFetch({ output_text: JSON.stringify(SAMPLE) });
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'perplexity' }),
        images: [{ mimeType: 'image/jpeg', base64: 'abc123xyz' }],
      })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://api.perplexity.ai/v1/responses');
    expect(body.messages).toBeUndefined();
    expect(body.input).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'input_image',
            image_url: 'data:image/jpeg;base64,abc123xyz',
          },
          {
            type: 'input_text',
            text: 'Do the thing.',
          },
        ],
      },
    ]);
    expect(result.ok).toBe(true);
  });

  it('perplexity extracts text from nested Agent API output message content blocks', async () => {
    mockFetch({
      output: [
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: JSON.stringify(SAMPLE),
            },
          ],
        },
      ],
    });
    const result = await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'perplexity' }) })
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.json).toEqual(SAMPLE);
    }
  });

  it('meta routes to api.meta.ai and uses json_object fallback (not strict schema)', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'meta',
          api_key: 'meta-key',
          model_name: 'muse-spark-1.1',
        }),
      })
    );
    const { url, headers, body } = captured(m);
    expect(url).toBe('https://api.meta.ai/v1/chat/completions');
    expect(headers['Authorization']).toBe('Bearer meta-key');
    expect(body.model).toBe('muse-spark-1.1');
    // Muse Spark mandates extended thinking, which Anthropic-style forced
    // tool_choice forbids; kept OUT of STRICT_SCHEMA_PROVIDERS so it uses the
    // json_object fallback with the schema embedded in the prompt instead.
    expect((body.response_format as { type: string }).type).toBe('json_object');
    const messages = body.messages as Array<{ content: string }>;
    expect(messages[0].content).toContain('JSON Schema');
  });

  it('openrouter sends strict json_schema, provider.require_parameters, and attribution headers', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'openrouter' }) })
    );
    const { url, headers, body } = captured(m);
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(headers['HTTP-Referer']).toBe(
      'https://github.com/CodeWithCJ/SparkyFitness'
    );
    expect(headers['X-Title']).toBe('Sparky Fitness');
    expect((body.response_format as { type: string }).type).toBe('json_schema');
    expect(body.provider).toEqual({ require_parameters: true });
  });

  it('mistral mirrors openai strict json_schema but without provider.require_parameters', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'mistral' }) })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://api.mistral.ai/v1/chat/completions');
    expect((body.response_format as { type: string }).type).toBe('json_schema');
    expect(body.provider).toBeUndefined();
    // Strict mode carries the schema; the prompt stays clean.
    const messages = body.messages as Array<{ content: string }>;
    expect(messages[0].content).toBe('Do the thing.');
  });

  it('openai_compatible appends /chat/completions to custom_url and uses strict json_schema', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai_compatible',
          custom_url: 'https://example.local/v1',
        }),
      })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://example.local/v1/chat/completions');
    expect((body.response_format as { type: string }).type).toBe('json_schema');
    const messages = body.messages as Array<{ content: string }>;
    expect(messages[0].content).toBe('Do the thing.');
  });

  it('DeepSeek OpenAI-compatible endpoints use json_object with schema in prompt', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai_compatible',
          custom_url: 'https://api.deepseek.com/v1',
        }),
        images: [IMG],
      })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(body.response_format).toEqual({ type: 'json_object' });
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const textPart = content.find((part) => part.type === 'text') as {
      text: string;
    };
    expect(textPart.text).toContain(JSON.stringify(toStrictJsonSchema(SCHEMA)));
    expect(content.some((part) => part.type === 'image_url')).toBe(true);
  });

  it('does not treat lookalike domains as DeepSeek', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai_compatible',
          custom_url: 'https://api.deepseek.com.evil.example/v1',
        }),
      })
    );
    const { body } = captured(m);
    expect((body.response_format as { type: string }).type).toBe('json_schema');
  });

  it('custom uses the user-supplied URL as-is and strict json_schema', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'custom',
          custom_url: 'https://example.local/api/foo',
        }),
      })
    );
    const { url, body } = captured(m);
    expect(url).toBe('https://example.local/api/foo');
    expect((body.response_format as { type: string }).type).toBe('json_schema');
    const messages = body.messages as Array<{ content: string }>;
    expect(messages[0].content).toBe('Do the thing.');
  });

  it('gemini sends responseMimeType + responseSchema with additionalProperties stripped, propertyOrdering kept', async () => {
    const m = mockFetch(googleBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
      })
    );
    const { url, headers, body } = captured(m);
    expect(url).toContain(
      'https://generativelanguage.googleapis.com/v1beta/models/'
    );
    // Key travels in the header, not the URL.
    expect(url).not.toContain('key=');
    expect(headers['x-goog-api-key']).toBe('gem-key');
    const gc = body.generationConfig as {
      responseMimeType: string;
      responseSchema: JsonSchemaNode;
    };
    expect(gc.responseMimeType).toBe('application/json');
    expect(gc.responseSchema.additionalProperties).toBeUndefined();
    expect(gc.responseSchema.propertyOrdering).toEqual(['answer', 'nested']);
  });

  // Gemini answers 400 INVALID_ARGUMENT to a `type` array (#4779).
  it('gemini rewrites nullable type arrays at every level as nullable: true', async () => {
    const jsonSchema: JsonSchemaNode = {
      type: 'object',
      properties: {
        name: { type: ['string', 'null'] },
        tags: { type: 'array', items: { type: 'string' } },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              section: { type: ['string', 'null'] },
            },
            required: ['text', 'section'],
          },
        },
      },
      required: ['name', 'tags', 'steps'],
    };
    const original = structuredClone(jsonSchema);
    const m = mockFetch(googleBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
        jsonSchema,
      })
    );
    const gc = captured(m).body.generationConfig as {
      responseSchema: JsonSchemaNode;
    };
    expect(gc.responseSchema).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string', nullable: true },
        tags: { type: 'array', items: { type: 'string' } },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              section: { type: 'string', nullable: true },
            },
            required: ['text', 'section'],
          },
        },
      },
      required: ['name', 'tags', 'steps'],
    });
    // The caller's schema is shared with the other providers.
    expect(jsonSchema).toEqual(original);
  });

  // Claude Opus 5.5, Sonnet 5.5 and Fable 5.1 reject a forced `tool_choice`
  // with a 400, so structured requests must not depend on one.
  it('anthropic requests JSON outputs with a strict schema, not a forced tool call', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
      })
    );
    const { url, headers, body } = captured(m);
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers['x-api-key']).toBe('anth-key');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(body.max_tokens).toBeGreaterThanOrEqual(2048);
    expect(body).not.toHaveProperty('tool_choice');
    expect(body).not.toHaveProperty('tools');
    const { format } = body.output_config as {
      format: { type: string; schema: JsonSchemaNode };
    };
    expect(format.type).toBe('json_schema');
    expect(format.schema.additionalProperties).toBe(false);
    expect(format.schema.properties?.nested).toMatchObject({
      additionalProperties: false,
    });
  });

  it('anthropic sends no output_config when no schema is requested', async () => {
    const m = mockFetch({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(SAMPLE) }],
    });
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
      })
    );
    expect(captured(m).body).not.toHaveProperty('output_config');
  });

  it('ollama asks for JSON and carries the schema in the prompt', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    const { url, headers, body } = captured(m);
    expect(url).toBe('http://localhost:11434/api/chat');
    // No key configured, so no Authorization header — one is sent only when
    // the provider has an api_key (Ollama behind an authenticating proxy).
    expect(headers.Authorization).toBeUndefined();
    expect(body.stream).toBe(false);
    // Ollama takes format: 'json' and reads the schema from the prompt.
    expect(body.format).toBe('json');
    expect(body.think).toBe(false);
    const message = (body.messages as { content: string }[])[0];
    expect(message.content).toContain('conforms to this JSON Schema');
  });

  it('ollama disables thinking and requests json format when parseJson is true', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
      })
    );
    const { body } = captured(m);
    expect(body.format).toBe('json');
    expect(body.think).toBe(false);
  });

  it('ollama omits format and think for plain-text requests', async () => {
    const m = mockFetch(ollamaBody('plain text'));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
        jsonSchema: undefined,
        schemaName: undefined,
      })
    );
    const { body } = captured(m);
    expect(body.format).toBeUndefined();
    expect(body.think).toBeUndefined();
  });

  it('ollama sends a bearer token when the provider has an api key', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: 'secret-key',
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(captured(m).headers.Authorization).toBe('Bearer secret-key');
  });
});

describe('dispatchAiRequest — vision request shapes', () => {
  it('gemini sends inline_data parts followed by the prompt text', async () => {
    const m = mockFetch(googleBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
        images: [IMG],
      })
    );
    const { body } = captured(m);
    const parts = (
      body.contents as Array<{ parts: Array<Record<string, unknown>> }>
    )[0].parts;
    const imagePart = parts.find((p) => p.inline_data !== undefined) as {
      inline_data: { mime_type: string; data: string };
    };
    expect(imagePart.inline_data.data).toBe(IMG.base64);
    expect(imagePart.inline_data.mime_type).toBe(IMG.mimeType);
    expect(typeof parts[parts.length - 1].text).toBe('string');
  });

  it('openai sends a data-URI image_url content part', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(baseRequest({ images: [IMG] }));
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image_url') as {
      image_url: { url: string };
    };
    expect(imagePart.image_url.url).toBe(
      `data:${IMG.mimeType};base64,${IMG.base64}`
    );
  });

  it('json_object fallback embeds the schema in the text part alongside images', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'meta',
        }),
        images: [IMG],
      })
    );
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const textPart = content.find((p) => p.type === 'text') as {
      text: string;
    };
    expect(textPart.text).toContain('Do the thing.');
    expect(textPart.text).toContain(JSON.stringify(toStrictJsonSchema(SCHEMA)));
  });

  it('anthropic sends a base64 image source block', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        images: [IMG],
      })
    );
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image') as {
      source: { type: string; media_type: string; data: string };
    };
    expect(imagePart.source.type).toBe('base64');
    expect(imagePart.source.media_type).toBe(IMG.mimeType);
    expect(imagePart.source.data).toBe(IMG.base64);
  });

  it('ollama puts base64 images on the message images[] array', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
        images: [IMG],
      })
    );
    const { body } = captured(m);
    const message = (
      body.messages as Array<{ images?: string[]; content: string }>
    )[0];
    expect(message.images).toEqual([IMG.base64]);
    // The structured-output schema is appended to the prompt for Ollama.
    expect(message.content).toContain('Do the thing.');
  });
});

describe('dispatchAiRequest — extraction & success', () => {
  it('google happy path returns parsed json', async () => {
    mockFetch(googleBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });

  it('openai happy path returns parsed json', async () => {
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(baseRequest());
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });

  it('ollama happy path returns parsed json', async () => {
    mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });

  it('plain-text request (no schema, no parseJson) returns text with json null', async () => {
    mockFetch(openAiBody('just some prose'));
    const result = await dispatchAiRequest(
      baseRequest({ jsonSchema: undefined, schemaName: undefined })
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toBe('just some prose');
      expect(result.json).toBeNull();
    }
  });

  it('parseJson populates json from unstructured text', async () => {
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(
      baseRequest({
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });
});

// Mistral reasoning models return `message.content` as chunks: `thinking`
// chunks first, then the answer in `text` chunks.
describe('dispatchAiRequest — OpenAI-family content chunks', () => {
  const mistral = makeProvider({
    service_type: 'mistral',
    api_key: 'mistral-key',
    model_name: 'mistral-large-latest',
  });
  const thinking = {
    type: 'thinking',
    thinking: [{ type: 'text', text: 'The user wants JSON.' }],
  };

  it('reads the answer from text chunks past thinking chunks', async () => {
    mockFetch(
      openAiBody([thinking, { type: 'text', text: JSON.stringify(SAMPLE) }])
    );
    const result = await dispatchAiRequest(baseRequest({ provider: mistral }));
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });

  it('joins several text chunks', async () => {
    mockFetch(
      openAiBody([
        thinking,
        { type: 'text', text: 'O' },
        { type: 'text', text: 'K' },
      ])
    );
    const result = await dispatchAiRequest(
      baseRequest({
        provider: mistral,
        jsonSchema: undefined,
        schemaName: undefined,
      })
    );
    expect(result).toMatchObject({ ok: true, text: 'OK' });
  });

  it('maps chunks with no answer text → no_content', async () => {
    mockFetch(openAiBody([thinking]));
    const result = await dispatchAiRequest(baseRequest({ provider: mistral }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('no_content');
  });
});

describe('dispatchAiRequest — anthropic JSON output extraction', () => {
  const anthropicReq = (body: unknown) => {
    mockFetch(body);
    return dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
      })
    );
  };

  it('returns the parsed JSON object from the text block', async () => {
    const result = await anthropicReq(anthropicJsonBody(SAMPLE));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.json).toEqual(SAMPLE);
      expect(typeof result.json).toBe('object');
      // text is the stringification of the object payload.
      expect(result.text).toBe(JSON.stringify(SAMPLE));
    }
  });

  // Claude Opus 5+, Sonnet 5+ and Haiku 5.5 think by default, so the answer
  // can follow one or more thinking blocks (empty under display: "omitted").
  it('reads the answer past leading thinking blocks', async () => {
    const result = await anthropicReq({
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', thinking: '', signature: 'sig' },
        { type: 'text', text: JSON.stringify(SAMPLE) },
      ],
    });
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });

  it('maps stop_reason refusal → refused', async () => {
    const result = await anthropicReq({ stop_reason: 'refusal', content: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('refused');
  });

  it('maps stop_reason max_tokens → truncated', async () => {
    const result = await anthropicReq({
      stop_reason: 'max_tokens',
      content: [{ type: 'text', text: '{"answer":"tr' }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('truncated');
  });

  it('maps a response with only thinking and no text → no_content', async () => {
    const result = await anthropicReq({
      stop_reason: 'end_turn',
      content: [{ type: 'thinking', thinking: '', signature: 'sig' }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('no_content');
  });

  it('maps text that is not JSON → parse_error', async () => {
    const result = await anthropicReq({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'I cannot help with that.' }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('parse_error');
  });

  it('extracts plain text when no schema is requested (label-scan style)', async () => {
    mockFetch({ content: [{ type: 'text', text: JSON.stringify(SAMPLE) }] });
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });
});

describe('dispatchAiRequest — error categories', () => {
  it('non-2xx → upstream_error with status', async () => {
    mockFetch('internal error', { ok: false, status: 500 });
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe('upstream_error');
      expect(result.status).toBe(500);
    }
  });

  it('non-JSON success body → upstream_error', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '',
      json: async () => {
        throw new Error('not json');
      },
    }) as typeof global.fetch;
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('upstream_error');
  });

  it.each(['TimeoutError', 'AbortError'])(
    'fetch rejecting with %s → timeout',
    async (errorName) => {
      const err = new Error('aborted');
      err.name = errorName;
      global.fetch = vi.fn().mockRejectedValue(err) as typeof global.fetch;
      const result = await dispatchAiRequest(baseRequest());
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.category).toBe('timeout');
    }
  );

  it('generic fetch rejection → upstream_error', async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(new Error('network down')) as typeof global.fetch;
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('upstream_error');
  });

  it('openai message.refusal → refused', async () => {
    mockFetch(openAiBody('', { refusal: "I can't help with that" }));
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('refused');
  });

  it('openai finish_reason content_filter → refused', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '',
      json: async () => ({
        choices: [
          { finish_reason: 'content_filter', message: { content: '' } },
        ],
      }),
    }) as typeof global.fetch;
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('refused');
  });

  it('openai finish_reason length → truncated', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '',
      json: async () => ({
        choices: [
          { finish_reason: 'length', message: { content: '{"answer":' } },
        ],
      }),
    }) as typeof global.fetch;
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('truncated');
  });

  it('empty content → no_content', async () => {
    mockFetch(openAiBody(''));
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('no_content');
  });

  it('invalid JSON when JSON requested → parse_error', async () => {
    mockFetch(openAiBody('this is not json'));
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('parse_error');
  });
});

describe('dispatchAiRequest — ollama undici timeout handling', () => {
  it.each(['HeadersTimeoutError', 'BodyTimeoutError'])(
    'ollama fetch rejecting with %s → timeout',
    async (errorName) => {
      const err = new Error('ollama timed out');
      err.name = errorName;
      global.fetch = vi.fn().mockRejectedValue(err) as typeof global.fetch;
      const result = await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: 'ollama',
            api_key: undefined,
            custom_url: 'http://localhost:11434',
          }),
          networkPolicy: PRIVATE_NETWORK_POLICY,
        })
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.category).toBe('timeout');
    }
  );

  it('generic ollama fetch rejection → upstream_error', async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(
        new Error('connection refused')
      ) as typeof global.fetch;
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe('upstream_error');
  });
});

describe('dispatchAiRequest — fence stripping', () => {
  it('strips ```json fences before parsing under parseJson', async () => {
    const fenced = `\`\`\`json\n${JSON.stringify(SAMPLE)}\n\`\`\``;
    mockFetch(openAiBody(fenced));
    const result = await dispatchAiRequest(
      baseRequest({
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
    if (result.ok) {
      // text preserves the raw (still-fenced) extracted string.
      expect(result.text).toBe(fenced);
    }
  });

  it('strips <think> and <thought> reasoning blocks before parsing JSON', async () => {
    const reasoningText = `<thought>\nAnalyzing the image details and ingredients...\n</thought>\n\`\`\`json\n${JSON.stringify(SAMPLE)}\n\`\`\``;
    mockFetch(openAiBody(reasoningText));
    const result = await dispatchAiRequest(
      baseRequest({
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });

  it('extracts valid JSON object when conversational commentary surrounds the payload', async () => {
    const conversationalText = `Here is the estimation result:\n${JSON.stringify(SAMPLE)}\nHope this helps!`;
    mockFetch(openAiBody(conversationalText));
    const result = await dispatchAiRequest(
      baseRequest({
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
  });
});

describe('dispatchAiRequest — MIME normalization', () => {
  it("rewrites 'image/jpg' to 'image/jpeg' in the anthropic media_type", async () => {
    const m = mockFetch({
      content: [{ type: 'text', text: JSON.stringify(SAMPLE) }],
    });
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
        images: [{ base64: 'aW1n', mimeType: 'image/jpg' }],
      })
    );
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image') as {
      source: { media_type: string };
    };
    expect(imagePart.source.media_type).toBe('image/jpeg');
  });

  it("rewrites 'image/jpg' to 'image/jpeg' in the openai data-URI", async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        jsonSchema: undefined,
        schemaName: undefined,
        parseJson: true,
        images: [{ base64: 'aW1n', mimeType: 'image/jpg' }],
      })
    );
    const { body } = captured(m);
    const content = (
      body.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0].content;
    const imagePart = content.find((p) => p.type === 'image_url') as {
      image_url: { url: string };
    };
    expect(imagePart.image_url.url).toBe('data:image/jpeg;base64,aW1n');
  });
});

describe('dispatchAiRequest — model defaulting', () => {
  it('uses the user-configured model_name when present', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ model_name: 'gpt-4.1' }) })
    );
    expect(captured(m).body.model).toBe('gpt-4.1');
  });

  it('falls back to the vision default when images are present and model_name is unset', async () => {
    const m = mockFetch(responsesBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ model_name: undefined }),
        images: [IMG],
      })
    );
    // openai vision default, a GPT-6 model, so it goes to Responses
    const { url, body } = captured(m);
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(body.model).toBe('gpt-6-luna');
  });

  it('falls back to the text default when no images and model_name is unset', async () => {
    const m = mockFetch(responsesBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ model_name: undefined }) })
    );
    // openai text default, a GPT-6 model, so it goes to Responses
    const { url, body } = captured(m);
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(body.model).toBe('gpt-6-luna');
  });

  it('ollama vision falls back to gemma4', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          model_name: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
        images: [IMG],
      })
    );
    expect(captured(m).body.model).toBe('gemma4');
  });

  // Shared default: getDefaultModel also feeds normal, food-options, and
  // streaming chat (chatService), so this pins the value where it's consumed.
  it('ollama text falls back to llama3.2', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          model_name: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(captured(m).body.model).toBe('llama3.2');
  });

  it('openrouter text falls back to google/gemini-3.5-flash-lite', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openrouter',
          model_name: undefined,
        }),
      })
    );
    expect(captured(m).body.model).toBe('google/gemini-3.5-flash-lite');
  });

  it('openrouter vision falls back to google/gemini-3.5-flash-lite', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openrouter',
          model_name: undefined,
        }),
        images: [IMG],
      })
    );
    expect(captured(m).body.model).toBe('google/gemini-3.5-flash-lite');
  });
});

describe('dispatchAiRequest — models that reject temperature', () => {
  // The exact body OpenAI returns for gpt-5.6, from issue #2165.
  const REJECTION_BODY = JSON.stringify({
    error: {
      message:
        "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.",
      type: 'invalid_request_error',
      param: 'temperature',
      code: 'unsupported_value',
    },
  });

  function mockSequence(...responses: Array<Record<string, unknown>>) {
    const m = vi.fn();
    for (const r of responses) {
      m.mockResolvedValueOnce({
        ok: r.ok ?? true,
        status: r.status ?? 200,
        text: async () => (typeof r.body === 'string' ? r.body : ''),
        json: async () => r.body,
      });
    }
    global.fetch = m as typeof global.fetch;
    return m;
  }

  function bodyOfCall(m: ReturnType<typeof vi.fn>, i: number) {
    const init = m.mock.calls[i][1] as { body: string };
    return JSON.parse(init.body) as Record<string, unknown>;
  }

  beforeEach(() => {
    resetLearnedRejections();
  });

  // Static gate: no wasted round-trip for a family we already know about.
  it('omits temperature on the first request for a known gpt-5 model', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ model_name: 'gpt-5.6-luna' }),
        temperature: 0,
      })
    );
    expect(result.ok).toBe(true);
    expect(m).toHaveBeenCalledTimes(1);
    expect(captured(m).body.temperature).toBeUndefined();
  });

  it('still sends temperature to a model outside the known families', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(baseRequest({ temperature: 0 }));
    expect(captured(m).body.temperature).toBe(0);
  });

  // Dynamic gate: this is what makes an unknown future model work on first use.
  it('drops temperature and retries once when the provider rejects it', async () => {
    const m = mockSequence(
      { ok: false, status: 400, body: REJECTION_BODY },
      { body: openAiBody(JSON.stringify(SAMPLE)) }
    );
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai_compatible',
          custom_url: 'https://gateway.example.com/v1',
          model_name: 'mystery-1',
        }),
        temperature: 0,
      })
    );
    expect(result.ok).toBe(true);
    expect(m).toHaveBeenCalledTimes(2);
    expect(bodyOfCall(m, 0).temperature).toBe(0);
    expect(bodyOfCall(m, 1).temperature).toBeUndefined();
  });

  it('remembers the rejection so later requests cost no retry', async () => {
    mockSequence(
      { ok: false, status: 400, body: REJECTION_BODY },
      { body: openAiBody(JSON.stringify(SAMPLE)) }
    );
    const req = () =>
      dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: 'openai_compatible',
            custom_url: 'https://gateway.example.com/v1',
            model_name: 'mystery-1',
          }),
          temperature: 0,
        })
      );
    await req();

    const second = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    const result = await req();
    expect(result.ok).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(captured(second).body.temperature).toBeUndefined();
  });

  // Anthropic has no `param` field and words the rejection as a deprecation,
  // so a Claude model outside the static gate must still self-heal.
  it('self-heals on Anthropic\'s "temperature is deprecated" 400', async () => {
    const m = mockSequence(
      {
        ok: false,
        status: 400,
        body: JSON.stringify({
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: '`temperature` is deprecated for this model.',
          },
        }),
      },
      { body: anthropicJsonBody(SAMPLE) }
    );
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
          model_name: 'claude-unreleased-9',
        }),
        temperature: 0,
      })
    );
    expect(result).toMatchObject({ ok: true, json: SAMPLE });
    expect(m).toHaveBeenCalledTimes(2);
    expect(bodyOfCall(m, 0).temperature).toBe(0);
    expect(bodyOfCall(m, 1)).not.toHaveProperty('temperature');
  });

  it('does not retry a 400 that is not a parameter rejection', async () => {
    const body = JSON.stringify({
      error: { message: 'Invalid API key.', code: 'invalid_api_key' },
    });
    const m = mockFetch(body, { ok: false, status: 400 });
    const result = await dispatchAiRequest(baseRequest({ temperature: 0 }));
    expect(result.ok).toBe(false);
    expect(m).toHaveBeenCalledTimes(1);
    if (!result.ok) expect(result.category).toBe('upstream_error');
  });

  it('does not retry when no temperature was sent in the first place', async () => {
    const m = mockFetch(REJECTION_BODY, { ok: false, status: 400 });
    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    expect(m).toHaveBeenCalledTimes(1);
  });

  // A parameter we refuse to drop must fail loudly, but readably.
  it('explains an unsupported parameter instead of dumping raw JSON', async () => {
    const body = JSON.stringify({
      error: {
        message: "Unsupported parameter: 'max_tokens' is not supported.",
        param: 'max_tokens',
        code: 'unsupported_parameter',
      },
    });
    mockFetch(body, { ok: false, status: 400 });
    const result = await dispatchAiRequest(baseRequest({ temperature: 0 }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.detail).toContain("rejected the 'max_tokens' parameter");
    }
  });
});

describe('dispatchAiRequest — temperature', () => {
  // `temperature: 0` is the load-bearing case for every family: a truthy guard
  // instead of `!== undefined` would silently drop it.
  it('openai-family sends temperature 0 in the body', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(baseRequest({ temperature: 0 }));
    expect(captured(m).body.temperature).toBe(0);
  });

  it('openai-family sends a non-zero temperature in the body', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(baseRequest({ temperature: 0.2 }));
    expect(captured(m).body.temperature).toBe(0.2);
  });

  it('openai-family omits temperature when unset', async () => {
    const m = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(baseRequest());
    expect(captured(m).body.temperature).toBeUndefined();
  });

  it('google sends generationConfig.temperature 0 alongside the schema config', async () => {
    const m = mockFetch(googleBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
        temperature: 0,
      })
    );
    const gc = captured(m).body.generationConfig as {
      temperature: number;
      responseMimeType: string;
    };
    expect(gc.temperature).toBe(0);
    expect(gc.responseMimeType).toBe('application/json');
  });

  it('google sends a temperature-only generationConfig without schema/parseJson', async () => {
    const m = mockFetch(googleBody('just some prose'));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
        jsonSchema: undefined,
        schemaName: undefined,
        temperature: 0,
      })
    );
    expect(captured(m).body.generationConfig).toEqual({ temperature: 0 });
  });

  it('google omits generationConfig entirely for plain-text requests without temperature', async () => {
    const m = mockFetch(googleBody('just some prose'));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({ service_type: 'google', api_key: 'gem-key' }),
        jsonSchema: undefined,
        schemaName: undefined,
      })
    );
    expect(captured(m).body.generationConfig).toBeUndefined();
  });

  it('anthropic sends temperature 0 in the body', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
        temperature: 0,
      })
    );
    expect(captured(m).body.temperature).toBe(0);
  });

  it('anthropic omits temperature when unset', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
      })
    );
    expect(captured(m).body.temperature).toBeUndefined();
  });

  it('ollama sends temperature 0 via options', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
        temperature: 0,
      })
    );
    expect(captured(m).body.options).toEqual({ num_ctx: 8192, temperature: 0 });
  });

  it('ollama sends default options when temperature is unset', async () => {
    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(captured(m).body.options).toEqual({ num_ctx: 8192 });
  });
});

describe('dispatchAiRequest — 429 rate-limit retry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries after a 429 and succeeds on the second attempt', async () => {
    let calls = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 429,
          text: async () => 'Rate limit exceeded',
          json: async () => ({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      });
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it('parses "retry in Xs" from the error body and uses it as the sleep delay', async () => {
    let calls = 0;
    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    global.fetch = vi.fn().mockImplementation(() => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 429,
          text: async () => 'Please retry in 11.69562819s',
          json: async () => ({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      });
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    await promise;

    // Math.ceil(11.69562819 * 1000) + 500 = 12196
    const sleepCall = setTimeoutSpy.mock.calls.find(
      ([, ms]) => typeof ms === 'number' && (ms as number) >= 12000
    );
    expect(sleepCall).toBeDefined();
  });

  it('falls back to exponential backoff when no retry hint is in the body', async () => {
    let calls = 0;
    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    global.fetch = vi.fn().mockImplementation(() => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 429,
          text: async () => 'Too Many Requests',
          json: async () => ({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      });
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    await promise;

    // First backoff: INITIAL_BACKOFF_MS * 2^0 = 2000
    const sleepCall = setTimeoutSpy.mock.calls.find(([, ms]) => ms === 2000);
    expect(sleepCall).toBeDefined();
  });

  it('returns upstream_error after exhausting all retries', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => 'Quota exceeded',
      json: async () => ({}),
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe('upstream_error');
      expect(result.status).toBe(429);
    }
    // 1 initial + MAX_FETCH_RETRIES(3) retries = 4 total calls
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      4
    );
  });

  it('retries after a transient 503 service-unavailable response and succeeds', async () => {
    let calls = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 503,
          text: async () =>
            JSON.stringify({
              error: {
                code: 503,
                message: 'This model is currently experiencing high demand.',
                status: 'UNAVAILABLE',
              },
            }),
          json: async () => ({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      });
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it('retries after an Anthropic 529 overloaded response and succeeds', async () => {
    let calls = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 529,
          text: async () => '{"type":"overloaded_error"}',
          json: async () => ({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      });
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it('honors numeric and HTTP-date Retry-After headers on 503 responses', async () => {
    let calls = 0;
    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');
    vi.setSystemTime(new Date('2026-12-23T14:00:00.000Z'));

    global.fetch = vi.fn().mockImplementation(() => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 503,
          headers: new Headers({ 'Retry-After': '5' }),
          text: async () => 'Service Unavailable',
          json: async () => ({}),
        });
      }
      if (calls === 2) {
        return Promise.resolve({
          ok: false,
          status: 503,
          headers: new Headers({
            'Retry-After': 'Wed, 23 Dec 2026 14:00:12 GMT',
          }),
          text: async () => 'Service Unavailable',
          json: async () => ({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      });
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.ok).toBe(true);
    expect(calls).toBe(3);
    expect(setTimeoutSpy.mock.calls.some(([, ms]) => ms === 5_000)).toBe(true);
    expect(setTimeoutSpy.mock.calls.some(([, ms]) => ms === 7_000)).toBe(true);
  });

  it('returns the 503 error immediately without double-reading when retry delay exceeds timeoutMs', async () => {
    const textSpy = vi
      .fn()
      .mockResolvedValueOnce('High demand — retry later')
      .mockRejectedValue(new TypeError('Body has already been read'));

    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers({ 'Retry-After': '120' }),
      text: textSpy,
      json: async () => ({}),
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest({ timeoutMs: 15_000 }));
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe('upstream_error');
      expect(result.status).toBe(503);
      expect(result.detail).toContain('High demand');
    }
    expect(textSpy).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('ignores negative numeric Retry-After headers instead of treating them as past dates', async () => {
    let calls = 0;
    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    global.fetch = vi.fn().mockImplementation(() => {
      calls++;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 503,
          headers: new Headers({ 'Retry-After': '-5' }),
          text: async () => 'Service Unavailable',
          json: async () => ({}),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      });
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(baseRequest());
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result.ok).toBe(true);
    expect(calls).toBe(2);
    expect(setTimeoutSpy.mock.calls.some(([, ms]) => ms === 2_000)).toBe(true);
    expect(setTimeoutSpy.mock.calls.some(([, ms]) => ms === 0)).toBe(false);
  });

  it('aborts a pending 503 retry sleep promptly when the caller signal aborts without double-reading', async () => {
    const controller = new AbortController();
    const textSpy = vi
      .fn()
      .mockResolvedValueOnce('Overloaded')
      .mockRejectedValue(new TypeError('Body has already been read'));

    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers({ 'Retry-After': '30' }),
      text: textSpy,
      json: async () => ({}),
    }) as typeof global.fetch;

    const promise = dispatchAiRequest(
      baseRequest({ signal: controller.signal })
    );
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    const result = await promise;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe('upstream_error');
      expect(result.status).toBe(503);
      expect(result.detail).toContain('Overloaded');
    }
    expect(textSpy).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not retry a 500 internal server error', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'Internal server error',
      json: async () => ({}),
    }) as typeof global.fetch;

    const result = await dispatchAiRequest(baseRequest());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(500);
    }
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('bounds a temperature-rejection self-heal retry to the remaining dispatch deadline', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    let calls = 0;
    global.fetch = vi.fn().mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        vi.advanceTimersByTime(4_000);
        return {
          ok: false,
          status: 400,
          text: async () =>
            JSON.stringify({
              error: {
                message: 'Unsupported value: temperature is not supported',
              },
            }),
          json: async () => ({}),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => openAiBody(JSON.stringify(SAMPLE)),
      };
    }) as typeof global.fetch;

    try {
      const result = await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: 'openai_compatible',
            model_name: 'temp-deadline-model',
            custom_url: 'http://localhost:8080/v1',
          }),
          networkPolicy: PRIVATE_NETWORK_POLICY,
          temperature: 0.4,
          timeoutMs: 10_000,
        })
      );

      expect(result.ok).toBe(true);
      expect(calls).toBe(2);
      expect(timeoutSpy).toHaveBeenNthCalledWith(1, 10_000);
      expect(timeoutSpy).toHaveBeenNthCalledWith(2, 6_000);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});

describe('toStrictJsonSchema', () => {
  it('strictly transforms nested unions, definitions and tuple items while retaining boolean schemas', () => {
    const strict = toStrictJsonSchema({
      type: 'object',
      properties: {
        choice: {
          anyOf: [
            {
              type: 'object',
              properties: { allowed: true },
              propertyOrdering: ['allowed'],
            },
            { type: 'null' },
          ],
        },
        list: {
          type: 'array',
          items: [{ type: ['object', 'null'], properties: {} }, false],
        },
      },
      $defs: { nested: { type: 'object', properties: {} } },
    });
    expect(strict).toMatchObject({
      additionalProperties: false,
      properties: {
        choice: {
          anyOf: [
            { additionalProperties: false, properties: { allowed: true } },
            { type: 'null' },
          ],
        },
        list: { items: [{ additionalProperties: false }, false] },
      },
      $defs: { nested: { additionalProperties: false } },
    });
    expect(JSON.stringify(strict)).not.toContain('propertyOrdering');
  });
  it('adds additionalProperties:false to every object node and strips propertyOrdering', () => {
    const strict = toStrictJsonSchema(SCHEMA);
    expect(strict.additionalProperties).toBe(false);
    expect(strict.properties?.nested).toMatchObject({
      additionalProperties: false,
    });
    expect(strict.propertyOrdering).toBeUndefined();
  });

  it('does not mutate the source schema', () => {
    const before = JSON.stringify(SCHEMA);
    toStrictJsonSchema(SCHEMA);
    expect(JSON.stringify(SCHEMA)).toBe(before);
  });
});

describe('anthropic max_tokens headroom', () => {
  // On Claude Opus 5+, Sonnet 5+ and Haiku 5.5, omitting `thinking` runs
  // adaptive thinking by default and max_tokens caps thinking *and* the
  // visible response together. The old 2048 ceiling left the structured
  // response at risk of being truncated, surfacing as stop_reason 'max_tokens'.
  it('requests enough tokens to survive adaptive thinking plus the response', async () => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
        }),
      })
    );
    expect(result.ok).toBe(true);
    const { body } = captured(m);
    expect(body.max_tokens).toBe(8192);
  });
});

describe('anthropic temperature compatibility', () => {
  // Claude Opus 4.7+ reject `temperature` with a 400; Sonnet 5+ and Haiku 5.5
  // reject non-default values. Forwarding it fails the request outright.
  it.each([
    'claude-opus-5',
    'claude-opus-5-5',
    'claude-opus-4-8',
    'claude-sonnet-5',
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
  ])('omits temperature for %s', async (model) => {
    const m = mockFetch(anthropicJsonBody(SAMPLE));
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'anthropic',
          api_key: 'anth-key',
          model_name: model,
        }),
        temperature: 0.7,
      })
    );
    expect(result.ok).toBe(true);
    expect(captured(m).body).not.toHaveProperty('temperature');
  });

  it.each(['claude-sonnet-4-6', 'claude-haiku-4-5'])(
    'still sends temperature for %s',
    async (model) => {
      const m = mockFetch(anthropicJsonBody(SAMPLE));
      await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: 'anthropic',
            api_key: 'anth-key',
            model_name: model,
          }),
          temperature: 0.7,
        })
      );
      expect(captured(m).body.temperature).toBe(0.7);
    }
  );
});

describe('JSON extraction with multiple balanced candidates', () => {
  it('extracts the intended JSON result when preceded by commentary objects', async () => {
    mockFetch({
      choices: [
        {
          message: {
            content:
              'Note: {"field":"x"}. Result: {"answer":"ok","nested":{"x":2}}',
          },
        },
      ],
    });
    const result = await dispatchAiRequest(
      baseRequest({
        parseJson: true,
      })
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.json).toEqual({ answer: 'ok', nested: { x: 2 } });
    }
  });
});

describe('dispatchAiRequest — default request timeout', () => {
  // Self-hosted runtimes pay a model cold start on the first request, so any
  // service type that carries its own URL gets the long default, not just
  // Ollama. Cloud providers keep the short one.
  let timeoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
  });

  afterEach(() => {
    timeoutSpy.mockRestore();
  });

  it.each([
    ['openai_compatible', 300_000],
    ['custom', 300_000],
    ['openai', 90_000],
  ])('%s defaults to %sms', async (serviceType, expected) => {
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: serviceType,
          custom_url: 'http://localhost:8080/v1',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(expected);
  });

  it('an explicit timeoutMs still wins over the defaults', async () => {
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai_compatible',
          custom_url: 'http://localhost:8080/v1',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
        timeoutMs: 1_000,
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(1_000);
  });

  it("the service's own request timeout replaces the default", async () => {
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai',
          request_timeout_seconds: 600,
        }),
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(600_000);
  });

  it('gives a cloud request past 300 s its own dispatcher, and only then', async () => {
    const fetchMock = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai',
          request_timeout_seconds: 600,
        }),
      })
    );
    expect(fetchMock.mock.calls[0]![1]).toHaveProperty('dispatcher');

    fetchMock.mockClear();
    await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'openai' }) })
    );
    expect(fetchMock.mock.calls[0]![1]).not.toHaveProperty('dispatcher');
  });

  it('uses a proxy-aware dispatcher when the server routes through a proxy', async () => {
    vi.stubEnv('HTTPS_PROXY', 'http://proxy.example.test:3128');
    try {
      const fetchMock = mockFetch(openAiBody(JSON.stringify(SAMPLE)));
      await dispatchAiRequest(
        baseRequest({
          provider: makeProvider({
            service_type: 'openai',
            request_timeout_seconds: 600,
          }),
        })
      );
      expect(fetchMock.mock.calls[0]![1]).toMatchObject({
        dispatcher: { proxied: true },
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reports a deadline reached while reading the answer as a timeout', async () => {
    const aborted = Object.assign(new Error('aborted'), {
      name: 'TimeoutError',
    });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw aborted;
      },
    }) as typeof global.fetch;

    const result = await dispatchAiRequest(
      baseRequest({ provider: makeProvider({ service_type: 'openai' }) })
    );
    expect(result).toMatchObject({ ok: false, category: 'timeout' });
  });

  it('bounds the whole Ollama request, not only its waits', async () => {
    const fetchMock = mockFetch({ message: { content: '{}' } });
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          custom_url: 'http://localhost:11434',
          request_timeout_seconds: 45,
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(45_000);
    expect(fetchMock.mock.calls[0]![1]).toHaveProperty('signal');
  });

  it('a call-level timeoutMs still wins over the service timeout', async () => {
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai',
          request_timeout_seconds: 600,
        }),
        timeoutMs: 2_000,
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(2_000);
  });

  it('maxTimeoutMs caps a longer service timeout without extending a shorter one or the default', async () => {
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai',
          request_timeout_seconds: 600,
        }),
        maxTimeoutMs: 60_000,
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(60_000);

    timeoutSpy.mockClear();
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai',
          request_timeout_seconds: 30,
        }),
        maxTimeoutMs: 120_000,
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(30_000);

    timeoutSpy.mockClear();
    mockFetch(openAiBody(JSON.stringify(SAMPLE)));
    await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai',
        }),
        maxTimeoutMs: 120_000,
      })
    );
    expect(timeoutSpy).toHaveBeenCalledWith(90_000);
  });
});

describe('dispatchAiRequest — Perplexity 403 deprecation handling', () => {
  it('translates Sonar chat completions deprecation 403 into a user-friendly message', async () => {
    mockFetch(
      {
        error: {
          message:
            'Sonar is now the Agent API. Use /v1/responses instead of /v1/sonar. Migrate here: https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/overview',
          type: 'chat_completions_not_available',
          code: 403,
        },
      },
      { ok: false, status: 403 }
    );
    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'openai_compatible',
          custom_url: 'https://api.perplexity.ai',
          model_name: 'sonar-pro',
        }),
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe('upstream_error');
      expect(result.status).toBe(403);
      expect(result.detail).toContain(
        'Perplexity has retired the OpenAI-compatible Chat Completions API'
      );
      expect(result.detail).toContain('Use OpenRouter with a Perplexity model');
    }
  });
});

describe('dispatchAiRequest — image downscaling & oversized image handling', () => {
  it('automatically downscales an oversized image before dispatching to provider', async () => {
    const hugeJpeg = await sharp({
      create: {
        width: 3000,
        height: 2000,
        channels: 3,
        background: { r: 100, g: 150, b: 200 },
      },
    })
      .jpeg()
      .toBuffer();

    const m = mockFetch({
      choices: [{ message: { content: '{"ok": true}' } }],
    });

    const result = await dispatchAiRequest(
      baseRequest({
        images: [
          { base64: hugeJpeg.toString('base64'), mimeType: 'image/jpeg' },
        ],
      })
    );

    expect(result.ok).toBe(true);
    const sentBody = captured(m).body as {
      messages: Array<{
        content: Array<{ type: string; image_url?: { url: string } }>;
      }>;
    };
    const imageUrl = sentBody.messages[0].content[0].image_url?.url;
    expect(imageUrl).toBeDefined();
    const sentBase64 = imageUrl!.replace(/^data:image\/jpeg;base64,/, '');
    const sentBuffer = Buffer.from(sentBase64, 'base64');
    const sentMeta = await sharp(sentBuffer).metadata();
    expect(sentMeta.width).toBe(2048);
    expect(sentMeta.height).toBe(1365);
  });

  it('downscales images to 1280px for ollama to fit consumer GPU VRAM', async () => {
    const hugeJpeg = await sharp({
      create: {
        width: 3000,
        height: 2000,
        channels: 3,
        background: { r: 100, g: 150, b: 200 },
      },
    })
      .jpeg()
      .toBuffer();

    const m = mockFetch(ollamaBody(JSON.stringify(SAMPLE)));

    const result = await dispatchAiRequest(
      baseRequest({
        provider: makeProvider({
          service_type: 'ollama',
          api_key: undefined,
          custom_url: 'http://localhost:11434',
        }),
        networkPolicy: PRIVATE_NETWORK_POLICY,
        images: [
          { base64: hugeJpeg.toString('base64'), mimeType: 'image/jpeg' },
        ],
      })
    );

    expect(result.ok).toBe(true);
    const sentBody = captured(m).body as {
      messages: Array<{ images?: string[] }>;
    };
    const sentBase64 = sentBody.messages[0].images?.[0];
    expect(sentBase64).toBeDefined();
    const sentBuffer = Buffer.from(sentBase64!, 'base64');
    const sentMeta = await sharp(sentBuffer).metadata();
    expect(sentMeta.width).toBe(1280);
    expect(sentMeta.height).toBe(853);
  });

  it('translates OpenAI 400 patch-limit rejection into image_too_large category', async () => {
    mockFetch(
      {
        error: {
          message:
            'The image you provided requires 48960 patches after processing, exceeding the limit of 30000. Please resize the image and try again.',
          type: 'invalid_request_error',
          param: 'messages',
          code: 'invalid_value',
        },
      },
      { ok: false, status: 400 }
    );

    const result = await dispatchAiRequest(
      baseRequest({
        images: [{ base64: 'abc', mimeType: 'image/jpeg' }],
      })
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.category).toBe('image_too_large');
      expect(result.detail).toBe(
        'The image is too large for AI analysis. Please try another photo.'
      );
    }
  });
});
