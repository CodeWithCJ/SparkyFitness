import {
  CUSTOM_FOOD_SOURCE_MASKED_SECRET,
  CustomFoodSourceConfigSchema,
  CustomFoodSourceFieldMapSchema,
  type CustomFoodSourceConfig,
  type CustomFoodSourceConfigResponse,
  type CustomFoodSourceFieldMapKey,
  type CustomFoodSourceTestRequest,
  type CustomFoodSourceTestResponse,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import customFoodSourceRepository, {
  type CustomFoodSourceConfigRow,
} from '../models/customFoodSourceRepository.js';
import { decrypt, encrypt, ENCRYPTION_KEY } from '../security/encryption.js';
import {
  assertOutboundUrlShapeAndLiteralAllowed,
  createGuardedFetch,
  getOutboundUrlBlockedError,
  OutboundUrlBlockedError,
  OutboundUrlShapeError,
  parseOutboundHttpUrl,
  resolveFoodProviderNetworkPolicy,
  resolveHostnameForOutboundConnection,
  type AiNetworkPolicy,
} from '../utils/outboundUrlPolicy.js';
import type {
  MappedProviderFood,
  MappedVariant,
} from '../integrations/foodProviders/per100gMapper.js';

export const CUSTOM_FOOD_SOURCE_TIMEOUT_MS = 5000;
export const CUSTOM_FOOD_SOURCE_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const CUSTOM_FOOD_SOURCE_PREVIEW_LIMIT = 20;

export class CustomFoodSourceError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'CustomFoodSourceError';
    this.status = status;
  }
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export function getByDotPath(value: unknown, path: string): unknown {
  const trimmed = path.trim();
  if (!trimmed) return value;
  const segments = trimmed.split('.').map((segment) => segment.trim());
  let current: unknown = value;
  for (const segment of segments) {
    if (segment === '') continue;
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined;
      }
      current = current[index];
      continue;
    }
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

type FieldMapLike = Partial<Record<CustomFoodSourceFieldMapKey, string>>;

export function extractCustomFoodItems(
  payload: unknown,
  resultsPath?: string | null
): { items: unknown[]; warning?: string } {
  const path = resultsPath?.trim() ?? '';
  if (path) {
    const value = getByDotPath(payload, path);
    if (Array.isArray(value)) return { items: value };
    return {
      items: [],
      warning: `resultsPath "${path}" did not resolve to an array.`,
    };
  }
  if (Array.isArray(payload)) return { items: payload };
  if (
    typeof payload === 'object' &&
    payload !== null &&
    Array.isArray((payload as Record<string, unknown>).items)
  ) {
    return { items: (payload as Record<string, unknown>).items as unknown[] };
  }
  return {
    items: [],
    warning: 'Response did not contain a JSON array at the root or in "items".',
  };
}

const DEFAULT_FIELD_PATHS: Record<CustomFoodSourceFieldMapKey, string[]> = {
  id: ['id', 'provider_external_id', 'external_id'],
  name: ['name', 'food_name'],
  brand: ['brand', 'brand_name'],
  calories: ['calories', 'default_variant.calories'],
  protein: ['protein', 'default_variant.protein'],
  carbs: ['carbs', 'default_variant.carbs'],
  fat: ['fat', 'default_variant.fat'],
  fiber: ['fiber', 'dietary_fiber', 'default_variant.dietary_fiber'],
  sugar: ['sugar', 'sugars', 'default_variant.sugars'],
  servingSize: ['serving_size', 'servingSize', 'default_variant.serving_size'],
  servingUnit: ['serving_unit', 'servingUnit', 'default_variant.serving_unit'],
};

