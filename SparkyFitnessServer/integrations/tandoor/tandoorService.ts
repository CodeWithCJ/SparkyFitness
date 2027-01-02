import { log } from '../../config/logging.js';
import {
  type AiNetworkPolicy,
  createGuardedFetch,
} from '../../utils/outboundUrlPolicy.js';
import { ProviderNotConfiguredError } from '../../utils/errors.js';

// Admins (allowPrivateNetwork) keep plain fetch — identical to the prior
// behavior. Non-admins get the guarded fetch (private-address lookup guard +
// redirect:'manual'), closing redirect-to-internal and DNS-rebinding SSRF.
function resolveFoodFetch(policy?: AiNetworkPolicy): typeof fetch {
  return policy && !policy.allowPrivateNetwork
    ? createGuardedFetch(policy)
    : fetch;
}

export interface TandoorPropertyType {
  id?: number;
  name: string;
  unit?: string | null;
  description?: string | null;
  order?: number;
  open_data_slug?: string | null;
  fdc_id?: number | null;
}

export interface TandoorUnit {
  id?: number;
  name?: string;
  plural_name?: string | null;
  base_unit?: string | null;
}

export interface TandoorFood {
  id?: number;
  name?: string;
  full_name?: string | null;
}

export interface TandoorConversion {
  food?: string | null;
  unit?: string | null;
  amount?: number | string | null;
}

export interface TandoorIngredient {
  id?: number;
  food?: TandoorFood | null;
  unit?: TandoorUnit | null;
  amount?: number | string | null;
  conversions?: TandoorConversion[] | null;
  note?: string | null;
  order?: number;
  is_header?: boolean;
  no_amount?: boolean;
  original_text?: string | null;
}

export interface TandoorStep {
  id?: number;
  name?: string | null;
  ingredients?: TandoorIngredient[];
  step_recipe?: number | null;
  step_recipe_data?: { id?: number; name?: string } | null;
}

export class TandoorRecipeTooLargeError extends Error {
  constructor() {
    super(
      'This Tandoor recipe has more than 100 ingredients. Split it into smaller recipes before importing.'
    );
    this.name = 'TandoorRecipeTooLargeError';
  }
}

export interface TandoorRecipe {
  id: number;
  name: string;
  /**
   * Recipe photo. Tandoor returns either an absolute URL or an instance-
   * relative media path depending on its storage backend.
   */
  image?: string | null;
  source_url?: string | null;
  servings?: number | string | null;
  servings_text?: string[] | null;
  steps?: TandoorStep[];
  nutrition?:
    | Record<string, number | null>
    | Array<{ name: string; value: number | string | null }>
    | null;
  properties?: Array<{
    property_type?: TandoorPropertyType;
    property_amount?: number | string | null;
  }>;
  food_properties?: Record<
    string,
    {
      id?: number;
      name?: string;
      open_data_slug?: string | null;
      fdc_id?: number | null;
      total_value?: number | string | null;
    }
  >;
}

// Harvest every nutrient/property Tandoor exposes (structured nutrition, the
// food_properties dictionary, and the generic properties array — which is where
// instance-defined custom properties like "Magnesium" live), keyed by the
// property's exact name, for alias discovery and custom-nutrient matching on
// import. Tandoor's food_properties values are recipe totals, so normalize
// those while preserving the per-serving values from its other response shapes.
function extractTandoorProviderNutrients(
  nutritionData: TandoorRecipe['nutrition'],
  foodProperties: TandoorRecipe['food_properties'],
  properties: TandoorRecipe['properties'],
  recipeYield: number
): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (rawName: unknown, rawValue: unknown) => {
    if (typeof rawName !== 'string') return;
    const num = Number(rawValue);
    if (!Number.isFinite(num)) return;
    const name = rawName.trim();
    if (name) out[name] = num;
  };
  if (Array.isArray(nutritionData)) {
    for (const item of nutritionData) add(item?.name, item?.value);
  } else if (nutritionData && typeof nutritionData === 'object') {
    for (const [key, value] of Object.entries(nutritionData)) add(key, value);
  }
  if (foodProperties && typeof foodProperties === 'object') {
    for (const key of Object.keys(foodProperties)) {
      const prop = foodProperties[key];
      if (prop && prop.total_value !== undefined) {
        add(prop.name, Number(prop.total_value) / recipeYield);
      }
    }
  }
  if (Array.isArray(properties)) {
    for (const prop of properties) {
      add(prop?.property_type?.name, prop?.property_amount);
    }
  }
  return out;
}

