import undici from 'undici';
import { randomUUID } from 'node:crypto';
import {
  isGpt6Model,
  requiresApiKey,
  requiresCustomUrl,
} from '@workspace/shared';
import convert from 'heic-convert';
import sharp from 'sharp';
import { log } from '../config/logging.js';
import {
  getDefaultModel,
  getDefaultVisionModel,
  getOpenAiCompatibleBaseUrl,
  getPerplexityPreset,
  OPENCODE_GO_USER_AGENT,
  OPENROUTER_APP_HEADERS,
} from './config.js';
import {
  createGuardedDispatcher,
  createGuardedFetch,
  createGuardedFetchWithWait,
  forNativeFetch,
  assertOutboundUrlShapeAndLiteralAllowed,
  getOutboundUrlBlockedError,
  OutboundUrlShapeError,
  PUBLIC_ONLY_AI_NETWORK_POLICY,
  requiresUserSuppliedAiUrl,
  type AiNetworkPolicy,
} from '../utils/outboundUrlPolicy.js';
import {
  describeRejectedParam,
  detectRejectedParam,
  recordRejectedParam,
  supportsTemperature,
} from './modelCapabilities.js';

const { Agent, EnvHttpProxyAgent } = undici;

/**
 * Shared AI provider-dispatch helper.
 *
 * This is the single place transport-level provider logic lives: the
 * provider->URL ladder, per-provider auth headers, request bodies, the
 * structured-output strategy, per-provider response extraction, and JSON
 * handling. It takes an already-resolved provider config (callers fetch the
 * setting via `chatRepository` and pass it in) and never touches the DB.
 */

export interface ProviderConfig {
  service_type: string;
  api_key?: string;
  model_name?: string;
  custom_url?: string;
  reasoning_effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /**
   * The service's own request timeout (30 to 1800 s), set by its owner for a
   * slow model. Unset uses the defaults below. A call's explicit `timeoutMs`
   * still wins.
   */
  request_timeout_seconds?: number;
}

export interface DispatchImage {
  base64: string;
  mimeType: string;
}

/** A minimal JSON Schema node. */
export interface JsonSchemaNode {
  type?: string | string[];
  properties?: Record<string, JsonSchemaNode | boolean>;
  required?: string[];
  items?: JsonSchemaNode | boolean | (JsonSchemaNode | boolean)[];
  additionalProperties?: boolean | JsonSchemaNode;
  propertyOrdering?: string[];
  [k: string]: unknown;
}

export interface DispatchRequest {
  provider: ProviderConfig;
  networkPolicy?: AiNetworkPolicy;
  prompt: string;
  /** Presence => vision; selects `getDefaultVisionModel` when `model_name` unset. */
  images?: DispatchImage[];
  /** Presence => structured output requested. */
  jsonSchema?: JsonSchemaNode;
  /** OpenAI `json_schema` name. */
  schemaName?: string;
  /** Unstructured-but-JSON callers (label scan): populate `json` without a schema. */
  parseJson?: boolean;
  /** Forwarded to every provider family; omitted from the request body when unset. */
  temperature?: number;
  /** Default 90_000; 300_000 for custom-URL services (ollama, openai_compatible, custom). */
  timeoutMs?: number;
  /** Optional upper bound on the resolved timeout; caps provider/default timeouts without extending them. */
  maxTimeoutMs?: number;
  /** Optional caller abort signal (e.g. server shutdown) to cancel in-flight fetches and retry waits. */
  signal?: AbortSignal;
  /** Stable conversation identifier for providers that require session affinity. */
  sessionId?: string;
}

export type DispatchErrorCategory =
  | 'unsupported_provider' // helper has no builder for this service_type (NOT a provider failure)
  | 'api_key_missing' // key required (all but ollama) but absent
  | 'custom_url_missing' // ollama/openai_compatible/custom require custom_url but it's absent/blank
  | 'private_network_forbidden' // custom URL resolved to a blocked internal/private address
  | 'unsupported_media' // e.g. HEIC sent to a provider that rejects it
  | 'image_too_large' // image resolution/patches/dimensions exceeded provider limits
  | 'timeout'
  | 'upstream_error' // non-2xx, network failure, non-JSON body
  | 'refused' // explicit provider refusal / safety block
  | 'truncated' // length / max_tokens
  | 'no_content' // empty/blocked response
  | 'parse_error'; // invalid JSON when JSON was requested

export type DispatchResult =
  | { ok: true; text: string; json: unknown | null }
  | {
      ok: false;
      category: DispatchErrorCategory;
      status?: number;
      detail: string;
    };

const DEFAULT_TIMEOUT_MS = 90_000;
/** What undici waits for response headers and body chunks unless told otherwise. */
const UNDICI_DEFAULT_WAIT_MS = 300_000;
// Ollama and models using a custom URL are nearly always local, where the first
// request often triggers a cold start: loading a multi-billion-parameter model
// can take minutes on modest hardware, before inference begins. 120s was short
// enough to fail that load outright. Matches CHAT_REQUEST_TIMEOUT_MS in
// chatService.ts, so the dispatch path is no longer the stricter of the two.
const LOCAL_MODEL_TIMEOUT_MS = 5 * 60_000;
// Ask Ollama to hold the model in memory well past its 5-minute default, so
// only the first request in a session pays the cold start rather than every
// request that follows a short pause.
const OLLAMA_KEEP_ALIVE = '30m';
// On Claude Opus 5+, Sonnet 5+ and Haiku 5.5, omitting the `thinking`
// parameter runs adaptive thinking by default, and max_tokens caps thinking
// *and* the visible response together. At 2048, reasoning could consume the
// budget and truncate the structured response, surfacing as stop_reason
// 'max_tokens'. 2048 was also tight for a structured nutrition payload even
// without thinking. Every Claude model in the catalog supports 8192 output
// tokens, so it is a safe floor across the board.
const ANTHROPIC_MAX_TOKENS = 8192;
const ANTHROPIC_VERSION = '2023-06-01';

const DEFAULT_SCHEMA_NAME = 'structured_output';
const MAX_DETAIL_BODY_CHARS = 500;

const MAX_FETCH_RETRIES = 3;
const INITIAL_BACKOFF_MS = 2_000;
const MIN_RETRY_HEADROOM_MS = 1_000;
// Transient overload/rate-limit statuses that providers ask clients to retry:
// 429 rate limit, 503 service unavailable (e.g. Gemini high-demand spikes),
// and 529 overloaded (Anthropic).
const RETRYABLE_HTTP_STATUSES = new Set([429, 503, 529]);

function sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function requestSignal(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

// Standard HTTP Retry-After header: delta-seconds or HTTP-date.
function parseRetryAfterHeaderMs(
  header: string | null | undefined,
  nowMs: number
): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    const ms = Math.ceil(seconds * 1000);
    return Number.isFinite(ms) ? ms : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }
  return null;
}

