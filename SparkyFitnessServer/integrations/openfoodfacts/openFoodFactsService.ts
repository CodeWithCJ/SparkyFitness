import {
  resolveOpenFoodFactsProvider,
  invalidateOpenFoodFactsSession,
  resolveOffFetch,
  DEFAULT_OFF_BASE_URL,
} from './openFoodFactsAuth.js';
import type { OpenFoodFactsCredentialScope } from './openFoodFactsAuth.js';
import { log } from '../../config/logging.js';
import {
  normalizeNutrientUnit,
  alcoholGramsForServing,
  isUkEuOpenFoodFactsProduct,
  toStoredTotalCarbs,
  type NutriScoreCategory,
} from '@workspace/shared';
import package$0 from '../../package.json' with { type: 'json' };
import { PARTIAL_SERVING_DATA } from '../../utils/foodRanking.js';
import {
  normalizeBarcode,
  normalizeServingUnit,
  altBarcode,
} from '../../utils/foodUtils.js';
import {
  OPENFOODFACTS_INTERACTIVE_PRODUCT_READ_MAX_WAIT_MS,
  withOpenFoodFactsProductReadPermit,
} from '../../services/openFoodFactsProductReadRateLimitService.js';
const { name, version } = package$0;
const USER_AGENT = `${name}/${version} (https://github.com/CodeWithCJ/SparkyFitness)`;
const SEARCH_A_LICIOUS_URL = 'https://search.openfoodfacts.org/search';
const SEARCH_A_LICIOUS_RESULT_WINDOW = 10_000;
const OFF_HEADERS = {
  'User-Agent': USER_AGENT,
};
// Upstream availability is intermittent (the public API periodically answers
// very slowly or not at all under load). Bound every outbound call so a hung
// provider request cannot hold the client request open indefinitely.
const OFF_FETCH_TIMEOUT_MS = 10_000;

/** Identifies timeout-shaped errors emitted by Node fetch implementations. */
function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'TimeoutError' ||
      error.name === 'AbortError' ||
      error.message.includes('timed out'))
  );
}

/** Runs one OFF request with a hard wall-clock timeout. */
async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = OFF_FETCH_TIMEOUT_MS,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  try {
    init.signal?.throwIfAborted();
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    return await fetchImpl(url, {
      ...init,
      signal: init.signal
        ? AbortSignal.any([init.signal, timeoutSignal])
        : timeoutSignal,
    });
  } catch (error) {
    init.signal?.throwIfAborted();
    if (isTimeoutError(error)) {
      log(
        'warn',
        `OpenFoodFacts request timed out after ${timeoutMs}ms: ${url}`
      );
      throw Object.assign(new Error('OpenFoodFacts request timed out'), {
        status: 504,
      });
    }
    throw error;
  }
}

const OFF_FIELDS = [
  'product_name',
  'product_name_en',
  'brands',
  'code',
  'serving_size',
  'serving_quantity',
  'serving_quantity_unit',
  'product_quantity_unit',
  'nutriments',
  'countries_tags',
  'allergens_tags',
  'traces_tags',
  'nutriscore_grade',
  'categories_tags',
  // Product photos: front image preferred, plain image_url as fallback.
  'image_front_url',
  'image_url',
];

const OFF_CORE_NUTRIENT_100G_KEYS = [
  'energy-kcal_100g',
  'energy-kj_100g',
  'energy_100g',
  'proteins_100g',
  'carbohydrates_100g',
  'fat_100g',
] as const;
const OFF_CORE_NUTRIENT_SERVING_KEYS = [
  'energy-kcal_serving',
  'energy-kj_serving',
  'energy_serving',
  'proteins_serving',
  'carbohydrates_serving',
  'fat_serving',
] as const;
// Search-a-licious rejects the whole query when it names a field missing from
// its index; the exact per-document rule runs in hasUsableOffCoreNutrition
// after hydration (#3905).
const LEGACY_SEARCH_BATCH_SIZE = 100;
const LEGACY_SEARCH_MAX_BATCHES = 10;

interface OffProduct {
  [PARTIAL_SERVING_DATA]?: true;
  product_name?: string;
  product_name_en?: string;
  brands?: string;
  code?: string;
  serving_size?: string;
  // OFF sometimes sends it as text ("28"); read it with parseOffNumber.
  serving_quantity?: number | string;
  serving_quantity_unit?: string;
  product_quantity_unit?: string;
  nutriments?: Record<string, unknown>;
  allergens_tags?: string[];
  traces_tags?: string[];
  image_front_url?: string;
  image_url?: string;
  nutriscore_grade?: string;
  categories_tags?: string[];
  [key: string]: unknown;
}

interface LegacyOffSearchResponse {
  products?: OffProduct[];
  page?: number;
  page_size?: number;
  count?: number;
}

interface SearchALiciousHit extends Omit<OffProduct, 'brands'> {
  brands?: string | string[];
}

interface SearchALiciousResponse {
  hits: SearchALiciousHit[];
  page?: number;
  page_size?: number;
  count?: number;
  is_count_exact?: boolean;
}

interface ProductOpenerSearchResponse {
  products: OffProduct[];
}

/** Narrows untrusted JSON values to non-null objects. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Parses an upstream JSON response and rejects data outside its schema. */
async function parseSearchResponse<T>(
  response: Response,
  isValid: (value: unknown) => value is T
): Promise<T> {
  try {
    const data: unknown = await response.json();
    if (isValid(data)) return data;
  } catch {
    // Normalize JSON/parser errors so an upstream HTML body is never exposed.
  }

  throw new Error(
    `OpenFoodFacts search returned an invalid response (HTTP ${response.status || 200})`
  );
}

/** Validates the minimum legacy Product Opener search response shape. */
function isLegacySearchResponse(
  value: unknown
): value is LegacyOffSearchResponse & { products: OffProduct[] } {
  return isRecord(value) && Array.isArray(value.products);
}

/** Validates Search-a-licious hits and its optional count-accuracy flag. */
function isSearchALiciousResponse(
  value: unknown
): value is SearchALiciousResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.hits) &&
    value.hits.every(isRecord) &&
    (value.is_count_exact === undefined ||
      typeof value.is_count_exact === 'boolean')
  );
}

/** Validates every product returned by the Product Opener bulk endpoint. */
function isProductOpenerSearchResponse(
  value: unknown
): value is ProductOpenerSearchResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.products) &&
    value.products.every(isRecord)
  );
}

/** Normalizes names and brands for accent-insensitive token matching. */
function normalizeSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Stably promotes hits that cover the complete query phrase and tokens. */
/** The brand and name words of a hit, normalized like the query. */
function hitSearchTokens(hit: SearchALiciousHit, language: string): string[] {
  const brand = Array.isArray(hit.brands)
    ? hit.brands.join(' ')
    : hit.brands || '';
  const localizedName = hit[`product_name_${language}`];
  // Decoded like the imported name, so "&amp;" doesn't add an "amp" token.
  return normalizeSearchText(
    decodeHtmlEntities(
      [
        brand,
        typeof localizedName === 'string' ? localizedName : '',
        hit.product_name || '',
        hit.product_name_en || '',
      ].join(' ')
    )
  )
    .split(' ')
    .filter(Boolean);
}