function fieldValue(
  item: Record<string, unknown>,
  field: CustomFoodSourceFieldMapKey,
  fieldMap?: FieldMapLike
): unknown {
  const mappedPath = fieldMap?.[field]?.trim();
  if (mappedPath) return getByDotPath(item, mappedPath);
  for (const path of DEFAULT_FIELD_PATHS[field]) {
    const value = getByDotPath(item, path);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function toText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function mapItemWithReason(
  rawItem: unknown,
  config: Pick<CustomFoodSourceConfig, 'fieldMap' | 'nutritionBasis'>
): { food: MappedProviderFood } | { error: string } {
  if (
    typeof rawItem !== 'object' ||
    rawItem === null ||
    Array.isArray(rawItem)
  ) {
    return { error: 'item is not a JSON object' };
  }
  const item = rawItem as Record<string, unknown>;
  const fieldMap: FieldMapLike | undefined = config.fieldMap;

  const name = toText(fieldValue(item, 'name', fieldMap));
  if (!name) return { error: 'name is missing' };

  const rawCalories = toFiniteNumber(fieldValue(item, 'calories', fieldMap));
  if (rawCalories === undefined || rawCalories < 0) {
    return { error: 'calories is missing or not a non-negative number' };
  }

  const proteinValue = toFiniteNumber(fieldValue(item, 'protein', fieldMap));
  const carbsValue = toFiniteNumber(fieldValue(item, 'carbs', fieldMap));
  const fatValue = toFiniteNumber(fieldValue(item, 'fat', fieldMap));
  const fiberValue = toFiniteNumber(fieldValue(item, 'fiber', fieldMap));
  const sugarValue = toFiniteNumber(fieldValue(item, 'sugar', fieldMap));

  const servedSizeValue = toFiniteNumber(
    fieldValue(item, 'servingSize', fieldMap)
  );
  const servingSize =
    servedSizeValue !== undefined && servedSizeValue > 0
      ? servedSizeValue
      : 100;
  const servingUnit = toText(fieldValue(item, 'servingUnit', fieldMap)) ?? 'g';

  const basis = config.nutritionBasis ?? 'perServing';
  const factor = basis === 'per100g' ? servingSize / 100 : 1;
  const nonNegative = (value: number | undefined): number | undefined =>
    value === undefined ? undefined : Math.max(0, value);

  const scaled = (value: number | undefined): number | undefined => {
    const safe = nonNegative(value);
    return safe === undefined ? undefined : safe * factor;
  };

  const protein = scaled(proteinValue) ?? 0;
  const carbs = scaled(carbsValue) ?? 0;
  const fat = scaled(fatValue) ?? 0;
  const fiber = scaled(fiberValue);
  const sugar = scaled(sugarValue);

  const brand = toText(fieldValue(item, 'brand', fieldMap)) ?? null;
  const rawId = toText(fieldValue(item, 'id', fieldMap));
  const externalId =
    rawId ??
    `${
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'food'
    }${brand ? `-${brand.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : ''}`;

  const variant: MappedVariant = {
    serving_size: servingSize,
    serving_unit: servingUnit,
    calories: Math.round(rawCalories * factor),
    protein: roundOneDecimal(protein),
    carbs: roundOneDecimal(carbs),
    fat: roundOneDecimal(fat),
    dietary_fiber: fiber === undefined ? undefined : roundOneDecimal(fiber),
    sugars: sugar === undefined ? undefined : roundOneDecimal(sugar),
    is_default: true,
  };

  const hasCore =
    proteinValue !== undefined &&
    carbsValue !== undefined &&
    fatValue !== undefined;

  return {
    food: {
      name,
      brand,
      provider_external_id: externalId,
      provider_type: 'custom',
      is_custom: false,
      default_variant: variant,
      variants: [variant],
      has_core_nutrition: hasCore,
      has_calories: true,
    },
  };
}

export function mapCustomFoodItem(
  rawItem: unknown,
  config: Pick<CustomFoodSourceConfig, 'fieldMap' | 'nutritionBasis'>
): MappedProviderFood | null {
  const mapped = mapItemWithReason(rawItem, config);
  return 'food' in mapped ? mapped.food : null;
}

export function mapCustomFoodItems(
  rawItems: readonly unknown[],
  config: Pick<CustomFoodSourceConfig, 'fieldMap' | 'nutritionBasis'>
): { foods: MappedProviderFood[]; skippedCount: number; warnings: string[] } {
  const foods: MappedProviderFood[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;
  rawItems.forEach((rawItem, index) => {
    const mapped = mapItemWithReason(rawItem, config);
    if ('food' in mapped) {
      foods.push(mapped.food);
      return;
    }
    skippedCount += 1;
    if (warnings.length < 10) {
      warnings.push(`Item ${index + 1} skipped: ${mapped.error}.`);
    }
  });
  return { foods, skippedCount, warnings };
}

function mapPolicyError(error: unknown): CustomFoodSourceError {
  if (error instanceof CustomFoodSourceError) return error;
  if (error instanceof OutboundUrlShapeError) {
    return new CustomFoodSourceError(
      'Custom food source URL must be a valid http(s) URL without embedded credentials or a fragment.',
      400
    );
  }
  if (error instanceof OutboundUrlBlockedError) {
    return new CustomFoodSourceError(
      'Custom food source URL is not allowed. Private or local network addresses are blocked unless private network food providers are enabled.',
      403
    );
  }
  return new CustomFoodSourceError(
    'Custom food source URL could not be validated.',
    400
  );
}

async function resolveNetworkPolicy(): Promise<AiNetworkPolicy> {
  // The source is instance-wide, so its URL is held to the operator's
  // food-provider network policy (never the configuring admin's own LAN
  // exemption): private addresses need the explicit network setting or env.
  return resolveFoodProviderNetworkPolicy(false);
}

export async function validateCustomFoodSourceUrlTemplate(
  searchUrlTemplate: string
): Promise<void> {
  const policy = await resolveNetworkPolicy();
  const sampleUrl = searchUrlTemplate
    .split('{{query}}')
    .join(encodeURIComponent('apple'));
  try {
    const parsed = assertOutboundUrlShapeAndLiteralAllowed(sampleUrl, policy);
    await resolveHostnameForOutboundConnection(parsed.hostname, policy);
  } catch (error) {
    throw mapPolicyError(error);
  }
}

function assertValidHeaders(headers: Record<string, string>): void {
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) || /[\r\n]/.test(value)) {
      throw new CustomFoodSourceError(
        `Header "${name}" is not a valid HTTP header.`,
        400
      );
    }
  }
}

function resolveHeadersForSave(
  inputHeaders: Record<string, string> | undefined,
  existingHeaders: Record<string, string>
): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [name, value] of Object.entries(inputHeaders ?? {})) {
    if (value === CUSTOM_FOOD_SOURCE_MASKED_SECRET) {
      if (existingHeaders[name] === undefined) {
        throw new CustomFoodSourceError(
          `Header "${name}" has no saved value to keep.`,
          400
        );
      }
      resolved[name] = existingHeaders[name];
    } else {
      resolved[name] = value;
    }
  }
  assertValidHeaders(resolved);
  return resolved;
}

async function decryptHeadersFromRow(
  row: Pick<
    CustomFoodSourceConfigRow,
    'headers_ciphertext' | 'headers_iv' | 'headers_auth_tag'
  >
): Promise<Record<string, string>> {
  if (!row.headers_ciphertext || !row.headers_iv || !row.headers_auth_tag) {
    return {};
  }
  try {
    const plain = await decrypt(
      row.headers_ciphertext,
      row.headers_iv,
      row.headers_auth_tag,
      ENCRYPTION_KEY
    );
    if (!plain) return {};
    const parsed: unknown = JSON.parse(plain);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (typeof value === 'string') headers[key] = value;
    }
    return headers;
  } catch (error) {
    log(
      'warn',
      `Custom food source headers could not be decrypted: ${error instanceof Error ? error.message : String(error)}`
    );
    return {};
  }
}

function maskHeaders(
  headers: Record<string, string>
): Record<string, string> | undefined {
  const names = Object.keys(headers);
  if (names.length === 0) return undefined;
  const masked: Record<string, string> = {};
  for (const name of names) masked[name] = CUSTOM_FOOD_SOURCE_MASKED_SECRET;
  return masked;
}

async function decodeConfigRow(
  row: CustomFoodSourceConfigRow
): Promise<CustomFoodSourceConfig> {
  const headers = await decryptHeadersFromRow(row);
  const fieldMapResult = CustomFoodSourceFieldMapSchema.safeParse(
    row.field_map ?? {}
  );
  const config: CustomFoodSourceConfig = {
    name: row.name,
    searchUrlTemplate: row.search_url_template,
    method: row.method === 'POST' ? 'POST' : 'GET',
    bodyTemplate: row.body_template,
    resultsPath: row.results_path ?? '',
    fieldMap: fieldMapResult.success ? fieldMapResult.data : {},
    nutritionBasis:
      row.nutrition_basis === 'per100g' ? 'per100g' : 'perServing',
  };
  if (Object.keys(headers).length > 0) config.headers = headers;
  return config;
}

export async function getFullConfig(): Promise<CustomFoodSourceConfig | null> {
  const row = await customFoodSourceRepository.getConfigRow();
  if (!row) return null;
  return decodeConfigRow(row);
}

export async function getAdminConfig(): Promise<CustomFoodSourceConfigResponse> {
  const row = await customFoodSourceRepository.getConfigRow();
  if (!row) return { configured: false, config: null, updatedAt: null };
  const config = await decodeConfigRow(row);
  const responseConfig: CustomFoodSourceConfig = { ...config };
  if (config.headers) {
    const masked = maskHeaders(config.headers);
    if (masked) responseConfig.headers = masked;
    else delete responseConfig.headers;
  }
  return {
    configured: true,
    config: responseConfig,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function saveCustomFoodSourceConfig(
  input: CustomFoodSourceConfig,
  adminUserId: string
): Promise<CustomFoodSourceConfigResponse> {
  const validated = CustomFoodSourceConfigSchema.parse(input);
  await validateCustomFoodSourceUrlTemplate(validated.searchUrlTemplate);

  const existing = await customFoodSourceRepository.getConfigRow();
  const existingHeaders = existing ? await decryptHeadersFromRow(existing) : {};
  const resolvedHeaders = resolveHeadersForSave(
    validated.headers,
    existingHeaders
  );

  let headersCiphertext: string | null = null;
  let headersIv: string | null = null;
  let headersAuthTag: string | null = null;
  if (Object.keys(resolvedHeaders).length > 0) {
    const encrypted = await encrypt(
      JSON.stringify(resolvedHeaders),
      ENCRYPTION_KEY
    );
    headersCiphertext = encrypted.encryptedText;
    headersIv = encrypted.iv;
    headersAuthTag = encrypted.tag;
  }

  await customFoodSourceRepository.upsertConfigRow({
    name: validated.name,
    searchUrlTemplate: validated.searchUrlTemplate,
    method: validated.method ?? 'GET',
    headersCiphertext,
    headersIv,
    headersAuthTag,
    bodyTemplate: validated.bodyTemplate?.trim()
      ? validated.bodyTemplate
      : null,
    resultsPath: validated.resultsPath?.trim() ?? '',
    fieldMap: { ...(validated.fieldMap ?? {}) },
    nutritionBasis: validated.nutritionBasis ?? 'perServing',
    updatedByUserId: adminUserId,
  });

  await customFoodSourceRepository.upsertGlobalProvider({
    name: validated.name,
    adminUserId,
  });

  return getAdminConfig();
}

export async function deleteCustomFoodSourceConfig(): Promise<CustomFoodSourceConfigResponse> {
  await customFoodSourceRepository.deleteConfigRow();
  await customFoodSourceRepository.deleteGlobalCustomProvider();
  return { configured: false, config: null, updatedAt: null };
}

function buildRequest(
  config: CustomFoodSourceConfig,
  query: string
): {
  url: URL;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
} {
  const encodedQuery = encodeURIComponent(query);
  const method = config.method === 'POST' ? 'POST' : 'GET';
  const targetUrl = config.searchUrlTemplate
    .split('{{query}}')
    .join(encodedQuery);
  const url = parseOutboundHttpUrl(targetUrl);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'SparkyFitness/1.0',
    ...(config.headers ?? {}),
  };
  assertValidHeaders(headers);

  let body: string | undefined;
  if (method === 'POST') {
    const hasContentType = Object.keys(headers).some(
      (name) => name.toLowerCase() === 'content-type'
    );
    if (!hasContentType) headers['Content-Type'] = 'application/json';
    const template = config.bodyTemplate?.trim()
      ? config.bodyTemplate
      : '{"query":"{{query}}"}';
    body = template.split('{{query}}').join(encodedQuery);
  }

  return { url, method, headers, body };
}

async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number
): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new CustomFoodSourceError(
      'Custom food source response is too large.',
      502
    );
  }
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new CustomFoodSourceError(
        'Custom food source response is too large.',
        502
      );
    }
    return buffer.toString('utf8');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new CustomFoodSourceError(
          'Custom food source response is too large.',
          502
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString(
    'utf8'
  );
}

async function fetchCustomFoodSourceJson(
  config: CustomFoodSourceConfig,
  query: string,
  options?: { signal?: AbortSignal }
): Promise<unknown> {
  const policy = await resolveNetworkPolicy();

  try {
    const request = buildRequest(config, query);
    assertOutboundUrlShapeAndLiteralAllowed(request.url.toString(), policy);

    const timeoutSignal = AbortSignal.timeout(CUSTOM_FOOD_SOURCE_TIMEOUT_MS);
    const signal = options?.signal
      ? AbortSignal.any([timeoutSignal, options.signal])
      : timeoutSignal;
    const guardedFetch = createGuardedFetch(policy);

    const response = await guardedFetch(request.url.toString(), {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal,
    });

    if (response.status >= 300 && response.status < 400) {
      throw new CustomFoodSourceError(
        'Custom food source returned a redirect, which is not allowed.',
        502
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new CustomFoodSourceError(
        `Custom food source rejected the request (status ${response.status}).`,
        502
      );
    }
    if (!response.ok) {
      throw new CustomFoodSourceError(
        `Custom food source returned status ${response.status}.`,
        502
      );
    }

    const text = await readResponseTextWithLimit(
      response,
      CUSTOM_FOOD_SOURCE_MAX_RESPONSE_BYTES
    );
    try {
      return JSON.parse(text);
    } catch {
      throw new CustomFoodSourceError(
        'Custom food source returned invalid JSON.',
        502
      );
    }
  } catch (error) {
    if (error instanceof CustomFoodSourceError) throw error;
    const blocked = getOutboundUrlBlockedError(error);
    if (blocked) {
      throw new CustomFoodSourceError(
        'Custom food source URL resolves to a private or internal address.',
        403
      );
    }
    if (error instanceof OutboundUrlShapeError) {
      throw mapPolicyError(error);
    }
    if (
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new CustomFoodSourceError(
        'Custom food source request timed out.',
        504
      );
    }
    log(
      'warn',
      `Custom food source request failed: ${error instanceof Error ? error.message : String(error)}`
    );
    throw new CustomFoodSourceError('Custom food source is unavailable.', 502);
  }
}

export interface CustomFoodSourceSearchResult {
  foods: MappedProviderFood[];
  rawItemCount: number;
  skippedCount: number;
  warnings: string[];
}

export async function searchCustomFoodSource(
  config: CustomFoodSourceConfig,
  query: string,
  options?: { signal?: AbortSignal }
): Promise<CustomFoodSourceSearchResult> {
  const payload = await fetchCustomFoodSourceJson(config, query, options);
  const extraction = extractCustomFoodItems(payload, config.resultsPath);
  const mapped = mapCustomFoodItems(extraction.items, config);
  return {
    foods: mapped.foods,
    rawItemCount: extraction.items.length,
    skippedCount: mapped.skippedCount,
    warnings: [
      ...(extraction.warning ? [extraction.warning] : []),
      ...mapped.warnings,
    ],
  };
}

export async function testCustomFoodSource(
  request: CustomFoodSourceTestRequest
): Promise<CustomFoodSourceTestResponse> {
  const query = request.sampleQuery || 'apple';
  const savedConfig = await getFullConfig();

  let config: CustomFoodSourceConfig;
  if (request.config) {
    await validateCustomFoodSourceUrlTemplate(request.config.searchUrlTemplate);
    const savedHeaders = savedConfig?.headers ?? {};
    const resolvedHeaders = resolveHeadersForSave(
      request.config.headers,
      savedHeaders
    );
    config = { ...request.config };
    if (Object.keys(resolvedHeaders).length > 0)
      config.headers = resolvedHeaders;
    else delete config.headers;
  } else {
    if (!savedConfig) {
      throw new CustomFoodSourceError(
        'Custom food source is not configured yet.',
        400
      );
    }
    config = savedConfig;
  }

  const result = await searchCustomFoodSource(config, query);
  return {
    query,
    results: result.foods.slice(
      0,
      CUSTOM_FOOD_SOURCE_PREVIEW_LIMIT
    ) as unknown as CustomFoodSourceTestResponse['results'],
    rawItemCount: result.rawItemCount,
    mappedCount: result.foods.length,
    skippedCount: result.skippedCount,
    warnings: result.warnings,
  };
}

export default {
  getFullConfig,
  getAdminConfig,
  saveCustomFoodSourceConfig,
  deleteCustomFoodSourceConfig,
  searchCustomFoodSource,
  testCustomFoodSource,
  validateCustomFoodSourceUrlTemplate,
};