// Gemini embeds the wait time in the error body: "Please retry in 11.69562819s"
function parseRetryAfterMs(body: string): number | null {
  const match = body.match(/retry in (\d+(?:\.\d+)?)s/i);
  if (match) {
    const ms = Math.ceil(parseFloat(match[1]) * 1000) + 500;
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

type ProviderFamily = 'google' | 'openai' | 'anthropic' | 'ollama';

// iPhones default to HEIC/HEIF, and provider support for it is inconsistent and
// shifts as providers and models change. Rather than track which providers
// accept it, we transcode HEIC/HEIF to JPEG for every provider (see
// normalizeImagesForDispatch), which they all accept, so uploads "just work"
// regardless of provider or client; only if transcoding fails do we surface
// `unsupported_media` rather than an opaque provider 502. This set is the
// fallback signal when byte-sniffing can't identify an image (see
// normalizeImagesForDispatch); the primary HEIC decision is made from the bytes.
const HEIC_MIME_TYPES = new Set(['image/heic', 'image/heif']);

// OpenAI-family providers that support strict `response_format.json_schema`.
// Modern compatible servers (LM Studio, vLLM, Ollama via /v1, OpenAI, Mistral, Groq, etc.)
// require or prefer json_schema for structured outputs.
const STRICT_SCHEMA_PROVIDERS = new Set([
  'openai',
  'openai_compatible',
  'custom',
  'mistral',
  'groq',
  'openrouter',
  'xai',
  'perplexity',
  'opencode_go',
]);

function providerFamily(serviceType: string): ProviderFamily | null {
  switch (serviceType) {
    case 'google':
      return 'google';
    case 'openai':
    case 'opencode_go':
    case 'openai_compatible':
    case 'mistral':
    case 'groq':
    case 'openrouter':
    case 'xai':
    case 'perplexity':
    case 'meta': // Muse Spark's OpenAI-compatible endpoint; see openAiFamilyUrl.
    case 'custom':
      return 'openai';
    case 'anthropic':
      return 'anthropic';
    case 'ollama':
      return 'ollama';
    default:
      return null;
  }
}

// Local / self-hosted server types (LM Studio, llama.cpp, Ollama) commonly run
// without an API key, so a blank key must not hard-fail them. The rule lives in
// shared so the web and mobile forms agree with the dispatcher.
export { requiresApiKey };

// Canonicalize an image MIME type before it drives any downstream decision.
// MIME types are case-insensitive and may carry stray whitespace (RFC 2045), so
// lowercase and trim first — otherwise `image/HEIC` would slip past both the
// HEIC transcode check and its unsupported_media fallback and reach a provider
// that rejects it opaquely. Also map the non-standard 'image/jpg' to the
// canonical 'image/jpeg', which Anthropic's Messages API requires. This is the
// single normalization point for every provider builder, so it lives here.
// dispatch is reached via untyped external JSON (api-fitness, MCP), so guard
// against a non-string mimeType rather than trusting the static type — a bare
// .trim() on null/undefined would crash the request.
function normalizeMimeType(mimeType: string | undefined | null): string {
  if (typeof mimeType !== 'string') return '';
  const normalized = mimeType.trim().toLowerCase();
  return normalized === 'image/jpg' ? 'image/jpeg' : normalized;
}

// JPEG re-encode quality for transcoded HEIC. High enough to be invisible to a
// vision model, low enough to keep the base64 payload modest.
const HEIC_JPEG_QUALITY = 0.9;

// ISO-BMFF `ftyp` brands that denote a HEIF-family still image (HEIC/HEIF).
const HEIF_BRANDS = new Set([
  'heic',
  'heix',
  'heim',
  'heis',
  'hevc',
  'hevx',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
  'heif',
]);

/**
 * Identify an image's real format from its leading magic bytes, independent of
 * any client-declared mime type. Returns a canonical mime, or null if the bytes
 * are unrecognized. Only the first bytes are inspected, so a small prefix of the
 * decoded image is enough.
 */
function sniffImageMime(head: Buffer): string | null {
  if (
    head.length >= 3 &&
    head[0] === 0xff &&
    head[1] === 0xd8 &&
    head[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    head.length >= 8 &&
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47 &&
    head[4] === 0x0d &&
    head[5] === 0x0a &&
    head[6] === 0x1a &&
    head[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    head.length >= 12 &&
    head.toString('ascii', 0, 4) === 'RIFF' &&
    head.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (
    head.length >= 12 &&
    head.toString('ascii', 4, 8) === 'ftyp' &&
    HEIF_BRANDS.has(head.toString('ascii', 8, 12).toLowerCase())
  ) {
    return 'image/heic';
  }
  return null;
}

// Maximum pixel dimension (width or height) allowed for images dispatched to
// AI vision services. OpenAI, Anthropic, and Gemini all recommend or enforce
// images under 2048px (e.g. OpenAI's 30,000-patch limit and Claude's 1568px/8000px
// bounds). Oversized camera shots (12-108 MP) are automatically downscaled while
// preserving aspect ratio and EXIF orientation.
const MAX_VISION_IMAGE_DIMENSION = 2048;
// Local/self-hosted vision models (Ollama, local custom endpoints) running on
// consumer GPUs (e.g. 8 GB VRAM) require significant CUDA buffers for high-res
// vision patch grids (~1.9 GB buffer at 2048px on 12 MP phone shots), which
// triggers `cudaMalloc failed` out-of-memory errors. Capping the long edge at
// 1280px preserves food and label legibility while fitting comfortably within
// consumer GPU VRAM.
const LOCAL_MAX_VISION_IMAGE_DIMENSION = 1280;

function resolveMaxImageDimension(family: ProviderFamily): number {
  if (process.env.TEST_MAX_VISION_IMAGE_DIMENSION) {
    return Number(process.env.TEST_MAX_VISION_IMAGE_DIMENSION);
  }
  if (family === 'ollama') {
    return LOCAL_MAX_VISION_IMAGE_DIMENSION;
  }
  return MAX_VISION_IMAGE_DIMENSION;
}

async function downscaleImageForDispatch(
  img: DispatchImage,
  maxDimension: number
): Promise<DispatchImage> {
  if (
    !img.base64 ||
    img.base64.length < 1024 ||
    HEIC_MIME_TYPES.has(img.mimeType)
  ) {
    return img;
  }

  try {
    const inputBuf = Buffer.from(img.base64, 'base64');
    const image = sharp(inputBuf);
    const meta = await image.metadata();
    const longEdge = Math.max(meta.width ?? 0, meta.height ?? 0);

    if (longEdge > maxDimension && meta.width && meta.height) {
      const startedAt = Date.now();
      const resizedBuf = await sharp(inputBuf)
        .rotate()
        .resize({
          width: maxDimension,
          height: maxDimension,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .toBuffer();

      log(
        'info',
        `providerDispatch: image downscaled (${meta.width}x${meta.height} -> long edge capped at ${maxDimension}) in ${Date.now() - startedAt}ms (${inputBuf.length}B -> ${resizedBuf.length}B)`
      );

      return {
        base64: resizedBuf.toString('base64'),
        mimeType: img.mimeType,
      };
    }
  } catch (error) {
    // If sharp cannot parse the buffer (e.g. test stub bytes), leave unchanged.
    log(
      'debug',
      `providerDispatch: image downscale skipped: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  return img;
}

/**
 * Normalize each image for dispatch, trusting the actual bytes over the
 * client-declared mime type. Client mimes are unreliable — Android's photo
 * picker in particular hands the app a decoded JPEG while still labelling it
 * `image/heic`, which would send a valid photo down the HEIC decode path and
 * fail. So we sniff the real format: transcode true HEIC/HEIF to JPEG (which
 * every provider accepts) and pass everything else through with a corrected
 * mime. Only genuine HEIC that fails to decode is left as HEIC, so the caller
 * detects the leftover mime and fails loud with `unsupported_media`.
 * Oversized images are subsequently downscaled to fit within vision provider limits.
 */
async function normalizeImagesForDispatch(
  images: DispatchImage[],
  maxDimension: number
): Promise<DispatchImage[]> {
  const normalized = await Promise.all(
    images.map(async (img) => {
      // 48 bytes (64 base64 chars, a whole-quantum slice) covers every magic
      // number we check, including the HEIF `ftyp` brand at offset 8.
      const sniffed = sniffImageMime(
        Buffer.from(img.base64.slice(0, 64), 'base64')
      );

      // Treat as HEIC when the bytes say so, or when we cannot identify the
      // bytes but the client flagged HEIC (covers exotic HEIF brands we do not
      // enumerate). A JPEG mislabeled as HEIC sniffs as JPEG and skips this.
      const looksHeic =
        sniffed === 'image/heic' ||
        (sniffed === null && HEIC_MIME_TYPES.has(img.mimeType));

      if (!looksHeic) {
        // Prefer the sniffed real format so a mislabeled image reaches the
        // provider with an accurate media type; otherwise keep the client mime.
        return sniffed ? { base64: img.base64, mimeType: sniffed } : img;
      }

      const input = Buffer.from(img.base64, 'base64');
      const startedAt = Date.now();
      try {
        const output = await convert({
          buffer: input,
          format: 'JPEG',
          quality: HEIC_JPEG_QUALITY,
        });
        const jpeg = Buffer.from(output);
        // Log the decode cost: this WASM transcode runs on the main thread, so
        // the timing here is the signal to watch if offloading to a worker pool
        // is ever warranted under concurrent load.
        log(
          'info',
          `providerDispatch: HEIC->JPEG transcode ok in ${Date.now() - startedAt}ms (${input.length}B HEIC -> ${jpeg.length}B JPEG)`
        );
        return {
          base64: jpeg.toString('base64'),
          mimeType: 'image/jpeg',
        };
      } catch (error) {
        log(
          'warn',
          `providerDispatch: HEIC->JPEG transcode failed, falling back to unsupported_media: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        // Correct the mime to what the bytes actually are (HEIC when sniffed,
        // else the client's HEIC label) so the leftover-HEIC check below catches
        // it and returns unsupported_media. Returning img unchanged would keep a
        // mislabeled `image/jpeg` and let undecodable bytes reach the provider.
        return { base64: img.base64, mimeType: sniffed ?? img.mimeType };
      }
    })
  );

  return Promise.all(
    normalized.map((img) => downscaleImageForDispatch(img, maxDimension))
  );
}

function isBlank(value: string | undefined | null): boolean {
  return !value || value.trim().length === 0;
}

function truncateBody(body: string): string {
  return body.length > MAX_DETAIL_BODY_CHARS
    ? `${body.slice(0, MAX_DETAIL_BODY_CHARS)}…`
    : body;
}

function stripCodeFences(content: string): string {
  let text = content.trim();
  // Strip reasoning blocks from models with internal thoughts (<think>...</think>, <thought>...</thought>)
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  text = text.replace(/<thought>[\s\S]*?<\/thought>/gi, '').trim();

  // If the content is wrapped in markdown code fences, extract the inner block
  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch) {
    text = fencedMatch[1].trim();
  } else {
    text = text
      .replace(/^```(?:json)?\n?/, '')
      .replace(/\n?```$/, '')
      .trim();
  }
  return text;
}

/**
 * Convert a Gemini-shaped schema into a strict-mode JSON Schema accepted by
 * both OpenAI `response_format.json_schema` (strict: true) and Anthropic
 * `output_config.format` (JSON outputs). Deep clones, recursively strips
 * `propertyOrdering` (non-standard, rejected in strict mode) and adds
 * `additionalProperties: false` to every object node.
 */
export function toStrictJsonSchema(input: unknown): JsonSchemaNode {
  const clone: JsonSchemaNode = JSON.parse(JSON.stringify(input));
  const walk = (
    node: JsonSchemaNode | boolean | (JsonSchemaNode | boolean)[]
  ): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    delete node.propertyOrdering;
    if (node.type === 'object' || node.type?.includes('object')) {
      node.additionalProperties = false;
      if (node.properties) {
        for (const child of Object.values(node.properties)) {
          walk(child);
        }
      }
    }
    if (node.items) walk(node.items);
    for (const keyword of ['anyOf', 'allOf', 'oneOf', '$defs', 'definitions']) {
      const children = node[keyword];
      if (children && typeof children === 'object') {
        for (const child of Object.values(children)) walk(child);
      }
    }
  };
  walk(clone);
  return clone;
}

/**
 * Convert a schema to the OpenAPI subset Gemini's `responseSchema` accepts.
 * Deep clones, recursively strips `additionalProperties` and rewrites a
 * nullable type array (`['string', 'null']`), which Gemini rejects with a 400,
 * as `type: 'string', nullable: true`. `propertyOrdering` (a Gemini extension)
 * is preserved.
 */
function toGeminiSchema(input: JsonSchemaNode): JsonSchemaNode {
  const clone: JsonSchemaNode = JSON.parse(JSON.stringify(input));
  const walk = (
    node: JsonSchemaNode | boolean | (JsonSchemaNode | boolean)[]
  ): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    delete node.additionalProperties;
    if (Array.isArray(node.type)) {
      const types = node.type.filter((type) => type !== 'null');
      if (types.length === 1) {
        if (types.length < node.type.length) node.nullable = true;
        node.type = types[0];
      }
    }
    if (node.properties) {
      for (const child of Object.values(node.properties)) {
        walk(child);
      }
    }
    if (node.items) walk(node.items);
    for (const keyword of ['anyOf', 'allOf', 'oneOf', '$defs', 'definitions']) {
      const children = node[keyword];
      if (children && typeof children === 'object') {
        for (const child of Object.values(children)) walk(child);
      }
    }
  };
  walk(clone);
  return clone;
}

interface BuildContext {
  provider: ProviderConfig;
  model: string;
  prompt: string;
  images: DispatchImage[];
  jsonSchema?: JsonSchemaNode;
  toolName: string;
  temperature?: number;
  sessionId: string;
}

interface BuiltRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function openAiFamilyUrl(provider: ProviderConfig): string {
  // 'custom' uses the user-supplied URL as-is; every other OpenAI-compatible
  // provider shares the base-URL map and has `/chat/completions` appended.
  if (provider.service_type === 'custom') {
    return provider.custom_url as string;
  }
  if (provider.service_type === 'perplexity') {
    return 'https://api.perplexity.ai/v1/responses';
  }
  const baseUrl = getOpenAiCompatibleBaseUrl(
    provider.service_type,
    provider.custom_url
  );
  return baseUrl ? `${baseUrl}/chat/completions` : '';
}

function buildGoogleRequest(
  ctx: BuildContext,
  parseJson: boolean
): BuiltRequest {
  const body: Record<string, unknown> = {
    contents: [
      {
        role: 'user',
        parts: [
          ...ctx.images.map((img) => ({
            inline_data: { mime_type: img.mimeType, data: img.base64 },
          })),
          { text: ctx.prompt },
        ],
      },
    ],
  };
  const generationConfig: Record<string, unknown> = {};
  if (ctx.temperature !== undefined) {
    generationConfig.temperature = ctx.temperature;
  }
  if (ctx.jsonSchema || parseJson) {
    generationConfig.responseMimeType = 'application/json';
    if (ctx.jsonSchema) {
      generationConfig.responseSchema = toGeminiSchema(ctx.jsonSchema);
    }
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${ctx.model}:generateContent`,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': ctx.provider.api_key as string,
    },
    body,
  };
}

function buildOpenAiFamilyRequest(ctx: BuildContext): BuiltRequest {
  // GPT-6 tool use and structured output use the Responses protocol. Keep
  // user-hosted compatible endpoints on their configured Chat protocol.
  if (ctx.provider.service_type === 'openai' && isGpt6Model(ctx.model)) {
    const format = ctx.jsonSchema
      ? {
          type: 'json_schema',
          name: ctx.toolName,
          strict: true,
          schema: toStrictJsonSchema(ctx.jsonSchema),
        }
      : undefined;
    return {
      url: 'https://api.openai.com/v1/responses',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctx.provider.api_key}`,
      },
      body: {
        model: ctx.model,
        store: false,
        reasoning: { effort: ctx.provider.reasoning_effort ?? 'medium' },
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_text', text: ctx.prompt },
              ...ctx.images.map((img) => ({
                type: 'input_image',
                image_url: `data:${img.mimeType};base64,${img.base64}`,
              })),
            ],
          },
        ],
        ...(format ? { text: { format } } : {}),
      },
    };
  }
  // DeepSeek's OpenAI-compatible endpoint supports JSON mode, not strict JSON Schema.
  const isDeepSeek =
    ctx.provider.service_type === 'openai_compatible' &&
    /^https:\/\/(?:[^/]+\.)?deepseek\.com(?:[:/]|$)/i.test(
      ctx.provider.custom_url ?? ''
    );
  const useStrictSchema =
    ctx.jsonSchema !== undefined &&
    STRICT_SCHEMA_PROVIDERS.has(ctx.provider.service_type) &&
    !isDeepSeek;
  // `json_object` mode only guarantees syntactically valid JSON; the model
  // never sees the schema unless it is in the prompt, so embed it there.
  const prompt =
    ctx.jsonSchema && !useStrictSchema
      ? `${ctx.prompt}\n\nRespond with a single JSON object that conforms to this JSON Schema:\n${JSON.stringify(toStrictJsonSchema(ctx.jsonSchema))}`
      : ctx.prompt;
  const content =
    ctx.images.length > 0
      ? [
          ...ctx.images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          })),
          { type: 'text', text: prompt },
        ]
      : prompt;
  const perplexityInput =
    ctx.images.length > 0
      ? [
          {
            role: 'user',
            content: [
              ...ctx.images.map((img) => ({
                type: 'input_image',
                image_url: `data:${img.mimeType};base64,${img.base64}`,
              })),
              { type: 'input_text', text: prompt },
            ],
          },
        ]
      : prompt;

  const body: Record<string, unknown> = {
    model: ctx.model,
    messages: [{ role: 'user', content }],
  };

  if (ctx.provider.service_type === 'perplexity') {
    delete body.messages;
    body.input = perplexityInput;

    const preset = getPerplexityPreset(ctx.model);
    if (preset) {
      body.preset = preset;
      delete body.model;
    } else {
      body.model = ctx.model;
      const modelLower = (ctx.model ?? '').toLowerCase();
      if (
        modelLower.startsWith('anthropic/') ||
        modelLower.includes('claude')
      ) {
        body.max_output_tokens = 4096;
      }
    }
  }
  if (
    ctx.temperature !== undefined &&
    ctx.provider.service_type !== 'perplexity'
  ) {
    body.temperature = ctx.temperature;
  }
  if (ctx.jsonSchema) {
    if (useStrictSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: ctx.toolName,
          strict: true,
          schema: toStrictJsonSchema(ctx.jsonSchema),
        },
      };
      // OpenRouter refuses to route to a model lacking structured-output support.
      if (ctx.provider.service_type === 'openrouter') {
        body.provider = { require_parameters: true };
      }
    } else {
      body.response_format = { type: 'json_object' };
    }
  }
  return {
    url: openAiFamilyUrl(ctx.provider),
    headers: {
      'Content-Type': 'application/json',
      ...(ctx.provider.service_type === 'openrouter' && OPENROUTER_APP_HEADERS),
      // Local/self-hosted types may have no key; send the chat path's `no-key`
      // sentinel so a keyless server sees the same header from both paths.
      Authorization: `Bearer ${ctx.provider.api_key || 'no-key'}`,
      ...(ctx.provider.service_type === 'opencode_go' && {
        'x-opencode-session': ctx.sessionId,
        'User-Agent': OPENCODE_GO_USER_AGENT,
      }),
    },
    body,
  };
}