function rankSearchHits(
  hits: SearchALiciousHit[],
  query: string,
  language: string
): SearchALiciousHit[] {
  const normalizedQuery = normalizeSearchText(query);
  const phraseTokens = normalizedQuery.split(' ').filter(Boolean);
  const queryTokens = [...new Set(phraseTokens)];
  if (!normalizedQuery || queryTokens.length === 0) return hits;

  return hits
    .map((hit, index) => {
      const searchableTokens = hitSearchTokens(hit, language);
      const candidateTokens = new Set(searchableTokens);
      const tokenCoverage =
        queryTokens.filter((token) => candidateTokens.has(token)).length /
        queryTokens.length;
      const phraseBoost = searchableTokens.some((_, start) =>
        phraseTokens.every(
          (token, offset) => searchableTokens[start + offset] === token
        )
      )
        ? 2
        : 0;

      return { hit, index, score: phraseBoost + tokenCoverage };
    })
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ hit }) => hit);
}

/**
 * Resolves the session and base URL once for an OFF lookup, falling back to
 * the public provider when an optional provider cannot be resolved.
 */
async function resolveOffRequestContext(
  authenticatedUserId?: string,
  providerId?: string,
  credentialScope: OpenFoodFactsCredentialScope = 'personal'
): Promise<{ sessionCookie: string | null; baseUrl: string }> {
  if (!authenticatedUserId || !providerId) {
    return { sessionCookie: null, baseUrl: DEFAULT_OFF_BASE_URL };
  }
  try {
    const { session, baseUrl } = await resolveOpenFoodFactsProvider(
      authenticatedUserId,
      providerId,
      credentialScope
    );
    return { sessionCookie: session, baseUrl };
  } catch (error) {
    log('debug', 'OpenFoodFacts: provider resolution failed:', error);
    return { sessionCookie: null, baseUrl: DEFAULT_OFF_BASE_URL };
  }
}

/**
 * Fetches an OFF endpoint with optional session authentication. A retry after
 * an authenticated 429/5xx shares the original request's absolute deadline.
 */
async function fetchOpenFoodFacts(
  url: string,
  {
    authenticatedUserId,
    providerId,
    sessionCookie,
    timeoutMs = OFF_FETCH_TIMEOUT_MS,
    rateLimitProductRead = false,
    signal,
  }: {
    authenticatedUserId?: string;
    providerId?: string;
    sessionCookie?: string | null;
    timeoutMs?: number;
    rateLimitProductRead?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<Response> {
  signal?.throwIfAborted();
  // The unauthenticated retry shares this request's deadline, so a 429/5xx
  // answered near the end of the budget cannot double the wall-clock time.
  const requestDeadline = Date.now() + timeoutMs;
  const remainingBudget = Math.max(0, requestDeadline - Date.now());
  const fetchImpl = await resolveOffFetch(authenticatedUserId, remainingBudget);
  signal?.throwIfAborted();
  const baseHeaders = { ...OFF_HEADERS };

  const headers = sessionCookie
    ? { ...baseHeaders, Cookie: `session=${sessionCookie}` }
    : baseHeaders;

  const performGet = async (
    requestHeaders: Record<string, string>
  ): Promise<Response> => {
    const operation = (): Promise<Response> => {
      signal?.throwIfAborted();
      const remainingTimeoutMs = requestDeadline - Date.now();
      if (remainingTimeoutMs <= 0) {
        log('warn', `OpenFoodFacts request deadline exhausted: ${url}`);
        return Promise.reject(
          Object.assign(new Error('OpenFoodFacts request timed out'), {
            status: 504,
          })
        );
      }
      return fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers: requestHeaders,
          redirect: 'manual',
          signal,
        },
        remainingTimeoutMs,
        fetchImpl
      );
    };

    if (!rateLimitProductRead) return operation();
    const remainingWaitBudget = Math.max(0, requestDeadline - Date.now());
    return withOpenFoodFactsProductReadPermit(operation, {
      maxWaitMs: Math.min(
        OPENFOODFACTS_INTERACTIVE_PRODUCT_READ_MAX_WAIT_MS,
        remainingWaitBudget
      ),
    });
  };

  const response = await performGet(headers);
  signal?.throwIfAborted();

  if (sessionCookie && (response.status === 429 || response.status >= 500)) {
    log(
      'warn',
      `OpenFoodFacts: ${response.status} with session cookie — invalidating and retrying unauthenticated`
    );
    if (authenticatedUserId && providerId) {
      invalidateOpenFoodFactsSession(authenticatedUserId, providerId);
    }
    const remainingTimeoutMs = requestDeadline - Date.now();
    if (remainingTimeoutMs <= 0) {
      log('warn', `OpenFoodFacts retry deadline exhausted: ${url}`);
      throw Object.assign(new Error('OpenFoodFacts request timed out'), {
        status: 504,
      });
    }
    return performGet(baseHeaders);
  }

  return response;
}

/** Returns the equivalent UPC-A or zero-padded EAN-13 barcode, when present. */
function offCodeAliases(code: string): string[] {
  if (/^\d{12}$/.test(code)) return ['0' + code];
  if (/^0\d{12}$/.test(code)) return [code.slice(1)];
  return [];
}

/** Converts a Search-a-licious hit into the Product Opener product shape. */
function productFromSearchHit(hit: SearchALiciousHit): OffProduct {
  const rawCountries = (hit as { countries?: unknown }).countries;
  const countriesTags =
    hit.countries_tags ??
    (Array.isArray(rawCountries)
      ? rawCountries.filter((c): c is string => typeof c === 'string')
      : typeof rawCountries === 'string'
        ? rawCountries
            .split(',')
            .map((c) => c.trim())
            .filter(Boolean)
        : undefined);
  return {
    ...hit,
    ...(countriesTags ? { countries_tags: countriesTags } : {}),
    brands: Array.isArray(hit.brands) ? hit.brands.join(', ') : hit.brands,
  };
}

// Search-a-licious does not index serving fields, so an unhydrated hit maps to
// a 100 g reference whatever the label says.
function indexOnlyProduct(hit: SearchALiciousHit): OffProduct {
  return { ...productFromSearchHit(hit), [PARTIAL_SERVING_DATA]: true };
}

/**
 * Refreshes ranked hits in one Product Opener bulk request while preserving
 * every original hit when hydration is partial or unavailable.
 */