export interface SparkyFoodMapping {
  food: {
    name: string;
    recipe_has_nutrition?: boolean;
    recipe_servings?: number | null;
    brand: string | null;
    is_custom: boolean;
    user_id: string;
    shared_with_public: boolean;
    provider_external_id: string;
    provider_type: string;
    is_quick_food: boolean;
    image_url: string | null;
  };
  variant: {
    serving_size: number;
    serving_unit: string;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    saturated_fat: number;
    polyunsaturated_fat: number;
    monounsaturated_fat: number;
    trans_fat: number;
    cholesterol: number;
    sodium: number;
    potassium: number;
    dietary_fiber: number;
    sugars: number;
    vitamin_a: number;
    vitamin_c: number;
    calcium: number;
    iron: number;
    provider_nutrients?: Record<string, number>;
    is_default: boolean;
  };
}

/**
 * The `Authorization` value for a Tandoor key: a key that already names its
 * scheme (`Bearer ` or `Token `) is sent as given, any other is a bearer token.
 * Shared by the API calls and the recipe picture fetch.
 */
export function tandoorAuthorizationHeader(apiKey: string): string {
  return apiKey.startsWith('Bearer ') || apiKey.startsWith('Token ')
    ? apiKey
    : `Bearer ${apiKey}`;
}

class TandoorService {
  accessToken: string;
  baseUrl: string;
  propertyTypesCache: Map<
    number,
    { open_data_slug: string | null; fdc_id: number | null; name: string }
  > | null;
  propertyTypesPromise: Promise<
    Map<
      number,
      { open_data_slug: string | null; fdc_id: number | null; name: string }
    >
  > | null;