function buildAnthropicRequest(ctx: BuildContext): BuiltRequest {
  const content =
    ctx.images.length > 0
      ? [
          ...ctx.images.map((img) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType,
              data: img.base64,
            },
          })),
          { type: 'text', text: ctx.prompt },
        ]
      : ctx.prompt;
  const body: Record<string, unknown> = {
    model: ctx.model,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    messages: [{ role: 'user', content }],
  };
  if (ctx.temperature !== undefined) {
    body.temperature = ctx.temperature;
  }
  if (ctx.jsonSchema) {
    // JSON outputs rather than a forced tool call: Claude Opus 5.5, Sonnet 5.5
    // and Fable 5.1 reject `tool_choice` `tool`/`any` with a 400, while
    // `output_config.format` is supported by every model that supported the
    // strict tool it replaces.
    body.output_config = {
      format: {
        type: 'json_schema',
        schema: toStrictJsonSchema(ctx.jsonSchema),
      },
    };
  }
  return {
    url: 'https://api.anthropic.com/v1/messages',
    headers: {
      'Content-Type': 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      'x-api-key': ctx.provider.api_key as string,
    },
    body,
  };
}

function buildOllamaRequest(
  ctx: BuildContext,
  parseJson: boolean
): BuiltRequest {
  const wantsJson = Boolean(ctx.jsonSchema) || parseJson;
  const prompt = ctx.jsonSchema
    ? `${ctx.prompt}\n\nRespond with a single JSON object that conforms to this JSON Schema:\n${JSON.stringify(toStrictJsonSchema(ctx.jsonSchema))}`
    : ctx.prompt;
  const message: Record<string, unknown> = {
    role: 'user',
    content: prompt,
  };
  if (ctx.images.length > 0) {
    message.images = ctx.images.map((img) => img.base64);
  }
  const body: Record<string, unknown> = {
    model: ctx.model,
    messages: [message],
    stream: false,
    keep_alive: OLLAMA_KEEP_ALIVE,
    options: {
      num_ctx: 8192, // Enforce 8k context window support
      ...(ctx.temperature !== undefined && { temperature: ctx.temperature }),
    },
  };
  if (wantsJson) {
    body.format = 'json';
    // Models that reason by default (e.g. gemma4, qwen3, qwen3.6, deepseek-r1)
    // spend their context tokens generating reasoning traces before writing JSON.
    // Disabling thinking via `think: false` allows the model to produce valid
    // structured JSON within the token budget. Non-reasoning models safely ignore it.
    body.think = false;
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (ctx.provider.api_key) {
    headers['Authorization'] = `Bearer ${ctx.provider.api_key}`;
  }
  return {
    url: `${ctx.provider.custom_url}/api/chat`,
    headers,
    body,
  };
}

function buildRequest(
  family: ProviderFamily,
  ctx: BuildContext,
  parseJson: boolean
): BuiltRequest {
  switch (family) {
    case 'google':
      return buildGoogleRequest(ctx, parseJson);
    case 'openai':
      return buildOpenAiFamilyRequest(ctx);
    case 'anthropic':
      return buildAnthropicRequest(ctx);
    case 'ollama':
      return buildOllamaRequest(ctx, parseJson);
  }
}

type ExtractResult =
  | { kind: 'text'; text: string }
  | { kind: 'object'; value: unknown }
  | { kind: 'error'; category: DispatchErrorCategory; detail: string };

function extractGoogle(data: unknown): ExtractResult {
  const d = data as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const parts = d?.candidates?.[0]?.content?.parts;
  const text = parts?.find((p) => typeof p?.text === 'string')?.text;
  if (typeof text !== 'string' || text.trim() === '') {
    return {
      kind: 'error',
      category: 'no_content',
      detail:
        'AI service returned no content (possibly blocked by safety filters).',
    };
  }
  return { kind: 'text', text };
}

function extractTextFromAgentOutput(output: unknown): string | null {
  if (!Array.isArray(output)) return null;
  const texts: string[] = [];

  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as {
      type?: string;
      text?: unknown;
      output_text?: unknown;
      content?: unknown;
    };
    // Responses reasoning and tool items are not assistant answer text.
    if (obj.type && !['message', 'output_text', 'text'].includes(obj.type))
      continue;
    if (typeof obj.text === 'string') {
      texts.push(obj.text);
    } else if (typeof obj.output_text === 'string') {
      texts.push(obj.output_text);
    } else if (typeof obj.content === 'string') {
      texts.push(obj.content);
    } else if (Array.isArray(obj.content)) {
      for (const block of obj.content) {
        if (!block || typeof block !== 'object') continue;
        const b = block as {
          type?: string;
          text?: unknown;
          output_text?: unknown;
        };
        if (b.type && !['output_text', 'text'].includes(b.type)) continue;
        if (typeof b.text === 'string') {
          texts.push(b.text);
        } else if (typeof b.output_text === 'string') {
          texts.push(b.output_text);
        }
      }
    }
  }

  const combined = texts.join('\n').trim();
  return combined.length > 0 ? combined : null;
}