async function hydrateSearchHits(
  hits: SearchALiciousHit[],
  fields: string[],
  language: string,
  requestContext: {
    authenticatedUserId?: string;
    providerId?: string;
    sessionCookie: string | null;
    baseUrl: string;
  }
): Promise<OffProduct[]> {
  const codes = [
    ...new Set(
      hits
        .map((hit) => String(hit.code || '').trim())
        .filter((code) => code.length > 0)
    ),
  ];
  if (codes.length === 0) return hits.map(indexOnlyProduct);

  // Ask for both barcode forms so the bulk lookup also finds products Product
  // Opener stores under the sibling UPC-A/EAN-13 representation.
  const requestCodes = [
    ...new Set(codes.flatMap((code) => [code, ...offCodeAliases(code)])),
  ];
  const fieldsParam = fields.join(',');
  const batchUrl = `${requestContext.baseUrl}/api/v2/search?code=${requestCodes
    .map(encodeURIComponent)
    .join(
      ','
    )}&fields=${fieldsParam}&page_size=${requestCodes.length}&lc=${language}`;
  let currentProducts: OffProduct[] = [];
  try {
    const batchResponse = await fetchOpenFoodFacts(batchUrl, requestContext);
    if (!batchResponse.ok) {
      throw new Error(
        `OpenFoodFacts bulk hydration failed (HTTP ${batchResponse.status})`
      );
    }
    const batchData = await parseSearchResponse(
      batchResponse,
      isProductOpenerSearchResponse
    );
    currentProducts = batchData.products;
  } catch (error) {
    // Search-a-licious already returned complete product records. Hydration is
    // only a freshness improvement, so a separate Product Opener outage must
    // not turn a successful search into an error or a rate-limited fan-out.
    log(
      'warn',
      `OpenFoodFacts bulk hydration unavailable: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const productsByCode = new Map(
    currentProducts
      .filter((product) => product.code)
      .map((product) => [String(product.code).trim(), product])
  );
  // Product Opener may store a product under its UPC-A/EAN-13 sibling form,
  // while Search-a-licious indexes the other one. Without this fallback such
  // hits silently vanish from the result list ("intermittently no results").
  const lookupProduct = (code: string): OffProduct | undefined =>
    productsByCode.get(code) ??
    offCodeAliases(code)
      .map((alias) => productsByCode.get(alias))
      .find((product) => product !== undefined);
  return hits.map((hit) => {
    const code = String(hit.code || '').trim();
    const currentProduct = code ? lookupProduct(code) : undefined;

    // The full-text index can still hold nutrition while Product Opener is
    // temporarily stale or incomplete. Keep the qualified ranked hit in that
    // case so hydration cannot underfill an otherwise valid search page.
    return currentProduct && hasUsableOffCoreNutrition(currentProduct)
      ? currentProduct
      : indexOnlyProduct(hit);
  });
}

/** Builds pagination that respects inexact counts and the 10,000-hit window. */
function getSearchALiciousPagination(
  data: SearchALiciousResponse,
  requestedPage: number,
  requestedPageSize: number
) {
  const page = data.page || requestedPage;
  const pageSize = data.page_size || requestedPageSize;
  const loadedThrough = (page - 1) * pageSize + data.hits.length;
  const nextPageFitsWindow =
    (page + 1) * pageSize <= SEARCH_A_LICIOUS_RESULT_WINDOW;

  if (data.is_count_exact === false) {
    const hasMore = data.hits.length === pageSize && nextPageFitsWindow;
    return {
      page,
      pageSize,
      totalCount: loadedThrough + (hasMore ? 1 : 0),
      hasMore,
    };
  }

  const totalCount = Math.min(
    data.count ?? loadedThrough,
    SEARCH_A_LICIOUS_RESULT_WINDOW
  );
  return {
    page,
    pageSize,
    totalCount,
    hasMore: page * pageSize < totalCount && nextPageFitsWindow,
  };
}

/** Searches either public Search-a-licious or a custom legacy OFF provider. */
/** One Search-a-licious request for free text plus the core-nutrition filter. */
async function requestSearchALicious(
  text: string,
  page: number,
  pageSize: number,
  language: string,
  fields: string[],
  timeoutMs: number = OFF_FETCH_TIMEOUT_MS
): Promise<SearchALiciousResponse> {
  const langs = language === 'en' ? ['en'] : [language, 'en'];
  const response = await fetchWithTimeout(
    SEARCH_A_LICIOUS_URL,
    {
      method: 'POST',
      headers: {
        ...OFF_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        // Do not pre-filter by index nutriments (#3905): many valid products
        // (especially non-US catalogues) lack nutriments in Search-a-licious
        // but carry complete nutrition on Product Opener. Post-hydration
        // hasUsableOffCoreNutrition enforces the nutrition requirement.
        q: text,
        page,
        page_size: pageSize,
        boost_phrase: true,
        langs,
        fields,
      }),
    },
    timeoutMs
  );
  if (!response.ok) {
    log(
      'error',
      `OpenFoodFacts Search-a-licious request failed with HTTP ${response.status}`
    );
    throw new Error(`OpenFoodFacts search failed (HTTP ${response.status})`);
  }
  return parseSearchResponse(response, isSearchALiciousResponse);
}

/** At most this many query words are tried as the brand. */
const BRAND_RETRY_MAX_WORDS = 3;
/**
 * Brand hits added to page 1. Kept small whatever the page size, since they
 * join the page's own hits in one hydration request.
 */
const BRAND_RETRY_MAX_HITS = 20;

/**
 * Matches plain brand names and Search-a-licious 2.0 `xx:` taxonomy ids
 * (lowercase and capitalized, since some ids keep initial capitals — #4863).
 */
function brandFieldClause(brandWord: string): string {
  const capitalized = brandWord[0].toUpperCase() + brandWord.slice(1);
  const terms = [
    `brands:${brandWord}`,
    `brands:"xx:${brandWord}"`,
    ...(capitalized !== brandWord ? [`brands:"xx:${capitalized}"`] : []),
  ];
  return `(${terms.join(' OR ')})`;
}

/**
 * Search-a-licious matches any of the words, so "kirkland bagel" fills the
 * page with products named Kirkland and leaves the Kirkland bagels far down.
 * When no hit has every word, ask again with one word at a time as the brand
 * (`(brands:kirkland OR brands:"xx:kirkland" OR brands:"xx:Kirkland") bagel`)
 * and return the first answer with hits. The words come from
 * normalizeSearchText, letters and digits only, so the person's text cannot
 * add query syntax. A failed retry returns nothing: the plain search already
 * answered.
 */
async function searchBrandHits(
  hits: SearchALiciousHit[],
  query: string,
  language: string,
  fields: string[]
): Promise<SearchALiciousHit[]> {
  const words = [
    ...new Set(normalizeSearchText(query).split(' ').filter(Boolean)),
  ];
  if (words.length < 2) return [];
  const hasEveryWord = hits.some((hit) => {
    const tokens = new Set(hitSearchTokens(hit, language));
    return words.every((word) => tokens.has(word));
  });
  if (hasEveryWord) return [];

  // One deadline for every try, so the retries together never hold page 1
  // longer than a single request could.
  const deadline = Date.now() + OFF_FETCH_TIMEOUT_MS;
  try {
    for (const brandWord of words.slice(0, BRAND_RETRY_MAX_WORDS)) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) break;
      const rest = words.filter((word) => word !== brandWord).join(' ');
      const data = await requestSearchALicious(
        `${brandFieldClause(brandWord)} ${rest}`,
        1,
        BRAND_RETRY_MAX_HITS,
        language,
        fields,
        remainingMs
      );
      if (data.hits.length > 0) return data.hits;
    }
  } catch (error) {
    log('warn', 'OpenFoodFacts brand search unavailable:', error);
  }
  return [];
}

/**
 * True for Open Food Facts' own sites: the default world site and the country
 * and language ones (au., fr., uk. ...). They share one database, and their
 * legacy /cgi/search.pl full-text search now answers HTTP 503, so they must use
 * Search-a-licious like the default does. Barcode and product reads still go to
 * the chosen site. Anything else is treated as a self-hosted Product Opener.
 */
function isPublicOpenFoodFactsHost(baseUrl: string): boolean {
  if (
    baseUrl.replace(/\/+$/, '') === DEFAULT_OFF_BASE_URL.replace(/\/+$/, '')
  ) {
    return true;
  }
  try {
    const { hostname } = new URL(baseUrl);
    return (
      hostname === 'openfoodfacts.org' ||
      hostname.endsWith('.openfoodfacts.org')
    );
  } catch {
    return false;
  }
}

async function searchOpenFoodFacts(
  query: string,
  page = 1,
  language = 'en',
  authenticatedUserId?: string,
  providerId?: string,
  pageSize = 20,
  credentialScope: OpenFoodFactsCredentialScope = 'personal'
): Promise<{
  products: OffProduct[];
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    hasMore: boolean;
  };
}> {
  try {
    const fieldSet = new Set(OFF_FIELDS);
    if (language !== 'en') {
      fieldSet.add(`product_name_${language}`);
    }
    const fields = [...fieldSet];
    const { sessionCookie, baseUrl } = await resolveOffRequestContext(
      authenticatedUserId,
      providerId,
      credentialScope
    );

    // Search-a-licious is Open Food Facts' relevance-ranked full-text search
    // API. Custom/self-hosted Product Opener instances do not necessarily run
    // it, so preserve their legacy local search endpoint.
    if (!isPublicOpenFoodFactsHost(baseUrl)) {
      // Legacy Product Opener combines multiple nutriment filters with AND, so
      // it cannot express the same energy-or-macro rule as
      // hasUsableOffCoreNutrition. Scan provider pages in larger batches and
      // apply the rule before slicing the requested page. The one-item
      // lookahead keeps hasMore truthful without scanning an entire catalogue.
      const requestedStart = (page - 1) * pageSize;
      const requestedEnd = page * pageSize;
      const usableProducts: OffProduct[] = [];
      const scanDeadline = Date.now() + OFF_FETCH_TIMEOUT_MS;
      let providerPage = 1;
      let hasMoreCandidates = true;

      while (hasMoreCandidates && usableProducts.length <= requestedEnd) {
        const remainingTimeoutMs = scanDeadline - Date.now();
        if (
          providerPage > LEGACY_SEARCH_MAX_BATCHES ||
          remainingTimeoutMs <= 0
        ) {
          throw Object.assign(
            new Error('OpenFoodFacts legacy search scan limit reached'),
            { status: 504, statusCode: 504 }
          );
        }
        const searchUrl = `${baseUrl}/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=${LEGACY_SEARCH_BATCH_SIZE}&page=${providerPage}&fields=${fields.join(',')}&lc=${language}`;
        const response = await fetchOpenFoodFacts(searchUrl, {
          authenticatedUserId,
          providerId,
          sessionCookie,
          timeoutMs: remainingTimeoutMs,
        });
        if (!response.ok) {
          log(
            'error',
            `OpenFoodFacts legacy search failed with HTTP ${response.status}`
          );
          throw new Error(
            `OpenFoodFacts search failed (HTTP ${response.status})`
          );
        }
        const data = await parseSearchResponse(
          response,
          isLegacySearchResponse
        );
        usableProducts.push(...data.products.filter(hasUsableOffCoreNutrition));

        const providerPageSize =
          typeof data.page_size === 'number' && data.page_size > 0
            ? data.page_size
            : LEGACY_SEARCH_BATCH_SIZE;
        const providerCount =
          typeof data.count === 'number' && data.count >= 0 ? data.count : null;
        hasMoreCandidates =
          data.products.length > 0 &&
          (providerCount !== null
            ? providerPage * providerPageSize < providerCount
            : data.products.length === providerPageSize);
        providerPage += 1;
      }

      const hasMore = usableProducts.length > requestedEnd;
      return {
        products: usableProducts.slice(requestedStart, requestedEnd),
        pagination: {
          page,
          pageSize,
          totalCount: usableProducts.length,
          hasMore,
        },
      };
    }

    if (page * pageSize > SEARCH_A_LICIOUS_RESULT_WINDOW) {
      throw Object.assign(
        new Error(
          `OpenFoodFacts search supports at most ${SEARCH_A_LICIOUS_RESULT_WINDOW} results`
        ),
        { status: 400, statusCode: 400 }
      );
    }

    const searchALiciousFields = fields.map((f) =>
      f === 'countries_tags' ? 'countries' : f
    );
    const data = await requestSearchALicious(
      query,
      page,
      pageSize,
      language,
      searchALiciousFields
    );
    const brandHits =
      page === 1
        ? await searchBrandHits(
            data.hits,
            query,
            language,
            searchALiciousFields
          )
        : [];
    // Brand hits are added to page 1 on top of its own hits, so no plain hit is
    // pushed off the page: page 2 starts at the plain offset as usual. A brand
    // hit already on this page is dropped; one whose plain copy ranks on a much
    // later page can show again there (web drops it when appending pages). A
    // hit without a code cannot be matched, so it is kept, as on plain pages.
    const seenCodes = new Set(
      data.hits.map((hit) => String(hit.code || '').trim()).filter(Boolean)
    );
    const newBrandHits = brandHits.filter((hit) => {
      const code = String(hit.code || '').trim();
      if (!code) return true;
      if (seenCodes.has(code)) return false;
      seenCodes.add(code);
      return true;
    });
    const rankedHits = rankSearchHits(
      [...newBrandHits, ...data.hits],
      query,
      language
    );
    const products = (
      await hydrateSearchHits(rankedHits, fields, language, {
        authenticatedUserId,
        providerId,
        sessionCookie,
        baseUrl,
      })
    ).filter(hasUsableOffCoreNutrition);
    const pagination = getSearchALiciousPagination(data, page, pageSize);
    return {
      products,
      // Brand hits are on this page but not in the plain count; without them
      // a plain search with no hits would report 0 next to the products shown.
      pagination: {
        ...pagination,
        totalCount: Math.max(pagination.totalCount, products.length),
      },
    };
  } catch (error) {
    log(
      'error',
      `Error searching OpenFoodFacts with query "${query}" in foodService:`,
      error
    );
    throw error;
  }
}
async function searchOpenFoodFactsByBarcodeFields(
  barcode: string,
  fields = OFF_FIELDS,
  language = 'en',
  authenticatedUserId?: string,
  providerId?: string,
  credentialScope: OpenFoodFactsCredentialScope = 'personal',
  signal?: AbortSignal
): Promise<{
  status: number;
  status_verbose: string;
  product?: OffProduct;
  [key: string]: unknown;
}> {
  try {
    signal?.throwIfAborted();
    const fieldSet = new Set(fields);
    if (language !== 'en') {
      fieldSet.add(`product_name_${language}`);
    }
    const finalFields = [...fieldSet];
    const fieldsParam = finalFields.join(',');
    const { sessionCookie, baseUrl } = await resolveOffRequestContext(
      authenticatedUserId,
      providerId,
      credentialScope
    );
    signal?.throwIfAborted();
    const searchUrl = `${baseUrl}/api/v2/product/${barcode}.json?fields=${fieldsParam}&lc=${language}`;
    const response = await fetchOpenFoodFacts(searchUrl, {
      authenticatedUserId,
      providerId,
      sessionCookie,
      rateLimitProductRead: true,
      signal,
    });
    signal?.throwIfAborted();
    if (!response.ok) {
      if (response.status === 404) {
        log(
          'debug',
          `OpenFoodFacts product not found for barcode "${barcode}"`
        );
        return { status: 0, status_verbose: 'product not found' };
      }
      const errorText = await response.text();
      signal?.throwIfAborted();
      log('error', 'OpenFoodFacts Barcode Fields Search API error:', errorText);
      throw new Error(`OpenFoodFacts API error (HTTP ${response.status})`);
    }
    let data = (await response.json()) as {
      status: number;
      status_verbose: string;
      product?: OffProduct;
      [key: string]: unknown;
    };
    signal?.throwIfAborted();

    if (data.status !== 1 || !data.product) {
      const alt = altBarcode(barcode);

      if (alt) {
        const altUrl = `${baseUrl}/api/v2/product/${alt}.json?fields=${fieldsParam}&lc=${language}`;
        const altResponse = await fetchOpenFoodFacts(altUrl, {
          authenticatedUserId,
          providerId,
          sessionCookie,
          rateLimitProductRead: true,
          signal,
        });
        signal?.throwIfAborted();
        if (altResponse.ok) {
          const altData = (await altResponse.json()) as {
            status: number;
            status_verbose: string;
            product?: OffProduct;
            [key: string]: unknown;
          };
          signal?.throwIfAborted();
          if (altData.status === 1 && altData.product) {
            data = altData;
          }
        }
      }
    }

    return data;
  } catch (error) {
    log(
      'error',
      `Error searching OpenFoodFacts with barcode "${barcode}" and fields "${fields.join(',')}" in foodService:`,
      error
    );
    throw error;
  }
}
function normalizeAllergenTags(tags: string[] | undefined): string[] | null {
  if (!tags || tags.length === 0) return null;
  return tags.map((t) => t.replace(/^[a-z]{2}:/, ''));
}

// Derives the serving unit OFF explicitly assigns to a product (e.g. 'ml' for
// a beverage, 'g' for a solid). This never infers liquid-vs-solid from the
// nutrient basis or any heuristic — it only reads units OFF itself declares,
// falling back to 'g' (today's behavior) when OFF gives no signal. This keeps
// solids from ever being mislabeled as ml and vice versa.
//
// Deliberately does NOT consult `nutrition_data_per`: that field records what
// the contributor selected in the data-entry form (often left at its default
// of "100g" even for liquids), not the product's physical unit.
function deriveOffServingUnit(product: OffProduct): string {
  if (product.serving_quantity_unit) {
    return normalizeServingUnit(product.serving_quantity_unit);
  }
  if (product.product_quantity_unit) {
    return normalizeServingUnit(product.product_quantity_unit);
  }
  // Last resort: pull a unit token out of the free-text serving_size string,
  // e.g. "1 portion (330 ml)" or "250 ml".
  if (typeof product.serving_size === 'string') {
    const match = product.serving_size.match(
      /([\d.,]+)\s*(ml|milliliters?|millilitres?|g|grams?|kg|l|liters?|litres?|oz|ounces?)\b/i
    );
    if (match) {
      return normalizeServingUnit(match[2]);
    }
  }
  // Nothing in the record states a unit. Grams is right for food and wrong for
  // every drink, and a product that reports an ABV is a drink: OpenFoodFacts
  // publishes beverages per 100 ml, so a beer imported as "100 g" is our
  // fallback showing through, not a mass the source actually claimed.
  return isOffLiquid(product) ? 'ml' : 'g';
}

/**
 * True when the record is a drink, judged only on evidence the record itself
 * carries: an alcohol reading (published as % vol), or a pack quantity already
 * measured in volume. Categories are not consulted -- they are free-text,
 * multilingual and frequently absent, so they would guess where these do not.
 */
function isOffLiquid(product: OffProduct): boolean {
  const nutriments = product.nutriments || {};
  const abv =
    parseOffNumber(nutriments['alcohol_100g']) ??
    parseOffNumber(nutriments['alcohol_serving']) ??
    parseOffNumber(nutriments['alcohol']);
  if (abv !== null && abv > 0) return true;
  const packUnit = product.product_quantity_unit;
  if (typeof packUnit === 'string') {
    const normalized = normalizeServingUnit(packUnit);
    if (normalized === 'ml' || normalized === 'l') return true;
  }
  return false;
}

// Metric units that must never become a household variant — they would just
// duplicate the metric default (e.g. "28 g (28 g)").
const METRIC_SERVING_UNITS = new Set(['g', 'ml', 'kg', 'l', 'oz']);

interface StatedWeight {
  amount: number;
  unit: 'g' | 'ml';
}

interface HouseholdServing {
  size: number | null;
  unit: string | null;
  // The weight its parentheses state, in g or ml; null when they state none
  // or state it in another unit ("16.9 fl oz").
  weight: StatedWeight | null;
}

const STATED_WEIGHT_UNITS: Record<
  string,
  { unit: 'g' | 'ml'; factor: number }
> = {
  mg: { unit: 'g', factor: 0.001 },
  g: { unit: 'g', factor: 1 },
  gr: { unit: 'g', factor: 1 },
  kg: { unit: 'g', factor: 1000 },
  ml: { unit: 'ml', factor: 1 },
  cl: { unit: 'ml', factor: 10 },
  dl: { unit: 'ml', factor: 100 },
  l: { unit: 'ml', factor: 1000 },
};

function parseOffStatedWeight(text: string): StatedWeight | null {
  const match = text.match(/^\s*(\d+(?:[.,]\d+)?)\s*([a-z]+)\s*$/i);
  if (!match) return null;
  const metric = STATED_WEIGHT_UNITS[normalizeServingUnit(match[2])];
  if (!metric) return null;
  return {
    amount: parseFloat(match[1].replace(',', '.')) * metric.factor,
    unit: metric.unit,
  };
}

// Extracts a household serving (e.g. "2 cookies") from OFF's free-text
// serving_size string when it also states the equivalent metric weight/volume
// in parentheses, e.g. "2 cookies (28 g)". null/null when there's no such
// descriptor, or the unit is itself metric.
function parseOffHouseholdServing(
  servingSize: string | undefined
): HouseholdServing {
  const none = { size: null, unit: null, weight: null };
  if (typeof servingSize !== 'string') return none;
  const match = servingSize.match(
    /^\s*([\d.,]+)\s+([^\d(][^(]*?)\s*\(([^)]*)\)\s*$/
  );
  if (!match) return none;
  const size = parseFloat(match[1].replace(',', '.'));
  const unit = normalizeServingUnit(match[2]);
  if (
    !Number.isFinite(size) ||
    size <= 0 ||
    !unit ||
    METRIC_SERVING_UNITS.has(unit)
  ) {
    return none;
  }
  return { size, unit, weight: parseOffStatedWeight(match[3]) };
}

// The household serving reuses the values of serving_quantity, so a weight in
// its own parentheses that is more than 5% away from it ("2 cookies (28 g)"
// with serving_quantity 100) leaves no way to tell which is right; the margin
// allows for a label rounding the weight it states. Grams are not compared
// with millilitres (a tablespoon of honey is 15 ml and weighs 21 g), and a
// weight the parser does not read, such as fl oz, is not compared either:
// serving_quantity, which OFF derives from this same text, stands.
function contradictsDeclaredServing(
  weight: StatedWeight | null,
  declaredServingQuantity: number,
  servingUnit: string
): boolean {
  if (!weight || weight.unit !== servingUnit) return false;
  return (
    Math.abs(weight.amount - declaredServingQuantity) >
    declaredServingQuantity * 0.05
  );
}

// OpenFoodFacts stores every nutrient's `*_100g` value in grams but exposes the
// label's display unit on `*_unit`. Convert grams to that unit (e.g. magnesium
// 0.018 g -> 18 mg) so matched custom nutrients carry sensible values, then
// scale to the variant's serving. Keyed by normalized nutrient name.
const GRAMS_TO_UNIT: Record<string, number> = {
  g: 1,
  mg: 1000,
  µg: 1000000,
  mcg: 1000000,
  ug: 1000000,
  ng: 1000000000,
  kg: 0.001,
};

// OFF ships several `*_100g` fields that are scores/estimates, not nutrients.
// They clutter the "add as alias" list and should never be offered, so skip them.
const OFF_NON_NUTRIENT_KEYS = new Set([
  'alcohol',
  'nova-group',
  'nutrition-score-fr',
  'nutrition-score-uk',
  'fruits-vegetables-nuts',
  'fruits-vegetables-nuts-estimate',
  'fruits-vegetables-nuts-estimate-from-ingredients',
  'fruits-vegetables-legumes-estimate-from-ingredients',
  'carbon-footprint',
  'carbon-footprint-from-known-ingredients',
]);

function parseOffNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = parseFloat(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** Returns true when OFF declares nutrition that the core mapper can use. */
function hasUsableOffCoreNutrition(product: OffProduct): boolean {
  if (!isRecord(product.nutriments)) return false;

  if (
    OFF_CORE_NUTRIENT_100G_KEYS.some(
      (key) => parseOffNumber(product.nutriments?.[key]) !== null
    )
  ) {
    return true;
  }

  const servingQuantity = parseOffNumber(product.serving_quantity);
  return (
    servingQuantity !== null &&
    servingQuantity > 0 &&
    OFF_CORE_NUTRIENT_SERVING_KEYS.some(
      (key) => parseOffNumber(product.nutriments?.[key]) !== null
    )
  );
}

/**
 * Returns true when OFF declares energy, protein, carbohydrates and fat. The
 * mapper turns a missing value into 0, so a product that passes only
 * hasUsableOffCoreNutrition can still map to a food with false zeros.
 */
function hasCompleteOffCoreNutrition(product: OffProduct): boolean {
  const nutriments = product.nutriments;
  if (!isRecord(nutriments)) return false;
  const servingQuantity = parseOffNumber(product.serving_quantity);
  const hasServing = servingQuantity !== null && servingQuantity > 0;
  const declares = (baseKeys: string[]) =>
    baseKeys.some(
      (base) =>
        parseOffNumber(nutriments[`${base}_100g`]) !== null ||
        (hasServing && parseOffNumber(nutriments[`${base}_serving`]) !== null)
    );
  return (
    declares(['energy-kcal', 'energy-kj', 'energy']) &&
    declares(['proteins']) &&
    declares(['carbohydrates']) &&
    declares(['fat'])
  );
}

function getOffNutrient100g(
  nutriments: Record<string, unknown>,
  baseKey: string,
  declaredServingQuantity: number | null
): number {
  const direct100g = parseOffNumber(nutriments[`${baseKey}_100g`]);
  if (direct100g !== null) return direct100g;

  if (declaredServingQuantity !== null && declaredServingQuantity > 0) {
    const servingVal = parseOffNumber(nutriments[`${baseKey}_serving`]);
    if (servingVal !== null) {
      return (servingVal / declaredServingQuantity) * 100;
    }
  }

  return 0;
}

// OFF stores some names HTML-escaped ("Chocolate &amp; Topping"). Decoded in
// one pass, so "&amp;lt;" becomes "&lt;" and not "<". A Map, so a name like
// "&constructor;" cannot reach Object.prototype.
const HTML_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

// A numeric reference to a control, format (bidi override, zero-width),
// private-use or line/paragraph separator character, a lone surrogate or a
// noncharacter is left as written rather than put into a food name.
const NOT_NAME_CHAR = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u;
const isNameChar = (code: number) =>
  code <= 0x10ffff &&
  !(code >= 0xd800 && code <= 0xdfff) &&
  !(code >= 0xfdd0 && code <= 0xfdef) &&
  (code & 0xfffe) !== 0xfffe &&
  !NOT_NAME_CHAR.test(String.fromCodePoint(code));

function decodeHtmlEntities(text: string): string {
  return text
    .replace(
      /&(?:([a-z]+)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi,
      (match, named?: string, decimal?: string, hex?: string) => {
        if (named !== undefined)
          return HTML_ENTITIES.get(named.toLowerCase()) ?? match;
        const code =
          decimal !== undefined ? Number(decimal) : parseInt(hex as string, 16);
        return isNameChar(code) ? String.fromCodePoint(code) : match;
      }
    )
    .replace(/\s+/g, ' ')
    .trim();
}

// OFF's own factor: salt = sodium x 2.5.
const SALT_PER_SODIUM = 2.5;

// Sodium per 100 g can be at most pure salt: 100 g / SALT_PER_SODIUM = 40 g. More is a data-entry error on OFF, usually
// milligrams typed into a gram field, and such a value would dominate every
// day's sodium total, so it is treated like a missing one.
const MAX_SODIUM_G_PER_100G = 40;

// Sodium per 100 g in grams: OFF's sodium, or, when that is missing or
// impossible, derived from salt. A declared 0 is kept.
function getOffSodium100g(
  nutriments: Record<string, unknown>,
  declaredServingQuantity: number | null
): number {
  const sodium = getOffNutrient100g(
    nutriments,
    'sodium',
    declaredServingQuantity
  );
  if (sodium >= 0 && sodium <= MAX_SODIUM_G_PER_100G) {
    // A 0 counts as declared only when OFF states 0 itself, not when a
    // per-serving value can't be scaled for lack of a serving size.
    const declaredZero =
      parseOffNumber(nutriments['sodium_100g']) === 0 ||
      parseOffNumber(nutriments['sodium_serving']) === 0;
    if (sodium > 0 || declaredZero) return sodium;
  }
  const fromSalt =
    getOffNutrient100g(nutriments, 'salt', declaredServingQuantity) /
    SALT_PER_SODIUM;
  return fromSalt > 0 && fromSalt <= MAX_SODIUM_G_PER_100G ? fromSalt : 0;
}

function hasOffNutrient(
  nutriments: Record<string, unknown>,
  baseKey: string,
  declaredServingQuantity: number | null
): boolean {
  return (
    parseOffNumber(nutriments[`${baseKey}_100g`]) !== null ||
    (declaredServingQuantity !== null &&
      declaredServingQuantity > 0 &&
      parseOffNumber(nutriments[`${baseKey}_serving`]) !== null)
  );
}

// Nutri-Score inputs stay undefined when OFF omits them, so the scorer returns
// null instead of grading invented zeros; a declared 0 is kept.
function optionalOffNutrient(
  nutriments: Record<string, unknown>,
  baseKey: string,
  declaredServingQuantity: number | null,
  toServing: (per100g: number) => number
): number | undefined {
  return hasOffNutrient(nutriments, baseKey, declaredServingQuantity)
    ? toServing(
        getOffNutrient100g(nutriments, baseKey, declaredServingQuantity)
      )
    : undefined;
}

// Mirrors the category tests in ProductOpener::Food
// (is_fat_oil_nuts_seeds_for_nutrition_score: en:fats, en:creams, en:seeds, or
// an HS heading of nuts/peanuts/oilseeds; beverages: en:beverages). OFF reads
// the HS heading from the category taxonomy, where raw nuts, peanuts and almonds
// descend from en:nuts (taxonomies/food/categories.txt, wco_hs_heading 08.01,
// 08.02, 12.02), so en:nuts stands in for it. Processed nuts matched by HS code
// 2008.11/2008.19 and milk-heavy dairy drinks are not modelled; they score as
// "general" and the provider grade still wins when OFF supplies one.
// Cheese is en:cheeses minus fr:fromages-blancs (is_cheese_for_nutrition_score).
// Red meat is the HS 02.01-02.06 categories; OFF also counts products with more
// than 10% red-meat ingredients, which needs an ingredient list and is not
// modelled.
const OFF_FAT_OIL_NUT_TAGS = ['en:fats', 'en:creams', 'en:seeds', 'en:nuts'];
const OFF_RED_MEAT_TAGS = [
  'en:beef',
  'en:veal-meat',
  'en:pork',
  'en:lamb-meat',
  'en:sheep-meat',
  'en:goat-meat',
  'en:horse-fresh-meat',
];

function offNutriScoreCategory(
  tags: unknown
): Exclude<NutriScoreCategory, 'general'> | undefined {
  if (!Array.isArray(tags)) return undefined;
  if (tags.includes('en:cheeses') && !tags.includes('fr:fromages-blancs')) {
    return 'cheese';
  }
  if (tags.some((tag) => OFF_FAT_OIL_NUT_TAGS.includes(tag))) {
    return 'fat_oil_nut';
  }
  if (tags.some((tag) => OFF_RED_MEAT_TAGS.includes(tag))) return 'red_meat';
  return tags.includes('en:beverages') ? 'beverage' : undefined;
}

function getOffEnergyKcal100g(
  nutriments: Record<string, unknown>,
  declaredServingQuantity: number | null
): number {
  const kcal100g = getOffNutrient100g(
    nutriments,
    'energy-kcal',
    declaredServingQuantity
  );
  if (kcal100g > 0) return kcal100g;

  const kj100g = getOffNutrient100g(
    nutriments,
    'energy-kj',
    declaredServingQuantity
  );
  if (kj100g > 0) return kj100g / 4.184;

  // OFF's legacy `energy_100g` field stores kJ (not kcal), regardless of
  // what `energy_unit` says — that field records what the contributor typed
  // in the data-entry form, not the unit of the stored _100g value.
  const energy100g = parseOffNumber(nutriments['energy_100g']);
  if (energy100g !== null && energy100g > 0) {
    return energy100g / 4.184;
  }

  if (declaredServingQuantity !== null && declaredServingQuantity > 0) {
    // Same rule applies to `energy_serving`: always kJ.
    const energyServing = parseOffNumber(nutriments['energy_serving']);
    if (energyServing !== null && energyServing > 0) {
      const per100g = (energyServing / declaredServingQuantity) * 100;
      return per100g / 4.184;
    }
  }

  return 0;
}

function extractOffProviderNutrients(
  nutriments: Record<string, unknown>,
  scale: number,
  declaredServingQuantity: number | null
): { values: Record<string, number>; units: Record<string, string> } {
  const values: Record<string, number> = {};
  const units: Record<string, string> = {};
  const processedBases = new Set<string>();

  for (const key of Object.keys(nutriments)) {
    const is100g = key.endsWith('_100g');
    const isServing = key.endsWith('_serving');
    if (!is100g && !isServing) continue;

    const base = is100g
      ? key.slice(0, -'_100g'.length)
      : key.slice(0, -'_serving'.length);

    if (processedBases.has(base) || OFF_NON_NUTRIENT_KEYS.has(base)) continue;

    let value = parseOffNumber(nutriments[`${base}_100g`]);
    if (
      value === null &&
      isServing &&
      declaredServingQuantity !== null &&
      declaredServingQuantity > 0
    ) {
      const servingVal = parseOffNumber(nutriments[`${base}_serving`]);
      if (servingVal !== null) {
        value = (servingVal / declaredServingQuantity) * 100;
      }
    }
    if (value === null) continue;

    processedBases.add(base);

    const unit = normalizeNutrientUnit(
      String(nutriments[`${base}_unit`] || '')
    );
    const unitKey = unit.toLowerCase();
    const factor = Object.hasOwn(GRAMS_TO_UNIT, unitKey)
      ? (GRAMS_TO_UNIT[unitKey] ?? 1)
      : 1;
    const name = base.replace(/-/g, ' ').trim();
    if (!name) continue;

    // Reduce floating-point noise while preserving trace nutrient amounts.
    values[name] = Number((value * factor * scale).toPrecision(15));
    if (unit) units[name] = unit;
  }
  return { values, units };
}

// One mapping at one basis: the label serving (auto-scale) or 100 g/ml.
function mapOffProductAtBasis(
  product: OffProduct,
  { autoScale, language }: { autoScale: boolean; language: string }
) {
  const nutriments = product.nutriments || {};
  const statedServingQuantity = parseOffNumber(product.serving_quantity);
  const declaredServingQuantity =
    statedServingQuantity !== null && statedServingQuantity > 0
      ? statedServingQuantity
      : null;
  const servingQuantity = declaredServingQuantity ?? 100;
  const servingSize = autoScale ? servingQuantity : 100;
  const scale = servingSize / 100;
  const servingUnit = deriveOffServingUnit(product);
  const rawAbv =
    parseOffNumber(nutriments['alcohol_100g']) ??
    parseOffNumber(nutriments['alcohol_serving']) ??
    parseOffNumber(nutriments['alcohol']);
  const isUkEu = isUkEuOpenFoodFactsProduct(
    (product as { countries_tags?: string[] }).countries_tags
  );
  const rawCarbs =
    Math.round(
      getOffNutrient100g(nutriments, 'carbohydrates', declaredServingQuantity) *
        scale *
        10
    ) / 10;
  const dietaryFiber =
    Math.round(
      getOffNutrient100g(nutriments, 'fiber', declaredServingQuantity) *
        scale *
        10
    ) / 10;
  const normalizedCarbs = isUkEu
    ? toStoredTotalCarbs(rawCarbs, dietaryFiber, 'net')
    : rawCarbs;
  const defaultVariant = {
    serving_size: servingSize,
    serving_unit: servingUnit,
    calories: Math.round(
      getOffEnergyKcal100g(nutriments, declaredServingQuantity) * scale
    ),
    protein:
      Math.round(
        getOffNutrient100g(nutriments, 'proteins', declaredServingQuantity) *
          scale *
          10
      ) / 10,
    carbs: normalizedCarbs,
    fat:
      Math.round(
        getOffNutrient100g(nutriments, 'fat', declaredServingQuantity) *
          scale *
          10
      ) / 10,
    saturated_fat: optionalOffNutrient(
      nutriments,
      'saturated-fat',
      declaredServingQuantity,
      (v) => Math.round(v * scale * 10) / 10
    ),
    // Unknown when OFF states neither sodium nor salt; otherwise salt fills in.
    sodium:
      hasOffNutrient(nutriments, 'sodium', declaredServingQuantity) ||
      hasOffNutrient(nutriments, 'salt', declaredServingQuantity)
        ? Math.round(
            getOffSodium100g(nutriments, declaredServingQuantity) * 1000 * scale
          )
        : undefined,
    dietary_fiber:
      Math.round(
        getOffNutrient100g(nutriments, 'fiber', declaredServingQuantity) *
          scale *
          10
      ) / 10,
    sugars: optionalOffNutrient(
      nutriments,
      'sugars',
      declaredServingQuantity,
      (v) => Math.round(v * scale * 10) / 10
    ),
    // Left undefined when OFF has no added-sugars figure: unknown, not 0.
    added_sugars: hasOffNutrient(
      nutriments,
      'added-sugars',
      declaredServingQuantity
    )
      ? Math.round(
          getOffNutrient100g(
            nutriments,
            'added-sugars',
            declaredServingQuantity
          ) *
            scale *
            10
        ) / 10
      : undefined,
    polyunsaturated_fat:
      Math.round(
        getOffNutrient100g(
          nutriments,
          'polyunsaturated-fat',
          declaredServingQuantity
        ) *
          scale *
          10
      ) / 10,
    monounsaturated_fat:
      Math.round(
        getOffNutrient100g(
          nutriments,
          'monounsaturated-fat',
          declaredServingQuantity
        ) *
          scale *
          10
      ) / 10,
    trans_fat:
      Math.round(
        getOffNutrient100g(nutriments, 'trans-fat', declaredServingQuantity) *
          scale *
          10
      ) / 10,
    cholesterol: Math.round(
      getOffNutrient100g(nutriments, 'cholesterol', declaredServingQuantity) *
        1000 *
        scale
    ),
    potassium: Math.round(
      getOffNutrient100g(nutriments, 'potassium', declaredServingQuantity) *
        1000 *
        scale
    ),
    vitamin_a: Math.round(
      getOffNutrient100g(nutriments, 'vitamin-a', declaredServingQuantity) *
        1000000 *
        scale
    ),
    vitamin_c:
      Math.round(
        getOffNutrient100g(nutriments, 'vitamin-c', declaredServingQuantity) *
          1000 *
          scale *
          10
      ) / 10,
    calcium: Math.round(
      getOffNutrient100g(nutriments, 'calcium', declaredServingQuantity) *
        1000 *
        scale
    ),
    iron:
      Math.round(
        getOffNutrient100g(nutriments, 'iron', declaredServingQuantity) *
          1000 *
          scale *
          10
      ) / 10,
    // OFF stores caffeine_100g in grams (mass-based, like sodium/iron/calcium
    // above) -- x1000 converts to milligrams, matching every other mg-unit
    // nutrient here.
    caffeine_mg:
      Math.round(
        getOffNutrient100g(nutriments, 'caffeine', declaredServingQuantity) *
          1000 *
          scale *
          10
      ) / 10,
    // OFF's water_100g is grams; water's density is ~1 g/ml, so grams and
    // millilitres are numerically equivalent here -- no x1000 factor, just
    // the same per-100g -> per-serving scale as calories/protein/fat.
    water_ml:
      Math.round(
        getOffNutrient100g(nutriments, 'water', declaredServingQuantity) *
          scale *
          10
      ) / 10,
    // OpenFoodFacts stores alcohol_100g as % ABV (volume fraction * 100),
    // NOT grams of ethanol per 100g. We extract it directly as abv_percent,
    // and derive alcohol_g via grams = volume_ml * (abv/100) * 0.789.
    abv_percent: rawAbv !== null && rawAbv >= 0 ? rawAbv : undefined,
    alcohol_g:
      rawAbv !== null && rawAbv >= 0
        ? alcoholGramsForServing(servingSize, servingUnit, rawAbv)
        : 0,
    ...(() => {
      const extracted = extractOffProviderNutrients(
        nutriments,
        scale,
        declaredServingQuantity
      );
      return {
        provider_nutrients: extracted.values,
        provider_nutrient_units: extracted.units,
      };
    })(),
    is_default: true,
  };
  // Language fallback priority:
  // 1. product_name_${language}
  // 2. product_name_en
  // 3. product_name (default/original)
  // Each candidate is decoded first, so one that is only entities or spaces
  // (e.g. "&nbsp;") falls through to the next. If none has text, the first
  // one keeps its raw form, as before.
  const nameCandidates = [
    product[`product_name_${language}`],
    product.product_name_en,
    product.product_name,
  ];
  const rawName = nameCandidates.find(Boolean);
  const name =
    nameCandidates
      .map((n) => (typeof n === 'string' ? decodeHtmlEntities(n) : ''))
      .find(Boolean) || rawName;
  // The metric serving (e.g. 28 g) stays the default; nothing downstream that
  // keys off is_default changes.
  const metricVariant = {
    ...defaultVariant,
    allergens: normalizeAllergenTags(product.allergens_tags),
    traces: normalizeAllergenTags(product.traces_tags),
  };
  // If OFF states an equivalent household serving (e.g. "2 cookies (28 g)"),
  // surface it as a second, non-default variant so users can log by piece,
  // reusing the metric variant's values (same physical serving, no rescaling).
  // Only valid when metricVariant is that declared serving — with no
  // serving_quantity, or with auto-scale off, it stays on the 100g basis, and
  // reusing it would mislabel those numbers under the household unit (100 g
  // logged as "2 cookies"). Skip it in that case, and when its own stated
  // weight is not that serving.
  const household = parseOffHouseholdServing(product.serving_size);
  const householdVariant =
    declaredServingQuantity !== null &&
    metricVariant.serving_size === declaredServingQuantity &&
    household.size !== null &&
    household.unit !== null &&
    !contradictsDeclaredServing(
      household.weight,
      declaredServingQuantity,
      metricVariant.serving_unit
    ) &&
    !(
      household.size === metricVariant.serving_size &&
      household.unit === metricVariant.serving_unit
    )
      ? {
          ...metricVariant,
          serving_size: household.size,
          serving_unit: household.unit,
          is_default: false,
        }
      : null;
  return {
    name,
    brand: decodeHtmlEntities(product.brands?.split(',')[0] || ''),
    barcode: normalizeBarcode(product.code),
    provider_external_id: product.code,
    provider_type: 'openfoodfacts',
    is_custom: false,
    // Hotlinked in search results; localized on import (see models/food.ts).
    image_url: product.image_front_url || product.image_url || null,
    provider_nutriscore_grade: product.nutriscore_grade ?? null,
    nutri_score_category: offNutriScoreCategory(product.categories_tags),
    default_variant: metricVariant,
    ...(product[PARTIAL_SERVING_DATA]
      ? { [PARTIAL_SERVING_DATA]: true as const }
      : {}),
    ...(householdVariant
      ? { variants: [metricVariant, householdVariant] }
      : {}),
  };
}

function mapOpenFoodFactsProduct(
  product: OffProduct,
  { autoScale = true, language = 'en' } = {}
) {
  const food = mapOffProductAtBasis(product, { autoScale, language });
  if (autoScale) return food;
  // With auto-scale off the default stays 100 g/ml, so the label's serving (and
  // its household name) is mapped at its own weight and listed beside it.
  const declared = parseOffNumber(product.serving_quantity);
  const base = food.default_variant;
  if (
    declared === null ||
    declared <= 0 ||
    declared === base.serving_size ||
    contradictsDeclaredServing(
      parseOffHouseholdServing(product.serving_size).weight,
      declared,
      base.serving_unit
    )
  ) {
    return food;
  }
  const scaled = mapOffProductAtBasis(product, { autoScale: true, language });
  const servings = (scaled.variants ?? [scaled.default_variant]).map(
    (variant) => ({ ...variant, is_default: false })
  );
  return { ...food, variants: [base, ...servings] };
}
export { searchOpenFoodFacts, isPublicOpenFoodFactsHost };
export { searchOpenFoodFactsByBarcodeFields };
export { mapOpenFoodFactsProduct };
export { METRIC_SERVING_UNITS };
export { hasUsableOffCoreNutrition, hasCompleteOffCoreNutrition };
export default {
  searchOpenFoodFacts,
  searchOpenFoodFactsByBarcodeFields,
  mapOpenFoodFactsProduct,
};