  private networkPolicy?: AiNetworkPolicy;
  constructor(
    baseUrl: string,
    apiKey: string,
    networkPolicy?: AiNetworkPolicy
  ) {
    if (!baseUrl) {
      throw new ProviderNotConfiguredError('Tandoor baseUrl not provided.');
    }
    if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
      this.baseUrl = `https://${baseUrl}`;
    } else {
      this.baseUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
    }
    this.accessToken = apiKey; // Tandoor API uses token for authentication
    this.propertyTypesCache = null;
    this.propertyTypesPromise = null;
    this.networkPolicy = networkPolicy;
  }

  async searchRecipesPaginated(
    query: string,
    page = 1,
    options: RequestInit = {}
  ): Promise<{
    items: TandoorRecipe[];
    pagination: {
      page: number;
      pageSize: number;
      totalCount: number;
      hasMore: boolean;
    };
  }> {
    const pageSize = 10;
    if (!this.accessToken) {
      throw new Error('Tandoor API key not provided.');
    }
    const url = new URL(`${this.baseUrl}/api/recipe/`);
    if (query) {
      url.searchParams.append('query', query);
    }
    url.searchParams.append('page', String(page));
    url.searchParams.append('page_size', String(pageSize));
    try {
      const authHeader = tandoorAuthorizationHeader(this.accessToken);
      const response = await resolveFoodFetch(this.networkPolicy)(
        url.toString(),
        {
          method: 'GET',
          headers: {
            Authorization: authHeader,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...options.headers,
          } as HeadersInit,
        }
      );
      log(
        'debug',
        `Tandoor search HTTP status: ${response.status} ${response.statusText}`
      );
      const contentType = response.headers.get('content-type') || '';
      log('debug', `Tandoor search response content-type: ${contentType}`);
      if (!response.ok) {
        const errorText = await response.text();
        log('error', `Tandoor API Error Response (Raw): ${errorText}`);
        try {
          const errorData = JSON.parse(errorText);
          throw new Error(
            `Search failed: ${response.status} ${response.statusText} - ${errorData.detail}`
          );
        } catch (jsonError) {
          throw new Error(
            `Search failed: ${response.status} ${response.statusText} - ${errorText}`,
            { cause: jsonError }
          );
        }
      }
      // If the server returned HTML (browsable API or login page), log the raw text for diagnosis
      if (!contentType.includes('application/json')) {
        const raw = await response.text();
        log(
          'error',
          `Tandoor search returned non-JSON response. Raw body: ${raw.substring(0, 2000)}`
        );
        return {
          items: [],
          pagination: { page, pageSize, totalCount: 0, hasMore: false },
        };
      }
      const data = await response.json();
      // Log the top-level keys / type to help debugging different API shapes
      try {
        const topType = Array.isArray(data) ? 'array' : typeof data;
        const keys =
          data && typeof data === 'object' && !Array.isArray(data)
            ? Object.keys(data)
            : [];
        log(
          'debug',
          `Tandoor search response type: ${topType}, keys: ${JSON.stringify(keys)}`
        );
      } catch {
        log('debug', 'Tandoor search response could not be inspected');
      }
      // Support multiple response shapes:
      // - paginated: { count, next, results: [...] }
      // - direct array: [ {...}, ... ]
      // - possible alternate keys: { recipes: [...] }
      let results: TandoorRecipe[] = [];
      let totalCount = 0;
      let hasMore = false;
      if (Array.isArray(data)) {
        results = data;
        totalCount = results.length;
      } else if (data && Array.isArray(data.results)) {
        results = data.results;
        totalCount =
          typeof data.count === 'number' ? data.count : results.length;
        hasMore = Boolean(data.next) || page * pageSize < totalCount;
      } else if (data && Array.isArray(data.recipes)) {
        results = data.recipes;
        totalCount = results.length;
      } else if (data && Array.isArray(data.objects)) {
        results = data.objects;
        totalCount = results.length;
      } else {
        // As a last resort, try to find the first array-valued property
        if (data && typeof data === 'object') {
          for (const k of Object.keys(data)) {
            if (Array.isArray(data[k])) {
              results = data[k];
              totalCount = results.length;
              break;
            }
          }
        }
      }
      log('debug', `Found ${results.length} recipes for query: ${query}`);
      return {
        items: results,
        pagination: { page, pageSize, totalCount, hasMore },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log('error', `Error during Tandoor recipe search: ${msg}`);
      return {
        items: [],
        pagination: { page, pageSize, totalCount: 0, hasMore: false },
      };
    }
  }

  async searchRecipes(
    query: string,
    options: RequestInit = {}
  ): Promise<TandoorRecipe[]> {
    const { items } = await this.searchRecipesPaginated(query, 1, options);
    return items;
  }

  async getPropertyTypes(
    options: RequestInit = {}
  ): Promise<
    Map<
      number,
      { open_data_slug: string | null; fdc_id: number | null; name: string }
    >
  > {
    if (this.propertyTypesCache) {
      return this.propertyTypesCache;
    }
    if (this.propertyTypesPromise) {
      return this.propertyTypesPromise;
    }
    if (!this.accessToken) {
      return new Map();
    }
    const url = new URL(`${this.baseUrl}/api/property-type/`);
    url.searchParams.append('page_size', '250');
    this.propertyTypesPromise = (async () => {
      try {
        const authHeader = tandoorAuthorizationHeader(this.accessToken);
        const timeoutSignal = AbortSignal.timeout(30000);
        const response = await resolveFoodFetch(this.networkPolicy)(
          url.toString(),
          {
            method: 'GET',
            signal: options.signal
              ? AbortSignal.any([options.signal, timeoutSignal])
              : timeoutSignal,
            headers: {
              Authorization: authHeader,
              Accept: 'application/json',
              'Content-Type': 'application/json',
              ...options.headers,
            } as HeadersInit,
          }
        );
        if (!response.ok) {
          log(
            'warn',
            `[Tandoor] Failed to fetch property types: ${response.status} ${response.statusText}`
          );
          return new Map();
        }
        const data = await response.json();
        let results: TandoorPropertyType[] = [];
        if (Array.isArray(data)) {
          results = data;
        } else if (data && Array.isArray(data.results)) {
          results = data.results;
        }
        const cache = new Map<
          number,
          { open_data_slug: string | null; fdc_id: number | null; name: string }
        >();
        for (const pt of results) {
          if (pt && pt.id) {
            cache.set(pt.id, {
              open_data_slug: pt.open_data_slug ?? null,
              fdc_id: pt.fdc_id ?? null,
              name: pt.name,
            });
          }
        }
        this.propertyTypesCache = cache;
        return cache;
      } catch (error) {
        this.propertyTypesPromise = null; // Reset on error to allow retry
        const msg = error instanceof Error ? error.message : String(error);
        log('error', `[Tandoor] Error fetching property types: ${msg}`);
        return new Map();
      }
    })();
    return this.propertyTypesPromise;
  }

  async getRecipeDetailsStrict(
    id: string | number,
    options: RequestInit = {}
  ): Promise<TandoorRecipe> {
    if (!this.accessToken) {
      throw new Error('Tandoor API key not provided.');
    }
    const url = `${this.baseUrl}/api/recipe/${encodeURIComponent(id)}/`;
    const authHeader = tandoorAuthorizationHeader(this.accessToken);
    const timeoutSignal = AbortSignal.timeout(30000);
    const response = await resolveFoodFetch(this.networkPolicy)(url, {
      method: 'GET',
      signal: options.signal
        ? AbortSignal.any([options.signal, timeoutSignal])
        : timeoutSignal,
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
        ...options.headers,
      } as HeadersInit,
    });
    if (!response.ok) {
      const errorData = await response.text();
      throw new Error(
        `Get recipe details failed: ${response.status} ${response.statusText} - ${errorData}`
      );
    }
    const data: TandoorRecipe = await response.json();
    log('debug', `Successfully retrieved details for recipe: ${id}`);

    // Enrich food_properties with open_data_slug and fdc_id from property-type details
    try {
      const ptMap = await this.getPropertyTypes(options);
      if (
        ptMap &&
        ptMap.size > 0 &&
        data &&
        data.food_properties &&
        typeof data.food_properties === 'object'
      ) {
        for (const key of Object.keys(data.food_properties)) {
          const prop = data.food_properties[key];
          if (prop) {
            const ptId = prop.id || Number(key);
            if (ptId) {
              const cachedPt = ptMap.get(ptId);
              if (cachedPt) {
                if (cachedPt.open_data_slug) {
                  prop.open_data_slug = cachedPt.open_data_slug;
                }
                if (cachedPt.fdc_id) {
                  prop.fdc_id = cachedPt.fdc_id;
                }
              }
            }
          }
        }
      }
    } catch (enrichError) {
      const msg =
        enrichError instanceof Error
          ? enrichError.message
          : String(enrichError);
      log('warn', `[Tandoor] Failed to enrich recipe food properties: ${msg}`);
    }

    return data;
  }

  async getRecipeDetails(
    id: string | number,
    options: RequestInit = {}
  ): Promise<TandoorRecipe | null> {
    if (!this.accessToken) {
      throw new Error('Tandoor API key not provided.');
    }
    try {
      return await this.getRecipeDetailsStrict(id, options);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log('error', `Error during Tandoor recipe details retrieval: ${msg}`);
      return null;
    }
  }

  mapTandoorRecipeToSparkyFood(
    tandoorRecipe: TandoorRecipe,
    userId: string
  ): SparkyFoodMapping {
    log(
      'debug',
      `[Tandoor Mapping] Starting mapping for recipe ID: ${tandoorRecipe.id} ("${tandoorRecipe.name}")`
    );
    const extractFromProperties = (
      props: Array<{
        property_type?: TandoorPropertyType;
        property_amount?: number | string | null;
      }>,
      candidates: string[]
    ): number | null => {
      if (!Array.isArray(props)) return null;
      for (const cand of candidates) {
        const candNorm = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
        const found = props.find((p) => {
          const pt = p.property_type;
          if (!pt) return false;
          const nameNorm = (pt.name || '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '');
          const slugNorm = (pt.open_data_slug || '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '');
          // Match against name OR strict slug (e.g., "property-calories" or "calories")
          return (
            nameNorm === candNorm ||
            slugNorm === candNorm ||
            slugNorm === `property-${candNorm}`
          );
        });
        if (
          found &&
          found.property_amount !== undefined &&
          found.property_amount !== null
        ) {
          const num = Number(found.property_amount);
          if (!Number.isNaN(num)) {
            log(
              'debug',
              `[Tandoor Mapping] Found property match: ${cand} = ${num}`
            );
            return num;
          }
        }
      }
      return null;
    };
    const properties = tandoorRecipe.properties || [];
    const foodProperties = tandoorRecipe.food_properties || {};
    const nutritionData = tandoorRecipe.nutrition;
    const servings = Number(tandoorRecipe.servings);
    const recipeYield =
      Number.isFinite(servings) && servings > 0 ? servings : 1;
    // Generic getter that checks multiple candidate names across:
    // 1. nutrition object (explicit structured data)
    // 2. food_properties (auto-calculated data)
    // 3. properties (generic attributes)
    const getNutritionValue = (
      candidates: string[],
      label: string
    ): number | null => {
      log(
        'debug',
        `[Tandoor Mapping] Searching for "${label}" (Candidates: ${candidates.join(', ')})`
      );
      let bestValue: number | null = null;
      // 1. Check nutrition (Explicit structured data)
      if (nutritionData) {
        const nutritionKeys: Record<string, string[]> = {
          calories: ['calories', 'cal', 'kcal'],
          protein: ['proteins', 'protein'],
          carbs: ['carbohydrates', 'carbohydrate', 'carbs'],
          fat: ['fats', 'fat'],
        };
        if (
          typeof nutritionData === 'object' &&
          !Array.isArray(nutritionData)
        ) {
          const lookupKeys = nutritionKeys[label] || [label];
          for (const k of lookupKeys) {
            const val = (
              nutritionData as Record<string, number | string | null>
            )[k];
            if (val !== undefined && val !== null) {
              const num = Number(val);
              if (!Number.isNaN(num)) {
                log(
                  'debug',
                  `[Tandoor Mapping] Nutrition Object Match: Found "${label}" via key "${k}" = ${num}`
                );
                if (num > 0) return num;
                bestValue = num;
              }
            }
          }
        }
        if (Array.isArray(nutritionData)) {
          for (const item of nutritionData) {
            if (item.name && item.value !== undefined) {
              const keyNorm = item.name.toLowerCase().replace(/[^a-z0-9]/g, '');
              for (const c of candidates) {
                const candNorm = c.toLowerCase().replace(/[^a-z0-9]/g, '');
                if (keyNorm === candNorm) {
                  const num = Number(item.value);
                  if (!Number.isNaN(num)) {
                    log(
                      'debug',
                      `[Tandoor Mapping] Nutrition Array Match: Found "${label}" via Tandoor key "${item.name}" = ${num}`
                    );
                    if (num > 0) return num;
                    bestValue = num;
                  }
                }
              }
            }
          }
        }
      }
      // 2. Check food_properties (Automatic calculations - Dictionary shape)
      if (foodProperties && typeof foodProperties === 'object') {
        for (const key of Object.keys(foodProperties)) {
          const prop = foodProperties[key];
          if (prop && prop.total_value !== undefined) {
            const nameNorm = (prop.name || '')
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '');
            const slugNorm = (prop.open_data_slug || '')
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '');
            for (const cand of candidates) {
              const candNorm = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
              // Stricter check for slugs
              if (
                nameNorm === candNorm ||
                slugNorm === candNorm ||
                slugNorm === `property-${candNorm}`
              ) {
                const num = Number(prop.total_value);
                if (!Number.isNaN(num)) {
                  log(
                    'debug',
                    `[Tandoor Mapping] Food Property Match: Found "${label}" via "${prop.name}" (slug: ${prop.open_data_slug}) = ${num}`
                  );
                  const perServingValue = num / recipeYield;
                  if (perServingValue > 0) return perServingValue;
                  if (bestValue === null) bestValue = perServingValue;
                }
              }
            }
          }
        }
      }
      // 3. Fallback to properties (Array shape)
      const fallbackVal = extractFromProperties(properties, candidates);
      if (fallbackVal !== null) {
        if (fallbackVal > 0) return fallbackVal;
        if (bestValue === null) bestValue = fallbackVal;
      }
      if (bestValue !== null) {
        return bestValue;
      }
      log(
        'debug',
        `[Tandoor Mapping] No Match: Could not find value for "${label}"`
      );
      return null;
    };
    // Candidate name lists for common nutrients (covering common variants/case)
    const nutrientsMap = {
      calories: [
        'calories',
        'cal',
        'kcal',
        'energy',
        'kcalories',
        'property-calories',
        'property-energy',
        'calorias',
      ],
      protein: [
        'protein',
        'proteins',
        'protein_g',
        'proteins_g',
        'property-proteins',
        'proteinas',
      ],
      carbs: [
        'carbohydrates',
        'carbohydrate',
        'carbs',
        'carb',
        'property-carbohydrates',
        'carbohidratos',
      ],
      fat: [
        'fat',
        'fats',
        'totalfat',
        'total_fat',
        'total fat',
        'property-fats',
        'grasas',
      ],
      saturated_fat: [
        'saturated fat',
        'saturated_fat',
        'saturatedfat',
        'sat fat',
        'sat_fat',
        'property-fatty-acids-total-saturated',
        'grasas saturadas',
      ],
      polyunsaturated_fat: [
        'polyunsaturated fat',
        'polyunsaturated_fat',
        'polyunsaturatedfat',
        'pufa',
        'property-fatty-acids-total-polyunsaturated',
      ],
      monounsaturated_fat: [
        'monounsaturated fat',
        'monounsaturated_fat',
        'monounsaturatedfat',
        'mufa',
        'property-fatty-acids-total-monounsaturated',
      ],
      trans_fat: [
        'trans fat',
        'trans_fat',
        'transfat',
        'property-fatty-acids-total-trans',
      ],
      cholesterol: ['cholesterol', 'property-cholesterol', 'colesterol'],
      sodium: ['sodium', 'na', 'salt (na)', 'property-sodium', 'sodio'],
      potassium: ['potassium', 'k', 'property-potassium-k', 'potasio'],
      dietary_fiber: [
        'fiber',
        'dietary fiber',
        'dietary_fiber',
        'fibre',
        'property-fiber',
        'fibra',
      ],
      sugars: ['sugars', 'sugar', 'property-sugar', 'azucares'],
      vitamin_a: [
        'vitamin a',
        'vit a',
        'vitamin_a',
        'vitamina',
        'property-vitamin-a-rae',
      ],
      vitamin_c: [
        'vitamin c',
        'vit c',
        'vitamin_c',
        'vitaminc',
        'property-vitamin-c-total-ascorbic-acid',
      ],
      calcium: ['calcium', 'ca', 'property-calcium-ca', 'calcio'],
      iron: ['iron', 'fe', 'property-iron-fe', 'hierro'],
    };
    const calories = getNutritionValue(nutrientsMap.calories, 'calories');
    const protein = getNutritionValue(nutrientsMap.protein, 'protein');
    const carbs = getNutritionValue(nutrientsMap.carbs, 'carbs');
    const fat = getNutritionValue(nutrientsMap.fat, 'fat');
    const saturated_fat = getNutritionValue(
      nutrientsMap.saturated_fat,
      'saturated_fat'
    );
    const polyunsaturated_fat = getNutritionValue(
      nutrientsMap.polyunsaturated_fat,
      'polyunsaturated_fat'
    );
    const monounsaturated_fat = getNutritionValue(
      nutrientsMap.monounsaturated_fat,
      'monounsaturated_fat'
    );
    const trans_fat = getNutritionValue(nutrientsMap.trans_fat, 'trans_fat');
    const cholesterol = getNutritionValue(
      nutrientsMap.cholesterol,
      'cholesterol'
    );
    const sodium = getNutritionValue(nutrientsMap.sodium, 'sodium');
    const potassium = getNutritionValue(nutrientsMap.potassium, 'potassium');
    const dietary_fiber = getNutritionValue(
      nutrientsMap.dietary_fiber,
      'dietary_fiber'
    );
    const sugars = getNutritionValue(nutrientsMap.sugars, 'sugars');
    const vitamin_a = getNutritionValue(nutrientsMap.vitamin_a, 'vitamin_a');
    const vitamin_c = getNutritionValue(nutrientsMap.vitamin_c, 'vitamin_c');
    const calcium = getNutritionValue(nutrientsMap.calcium, 'calcium');
    const iron = getNutritionValue(nutrientsMap.iron, 'iron');
    if (
      (!nutritionData || Object.keys(nutritionData).length === 0) &&
      properties &&
      properties.length
    ) {
      log(
        'debug',
        `Derived nutrition from properties for recipe ${tandoorRecipe.id}: calories=${calories}, protein=${protein}, carbs=${carbs}, fat=${fat}`
      );
    }
    log(
      'debug',
      `[Tandoor Mapping] Recipe makes ${recipeYield} servings. food_properties totals are normalized per serving.`
    );
    return {
      food: {
        name: tandoorRecipe.name,
        recipe_has_nutrition:
          calories !== null ||
          protein !== null ||
          carbs !== null ||
          fat !== null,
        recipe_servings:
          Number(tandoorRecipe.servings) > 0
            ? Number(tandoorRecipe.servings)
            : null,
        brand: (() => {
          const s = tandoorRecipe.source_url;
          if (!s || typeof s !== 'string') return null;
          const trimmed = s.trim();
          if (
            !trimmed ||
            trimmed.toLowerCase() === 'null' ||
            trimmed.toLowerCase() === 'undefined'
          )
            return null;
          try {
            const u = new URL(trimmed);
            return u.hostname || null;
          } catch {
            return null;
          }
        })(),
        is_custom: true, // Assuming recipes from Tandoor are custom to the user's instance
        user_id: userId,
        shared_with_public: false, // Default to private, can be changed later
        provider_external_id: tandoorRecipe.id.toString(), // Use Tandoor's ID as external ID
        provider_type: 'tandoor',
        is_quick_food: false,
        // Hotlinked in search results; localized on import. Relative media
        // paths are resolved against the configured instance URL.
        image_url: tandoorRecipe.image
          ? tandoorRecipe.image.startsWith('http')
            ? tandoorRecipe.image
            : `${this.baseUrl}${tandoorRecipe.image.startsWith('/') ? '' : '/'}${tandoorRecipe.image}`
          : null,
      },
      variant: {
        // Food variants represent one serving.
        serving_size: 1,
        serving_unit: 'serving',
        // Map nutrition values (fallbacks may be null -> coerce to 0)
        calories: Number(calories) || 0,
        protein: Number(protein) || 0,
        carbs: Number(carbs) || 0,
        fat: Number(fat) || 0,
        // Tandoor API response in API.txt does not provide granular fat details,
        // nor vitamins and minerals like calcium, iron, vitamin a, vitamin c, potassium.
        // Setting them to 0 or finding a way to calculate/derive them if possible.
        saturated_fat: Number(saturated_fat) || 0,
        polyunsaturated_fat: Number(polyunsaturated_fat) || 0,
        monounsaturated_fat: Number(monounsaturated_fat) || 0,
        trans_fat: Number(trans_fat) || 0,
        cholesterol: Number(cholesterol) || 0,
        sodium: Number(sodium) || 0,
        potassium: Number(potassium) || 0,
        dietary_fiber: Number(dietary_fiber) || 0,
        sugars: Number(sugars) || 0,
        vitamin_a: Number(vitamin_a) || 0,
        vitamin_c: Number(vitamin_c) || 0,
        calcium: Number(calcium) || 0,
        iron: Number(iron) || 0,
        provider_nutrients: extractTandoorProviderNutrients(
          nutritionData,
          foodProperties,
          properties,
          recipeYield
        ),
        is_default: true,
      },
    };
  }
}
export default TandoorService;