function extractOpenAiFamily(data: unknown): ExtractResult {
  const d = data as {
    choices?: Array<{
      finish_reason?: string;
      message?: { content?: unknown; refusal?: unknown };
    }>;
    output_text?: unknown;
    output?: unknown;
    status?: string;
    incomplete_details?: { reason?: string };
  };
  if (d?.status === 'incomplete') {
    return {
      kind: 'error',
      category:
        d.incomplete_details?.reason === 'content_filter'
          ? 'refused'
          : 'truncated',
      detail: `AI service returned an incomplete response (${d.incomplete_details?.reason || 'unknown reason'}).`,
    };
  }
  // Perplexity Agent API responses (/v1/responses) return `output_text` or `output`
  if (
    Array.isArray(d?.output) &&
    (d.output as unknown[]).some(
      (item) =>
        item &&
        typeof item === 'object' &&
        'content' in item &&
        Array.isArray(item.content) &&
        (item.content as unknown[]).some(
          (block) =>
            block &&
            typeof block === 'object' &&
            'type' in block &&
            block.type === 'refusal'
        )
    )
  ) {
    return {
      kind: 'error',
      category: 'refused',
      detail: 'AI service refused the request.',
    };
  }
  if (typeof d?.output_text === 'string' && d.output_text.trim() !== '') {
    return { kind: 'text', text: d.output_text };
  }
  const agentText = extractTextFromAgentOutput(d?.output);
  if (agentText) {
    return { kind: 'text', text: agentText };
  }

  const choice = d?.choices?.[0];
  const message = choice?.message;
  if (message?.refusal) {
    return {
      kind: 'error',
      category: 'refused',
      detail: 'AI service refused the request.',
    };
  }
  const finishReason = choice?.finish_reason;
  if (finishReason === 'content_filter') {
    return {
      kind: 'error',
      category: 'refused',
      detail: 'AI service blocked the response by content filter.',
    };
  }
  if (finishReason === 'length') {
    return {
      kind: 'error',
      category: 'truncated',
      detail: 'AI service truncated the response (finish_reason: length).',
    };
  }
  // Reasoning models such as Mistral's return `content` as chunks, with
  // `thinking` chunks before the answer, so read the answer by chunk type.
  const content = message?.content;
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? (content as Array<{ type?: unknown; text?: unknown }>)
            .filter(
              (chunk) =>
                chunk?.type === 'text' && typeof chunk.text === 'string'
            )
            .map((chunk) => chunk.text)
            .join('')
        : '';
  if (text.trim() === '') {
    return {
      kind: 'error',
      category: 'no_content',
      detail: 'AI service returned no content.',
    };
  }
  return { kind: 'text', text };
}

function extractAnthropic(data: unknown, hasSchema: boolean): ExtractResult {
  const d = data as {
    stop_reason?: string;
    content?: Array<{
      type?: string;
      text?: string;
    }>;
  };
  const stopReason = d?.stop_reason;
  if (stopReason === 'refusal') {
    return {
      kind: 'error',
      category: 'refused',
      detail: 'AI service refused the request.',
    };
  }
  if (stopReason === 'max_tokens') {
    return {
      kind: 'error',
      category: 'truncated',
      detail: 'AI service truncated the response (stop_reason: max_tokens).',
    };
  }
  // Models that think by default (Claude Opus 5+, Sonnet 5+, Haiku 5.5) can
  // open the response with `thinking` blocks, so read the answer by block type
  // rather than position.
  const text = (d?.content ?? [])
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
  if (text.trim() === '') {
    return {
      kind: 'error',
      category: 'no_content',
      detail: 'AI service returned no content.',
    };
  }
  if (hasSchema) {
    // `output_config.format` constrains decoding to the schema, so the text is
    // the JSON document itself.
    try {
      return { kind: 'object', value: JSON.parse(text) };
    } catch {
      return {
        kind: 'error',
        category: 'parse_error',
        detail: 'AI service returned invalid JSON.',
      };
    }
  }
  return { kind: 'text', text };
}

function extractOllama(data: unknown): ExtractResult {
  const d = data as { message?: { content?: unknown } };
  const content = d?.message?.content;
  if (typeof content !== 'string' || content.trim() === '') {
    return {
      kind: 'error',
      category: 'no_content',
      detail: 'AI service returned no content.',
    };
  }
  return { kind: 'text', text: content };
}

function extractResponse(
  family: ProviderFamily,
  data: unknown,
  hasSchema: boolean
): ExtractResult {
  switch (family) {
    case 'google':
      return extractGoogle(data);
    case 'openai':
      return extractOpenAiFamily(data);
    case 'anthropic':
      return extractAnthropic(data, hasSchema);
    case 'ollama':
      return extractOllama(data);
  }
}

// `rawBody` carries the provider's untruncated error body for callers that
// need to interpret it (parameter-rejection detection). It stays internal —
// `DispatchResult` is unchanged, so nothing extra reaches the API surface.
type DispatchFailure = Extract<DispatchResult, { ok: false }>;
type HttpOutcome =
  { data: unknown } | { error: DispatchFailure; rawBody?: string };

function timeoutError(): DispatchFailure {
  return {
    ok: false,
    category: 'timeout',
    detail: 'AI service did not respond before the timeout.',
  };
}

function isImageSizeOrPatchLimitError(status: number, body: string): boolean {
  if (status !== 400 && status !== 413) return false;
  const lower = body.toLowerCase();
  return (
    lower.includes('patches after processing') ||
    lower.includes('patch limit') ||
    /exceeding the limit of \d+ patches/i.test(body) ||
    /limit of \d+.*resize the image/i.test(body) ||
    (lower.includes('resize the image') &&
      (lower.includes('image') ||
        lower.includes('patch') ||
        lower.includes('resolution'))) ||
    /image (?:dimensions?|resolution|size) exceeds?/i.test(body) ||
    /image is too large/i.test(body) ||
    /maximum image size exceeded/i.test(body)
  );
}

/** The names an expired deadline surfaces as, on the request or while reading. */
function isTimeoutFailure(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    name === 'HeadersTimeoutError' ||
    name === 'BodyTimeoutError'
  );
}

async function readResponse(
  response: Response,
  preReadBody?: string
): Promise<HttpOutcome> {
  if (!response.ok) {
    let body = preReadBody ?? '';
    if (preReadBody === undefined) {
      try {
        body = await response.text();
      } catch (error) {
        if (isTimeoutFailure(error)) return { error: timeoutError() };
        // best-effort; body stays empty
      }
    }
    // A 400 naming a request parameter is otherwise surfaced as raw JSON the
    // user has to decode; say it in a sentence instead.
    const rejected = describeRejectedParam(response.status, body);
    let detail: string;
    let category: DispatchErrorCategory = 'upstream_error';
    if (rejected) {
      detail = `The AI service rejected the '${rejected}' parameter for this model. ${truncateBody(body)}`;
    } else if (
      response.status === 403 &&
      (body.includes('chat_completions_not_available') ||
        body.includes('Sonar is now the Agent API'))
    ) {
      detail =
        'Perplexity has retired the OpenAI-compatible Chat Completions API (/chat/completions) in favor of the Agent API (/v1/responses). Direct connections via OpenAI-compatible endpoints are not supported. Use OpenRouter with a Perplexity model (e.g., perplexity/sonar or perplexity/sonar-pro) instead.';
    } else if (isImageSizeOrPatchLimitError(response.status, body)) {
      category = 'image_too_large';
      detail =
        'The image is too large for AI analysis. Please try another photo.';
    } else {
      detail = `AI service returned status ${response.status}${
        body ? `: ${truncateBody(body)}` : ''
      }`;
    }
    return {
      error: {
        ok: false,
        category,
        status: response.status,
        detail,
      },
      rawBody: body,
    };
  }
  try {
    return { data: await response.json() };
  } catch (error) {
    if (isTimeoutFailure(error)) return { error: timeoutError() };
    return {
      error: {
        ok: false,
        category: 'upstream_error',
        detail: 'AI service returned a non-JSON response.',
      },
    };
  }
}

async function performFetch(
  built: BuiltRequest,
  timeoutMs: number,
  networkPolicy?: AiNetworkPolicy,
  signal?: AbortSignal
): Promise<HttpOutcome> {
  // undici waits at most 300 s for response headers and between body chunks,
  // whatever the abort signal says, so a longer allowance needs a dispatcher
  // with its own waits (one request's worth of connections, closed after).
  const longWait = timeoutMs > UNDICI_DEFAULT_WAIT_MS;
  const ownGuarded =
    networkPolicy && longWait
      ? createGuardedFetchWithWait(networkPolicy, timeoutMs)
      : null;
  // Cloud providers carry no network policy. Their longer wait needs its own
  // dispatcher too, proxy-aware when the server routes through a proxy.
  const ownAgent = !networkPolicy && longWait ? waitingAgent(timeoutMs) : null;
  const fetchImpl: typeof fetch = ownGuarded
    ? ownGuarded.fetch
    : networkPolicy
      ? createGuardedFetch(networkPolicy)
      : fetch;
  try {
    return await performFetchWith(
      fetchImpl,
      built,
      timeoutMs,
      ownAgent ? forNativeFetch(ownAgent) : undefined,
      signal
    );
  } finally {
    ownGuarded?.close();
    void ownAgent?.destroy();
  }
}

/** A one-request dispatcher whose header and body waits last `waitMs`. */
function waitingAgent(
  waitMs: number
): InstanceType<typeof Agent> | InstanceType<typeof EnvHttpProxyAgent> {
  const waits = { headersTimeout: waitMs, bodyTimeout: waitMs };
  const proxied = Boolean(
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy
  );
  return proxied ? new EnvHttpProxyAgent(waits) : new Agent(waits);
}

async function performFetchWith(
  fetchImpl: typeof fetch,
  built: BuiltRequest,
  timeoutMs: number,
  dispatcher?: unknown,
  signal?: AbortSignal
): Promise<HttpOutcome> {
  const deadline = Date.now() + timeoutMs;
  let response: Response | undefined;
  let preReadBody: string | undefined;
  for (let attempt = 0; attempt <= MAX_FETCH_RETRIES; attempt++) {
    if (signal?.aborted) {
      return { error: timeoutError() };
    }
    const remainingMs = attempt === 0 ? timeoutMs : deadline - Date.now();
    if (remainingMs <= 0) {
      return { error: timeoutError() };
    }
    preReadBody = undefined;
    try {
      response = await fetchImpl(built.url, {
        method: 'POST',
        headers: built.headers,
        body: JSON.stringify(built.body),
        signal: requestSignal(remainingMs, signal),
        // undici-only option; absent, fetch uses its usual dispatcher.
        ...(dispatcher ? { dispatcher } : {}),
      } as RequestInit);
    } catch (error) {
      if (isTimeoutFailure(error)) {
        return { error: timeoutError() };
      }
      const blockedError = getOutboundUrlBlockedError(error);
      if (blockedError) {
        return {
          error: {
            ok: false,
            category: 'private_network_forbidden',
            status: 403,
            detail: blockedError.message,
          },
        };
      }
      return {
        error: {
          ok: false,
          category: 'upstream_error',
          detail: `Failed to reach the AI service: ${(error as Error)?.message ?? 'unknown error'}`,
        },
      };
    }

    if (
      RETRYABLE_HTTP_STATUSES.has(response.status) &&
      attempt < MAX_FETCH_RETRIES
    ) {
      let body = '';
      try {
        body = await response.text();
      } catch (error) {
        if (isTimeoutFailure(error)) return { error: timeoutError() };
        // best-effort
      }
      const nowMs = Date.now();
      const delayMs =
        parseRetryAfterHeaderMs(
          response.headers?.get?.('retry-after'),
          nowMs
        ) ??
        parseRetryAfterMs(body) ??
        INITIAL_BACKOFF_MS * Math.pow(2, attempt);
      if (deadline - nowMs - delayMs < MIN_RETRY_HEADROOM_MS) {
        preReadBody = body;
        break;
      }
      const slept = await sleep(delayMs, signal);
      if (!slept) {
        preReadBody = body;
        break;
      }
      continue;
    }

    break;
  }

  return readResponse(response!, preReadBody);
}

async function performOllama(
  built: BuiltRequest,
  timeoutMs: number,
  networkPolicy?: AiNetworkPolicy,
  signal?: AbortSignal
): Promise<HttpOutcome> {
  if (signal?.aborted) {
    return { error: timeoutError() };
  }
  // The undici Agent carries the long header/body timeouts Ollama needs; it is
  // passed via the non-standard `dispatcher` fetch option (not in DOM types).
  const agent = networkPolicy
    ? createGuardedDispatcher(networkPolicy, {
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
      })
    : new Agent({
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
      });
  try {
    let response: Response;
    try {
      response = await fetch(built.url, {
        method: 'POST',
        headers: built.headers,
        body: JSON.stringify(built.body),
        redirect: 'manual',
        // The agent's waits are per header and per chunk; this bounds the whole
        // request to the same time, as the other providers are bounded.
        signal: requestSignal(timeoutMs, signal),
        // @ts-expect-error undici dispatcher option is not in fetch DOM types
        dispatcher: forNativeFetch(agent),
      });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (
        name === 'TimeoutError' ||
        name === 'AbortError' ||
        name === 'HeadersTimeoutError' ||
        name === 'BodyTimeoutError'
      ) {
        return { error: timeoutError() };
      }
      const blockedError = getOutboundUrlBlockedError(error);
      if (blockedError) {
        return {
          error: {
            ok: false,
            category: 'private_network_forbidden',
            status: 403,
            detail: blockedError.message,
          },
        };
      }
      return {
        error: {
          ok: false,
          category: 'upstream_error',
          detail: `Failed to reach the AI service: ${(error as Error)?.message ?? 'unknown error'}`,
        },
      };
    }
    // Read the body before destroying the agent — destroying first can abort an
    // in-flight body stream.
    return await readResponse(response);
  } finally {
    agent.destroy();
  }
}

function resolveTimeout(req: DispatchRequest, family: ProviderFamily): number {
  let base: number;
  if (typeof req.timeoutMs === 'number') {
    base = req.timeoutMs;
  } else {
    const own = req.provider.request_timeout_seconds;
    if (typeof own === 'number' && Number.isFinite(own) && own > 0) {
      base = Math.round(own * 1000);
    } else if (
      family === 'ollama' ||
      requiresCustomUrl(req.provider.service_type)
    ) {
      base = LOCAL_MODEL_TIMEOUT_MS;
    } else {
      base = DEFAULT_TIMEOUT_MS;
    }
  }
  if (
    typeof req.maxTimeoutMs === 'number' &&
    Number.isFinite(req.maxTimeoutMs) &&
    req.maxTimeoutMs > 0
  ) {
    return Math.min(base, req.maxTimeoutMs);
  }
  return base;
}

export function extractJsonCandidate(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Continue to balanced extraction
  }

  const candidates: unknown[] = [];
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '{' || char === '[') {
      const openChar = char;
      const closeChar = char === '{' ? '}' : ']';
      let depth = 0;
      let inString = false;
      let escape = false;

      for (let j = i; j < text.length; j++) {
        const c = text[j];
        if (escape) {
          escape = false;
          continue;
        }
        if (c === '\\') {
          escape = true;
          continue;
        }
        if (c === '"') {
          inString = !inString;
          continue;
        }
        if (!inString) {
          if (c === openChar) {
            depth++;
          } else if (c === closeChar) {
            depth--;
            if (depth === 0) {
              const snippet = text.slice(i, j + 1);
              try {
                const parsed = JSON.parse(snippet);
                candidates.push(parsed);
                i = j;
              } catch {
                // Ignore invalid candidate
              }
              break;
            }
          }
        }
      }
    }
  }

  if (candidates.length > 0) {
    return candidates[candidates.length - 1];
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return JSON.parse(text.slice(firstBrace, lastBrace + 1));
  }
  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return JSON.parse(text.slice(firstBracket, lastBracket + 1));
  }

  throw new Error('No JSON structure found');
}

/**
 * Dispatch a single request to a user-configured AI provider and return a
 * normalized result. Attempts any `service_type` it has a builder for and
 * fails gracefully — no provider allow-list. Final domain validation (Zod)
 * stays with the caller.
 */
export async function dispatchAiRequest(
  req: DispatchRequest
): Promise<DispatchResult> {
  const { provider, prompt, jsonSchema, schemaName, parseJson } = req;
  const serviceType = provider.service_type;
  const networkPolicy = requiresUserSuppliedAiUrl(serviceType)
    ? (req.networkPolicy ?? PUBLIC_ONLY_AI_NETWORK_POLICY)
    : undefined;

  const family = providerFamily(serviceType);
  if (!family) {
    return {
      ok: false,
      category: 'unsupported_provider',
      detail: `No dispatcher for AI service type '${serviceType}'.`,
    };
  }

  if (requiresApiKey(serviceType) && !provider.api_key) {
    return {
      ok: false,
      category: 'api_key_missing',
      detail: `API key missing for AI service type '${serviceType}'.`,
    };
  }

  if (requiresCustomUrl(serviceType) && isBlank(provider.custom_url)) {
    return {
      ok: false,
      category: 'custom_url_missing',
      detail: `A custom URL is required for AI service type '${serviceType}'.`,
    };
  }

  if (networkPolicy && provider.custom_url) {
    try {
      assertOutboundUrlShapeAndLiteralAllowed(
        provider.custom_url,
        networkPolicy
      );
    } catch (error) {
      const blockedError = getOutboundUrlBlockedError(error);
      if (blockedError) {
        return {
          ok: false,
          category: 'private_network_forbidden',
          status: 403,
          detail: blockedError.message,
        };
      }
      if (error instanceof OutboundUrlShapeError) {
        // A stored URL fetch could never use (malformed, wrong scheme, embedded
        // credentials) is a provider-config failure, not a policy block.
        return {
          ok: false,
          category: 'upstream_error',
          detail: error.message,
        };
      }
      throw error;
    }
  }

  let images = (req.images ?? []).map((img) => ({
    // dispatch is reached via untyped external JSON (api-fitness, MCP), so a
    // malformed element (null, or a non-string base64) must not crash the map.
    base64: img && typeof img.base64 === 'string' ? img.base64 : '',
    mimeType: normalizeMimeType(img?.mimeType),
  }));
  const hasImages = images.length > 0;

  // Normalize images by their real bytes: transcode true HEIC/HEIF to JPEG for
  // every provider (rather than tracking which ones accept HEIC) and correct the
  // mime for anything the client mislabeled. The sub-second decode runs on an
  // upload already awaiting a multi second vision call. If a genuine HEIC fails
  // to convert the image stays HEIC and we fail loud below rather than shipping
  // bytes the provider might reject.
  if (hasImages) {
    const maxDimension = resolveMaxImageDimension(family);
    images = await normalizeImagesForDispatch(images, maxDimension);
    if (images.some((img) => HEIC_MIME_TYPES.has(img.mimeType))) {
      return {
        ok: false,
        category: 'unsupported_media',
        detail:
          'HEIC/HEIF images are not supported and automatic conversion to JPEG failed. Use JPEG, PNG, or WebP.',
      };
    }
  }

  const model =
    provider.model_name ||
    (hasImages
      ? getDefaultVisionModel(serviceType)
      : getDefaultModel(serviceType));
  const sessionId = req.sessionId?.trim() || randomUUID();

  const toolName = schemaName ?? DEFAULT_SCHEMA_NAME;

  // One central gate for every family: known-rejecting models (and any model
  // that has already rejected it once at runtime) never see `temperature`, so
  // each builder's `!== undefined` guard does the rest.
  const buildCtx = (temperature: number | undefined) => ({
    provider,
    model,
    prompt,
    images,
    jsonSchema,
    toolName,
    temperature,
    sessionId,
  });
  const temperature = supportsTemperature(serviceType, model)
    ? req.temperature
    : undefined;
  let built = buildRequest(family, buildCtx(temperature), Boolean(parseJson));

  const timeoutMs = resolveTimeout(req, family);
  const dispatchDeadline = Date.now() + timeoutMs;
  const send = (budgetMs: number) =>
    family === 'ollama'
      ? performOllama(built, budgetMs, networkPolicy, req.signal)
      : performFetch(built, budgetMs, networkPolicy, req.signal);

  let outcome = await send(timeoutMs);

  // Self-heal: if the provider rejected a sampling parameter we sent, drop it,
  // remember the rejection, and retry exactly once within the remaining
  // dispatch deadline. This is what lets a model family we have never heard of
  // work on first use. Bounded to a single extra attempt, and independent of
  // the retry backoff loop inside performFetch.
  if ('error' in outcome && temperature !== undefined && outcome.rawBody) {
    const rejected = detectRejectedParam(
      outcome.error.status ?? 0,
      outcome.rawBody
    );
    if (rejected === 'temperature') {
      recordRejectedParam(serviceType, model, rejected);
      const retryBudgetMs = dispatchDeadline - Date.now();
      if (retryBudgetMs > 0) {
        built = buildRequest(family, buildCtx(undefined), Boolean(parseJson));
        outcome = await send(retryBudgetMs);
      }
    }
  }

  if ('error' in outcome) {
    return outcome.error;
  }

  const extracted = extractResponse(family, outcome.data, Boolean(jsonSchema));

  if (extracted.kind === 'error') {
    return {
      ok: false,
      category: extracted.category,
      detail: extracted.detail,
    };
  }

  if (extracted.kind === 'object') {
    return {
      ok: true,
      text: JSON.stringify(extracted.value),
      json: extracted.value,
    };
  }

  const wantsJson = Boolean(jsonSchema) || Boolean(parseJson);
  if (!wantsJson) {
    return { ok: true, text: extracted.text, json: null };
  }

  try {
    const cleaned = stripCodeFences(extracted.text);
    const json = extractJsonCandidate(cleaned);
    return { ok: true, text: extracted.text, json };
  } catch {
    return {
      ok: false,
      category: 'parse_error',
      detail: 'AI service returned invalid JSON.',
    };
  }
}

export default {
  dispatchAiRequest,
  toStrictJsonSchema,
  extractJsonCandidate,
};
