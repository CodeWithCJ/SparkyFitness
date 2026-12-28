import { ExternalDataProvider } from '@/pages/Settings/ExternalProviderSettings';
import { DataProvider } from '@/types/settings';
import {
  MCP_SERVER_PROVIDER_TYPE,
  getFoodProviderMetadata,
} from '@workspace/shared';

export const providerRequirements: Record<string, string[]> = {
  mealie: ['base_url', 'app_key'],
  tandoor: ['base_url', 'app_key'],
  norish: ['base_url', 'app_key'],
  valhalla: ['base_url'],
  open_meteo: ['base_url'],
  nutritionix: ['app_id', 'app_key'],
  fatsecret: ['app_id', 'app_key'],
  withings: ['app_id', 'app_key'],
  fitbit: ['app_id', 'app_key'],
  googlehealth: ['app_id', 'app_key'],
  garmin: ['app_id', 'app_key'],
  garmin_personal: ['app_key'],
  polar: ['app_id', 'app_key'],
  huawei: ['app_id', 'app_key'],
  strava: ['app_id', 'app_key'],
  usda: ['app_key'],
  hevy: ['app_key'],
  liftosaur: ['app_key'],
  intervals: ['app_id', 'app_key'],
  zeppbridge: ['base_url', 'app_key'],
  yazio: ['app_id', 'app_key', 'yazio_client_id', 'yazio_client_secret'],
  coros_mcp: [],
};

const providerFieldLabels: Record<string, Record<string, string>> = {
  yazio: {
    app_id: 'YAZIO email / username',
    app_key: 'YAZIO password',
    yazio_client_id: 'YAZIO Client ID',
    yazio_client_secret: 'YAZIO Client Secret',
  },
  liftosaur: {
    app_key: 'Liftosaur API Key',
  },
  intervals: {
    app_id: 'Athlete ID',
    app_key: 'API Key',
  },
  zeppbridge: {
    base_url: 'ZeppBridge URL',
    app_key: 'Pull token',
  },
};

// Per-type credential-shape exceptions consumed by
// `resolveProviderCredentialPayload`. Any provider NOT listed here is handled as
// a standard app_id + app_key pair, which is the safe default — so a new
// provider that is forgotten here still preserves/clears credentials correctly,
// it just misses these refinements.
//   - PROVIDERS_WITHOUT_APP_ID: no app_id field, so app_id is always cleared
//     on save.
//   - OAUTH_TOKEN_PROVIDERS: app_id is managed by the OAuth connect flow, so a
//     blank app_id must preserve (undefined) rather than clear (null) on edit.
const PROVIDERS_WITHOUT_APP_ID = [
  'mealie',
  'tandoor',
  'norish',
  'valhalla',
  'open_meteo',
  'free-exercise-db',
  'wger',
  'liftosaur',
  'zeppbridge',
  MCP_SERVER_PROVIDER_TYPE,
];
const OAUTH_TOKEN_PROVIDERS = [
  'googlehealth',
  'fitbit',
  'withings',
  'strava',
  'polar',
  'coros_mcp',
];

/**
 * Whether a type is offered in the add and edit forms. The admin's global
 * providers leave out strictly private types, which are personal, except the
 * MCP tool server: it is strictly private so it is never shared, yet only an
 * admin may add one. The personal form never offers it.
 */
export const isProviderTypeOffered = (
  type: { id: string; is_strictly_private?: boolean | null },
  isAdminMode: boolean
): boolean =>
  type.id === MCP_SERVER_PROVIDER_TYPE
    ? isAdminMode
    : !isAdminMode || !type.is_strictly_private;

export const encodeYazioAppId = (
  username?: string | null,
  clientId?: string | null
) =>
  JSON.stringify({
    username: username || '',
    clientId: clientId || '',
  });

export const encodeYazioAppKey = (
  password?: string | null,
  clientSecret?: string | null
) =>
  JSON.stringify({
    password: password || '',
    clientSecret: clientSecret || '',
  });

export const decodeYazioAppId = (value?: string | null) => {
  if (!value) {
    return { username: '', clientId: '' };
  }

  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      return {
        username:
          typeof record['username'] === 'string'
            ? record['username']
            : typeof record['email'] === 'string'
              ? record['email']
              : '',
        clientId:
          typeof record['clientId'] === 'string'
            ? record['clientId']
            : typeof record['client_id'] === 'string'
              ? record['client_id']
              : '',
      };
    }
  } catch {
    // Legacy rows stored the YAZIO username directly in app_id.
  }

  return { username: value, clientId: '' };
};

export const validateProvider = (
  provider: Partial<ExternalDataProvider>,
  providerTypes?: Array<{
    id: string;
    required_fields?: string[] | null;
    field_labels?: Record<string, string> | null;
  }>
): string | null => {
  if (!provider.provider_name) return 'Please fill in the provider name';

  let requiredFields = providerRequirements[provider.provider_type || ''];
  if (
    !requiredFields &&
    getFoodProviderMetadata(provider.provider_type)?.credentials === 'api_key'
  ) {
    requiredFields = ['app_key'];
  }
  requiredFields = requiredFields || [];
  let fieldLabels = providerFieldLabels[provider.provider_type || ''] || {};

  if (providerTypes && provider.provider_type) {
    const dynamicType = providerTypes.find(
      (t) => t.id === provider.provider_type
    );
    if (dynamicType) {
      requiredFields = dynamicType.required_fields || [];
      fieldLabels = dynamicType.field_labels || {};
    }
  }

  for (const field of requiredFields) {
    if (!provider[field as keyof ExternalDataProvider]) {
      const label = fieldLabels[field] || field;
      return `Please provide ${label} for ${provider.provider_type}`;
    }
  }

  return null;
};

// Resolve the encrypted credential fields (app_id / app_key) for an external
// provider update payload. The edit form never pre-fills secrets, and the
// server interprets each field as:
//   undefined -> COALESCE, preserve the stored value
//   null      -> clear the stored credential
//   a value   -> encrypt and store the new value
// On a same-type edit a blank field resolves to `undefined` so the existing
// secret is preserved (sending `null` here silently wiped credentials whenever
// a provider was saved without re-typing the secret). When the provider type is
// changed mid-edit, the stored credentials belong to the OLD provider, so a
// blank field instead resolves to `null` to clear them — preservation would
// otherwise leak one provider's secret into another. `yazioAppId`/`yazioAppKey`
// are the packed credentials the caller pre-merges for YAZIO; pass
// `existingProviderType` (the stored row's type) so a type change can be
// detected.
export const resolveProviderCredentialPayload = (
  editData: Partial<ExternalDataProvider>,
  yazioAppId?: string,
  yazioAppKey?: string,
  existingProviderType?: string
): {
  app_id: string | null | undefined;
  app_key: string | null | undefined;
} => {
  const type = editData.provider_type || '';

  // The stored secret belongs to the row's current type. If the type changed,
  // a blank field clears (null) rather than preserves (undefined).
  const typeChanged =
    existingProviderType !== undefined && type !== existingProviderType;
  const blankCredential = typeChanged ? null : undefined;

  let app_id: string | null | undefined;
  if (PROVIDERS_WITHOUT_APP_ID.includes(type)) {
    app_id = null;
  } else if (type === 'yazio') {
    app_id = yazioAppId;
  } else if (type === 'openfoodfacts') {
    app_id = editData.app_id || blankCredential;
  } else if (OAUTH_TOKEN_PROVIDERS.includes(type)) {
    app_id = editData.app_id?.trim() || blankCredential;
  } else {
    app_id = editData.app_id || null;
  }

  let app_key: string | null | undefined;
  if (type === 'yazio') {
    app_key = yazioAppKey;
  } else if (type === 'openfoodfacts') {
    app_key = editData.app_key || blankCredential;
  } else {
    app_key = editData.app_key?.trim() || blankCredential;
  }

  return { app_id, app_key };
};

export const getInitials = (name: string | null) => {
  if (!name) return 'U';
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
};

export const getProviderCategory = (
  provider: DataProvider
): ('food' | 'exercise' | 'other')[] => {
  return (
    provider.categories && provider.categories.length > 0
      ? provider.categories
      : ['other']
  ) as ('food' | 'exercise' | 'other')[];
};

/**
 * Sentinel provider id for the aggregated "All Providers" food search. It is
 * not a real provider, so it must be defined alongside the resolver below that
 * has to let it through; a second copy in the consuming component is how the
 * two drifted apart in the first place.
 */
export const ALL_PROVIDERS_VALUE = '__all__';

/**
 * Resolve the food-search provider to select. Precedence: the aggregated
 * "All Providers" sentinel, then an explicit manual choice, then the user's
 * persisted "All Providers" default, then their persisted single-provider
 * default, then the first available option.
 * Every returned real id is validated against the rendered option list (active
 * food-category providers); a manual pick or persisted default that points at a
 * now-inactive/non-food provider is ignored rather than returned, since an id
 * with no matching SelectItem makes the dropdown render blank.
 *
 * allProvidersDefault is a required parameter rather than an optional one so
 * that a new call site cannot silently omit it and get single-provider
 * behaviour for a user who asked for the aggregated default.
 */
export const resolveFoodProviderId = (
  manualProviderId: string | null,
  defaultFoodDataProviderId: string | null,
  foodProviderOptions: { id: string }[],
  allProvidersDefault: boolean
): string | null => {
  const optionIds = foodProviderOptions.map((o) => o.id);
  // The sentinel has a rendered SelectItem but no matching provider id, so it
  // has to bypass the option-list validation below or the dropdown snaps back
  // to a single provider and the aggregated search never runs.
  if (manualProviderId === ALL_PROVIDERS_VALUE) {
    return manualProviderId;
  }
  if (manualProviderId && optionIds.includes(manualProviderId)) {
    return manualProviderId;
  }
  // Persisted aggregated default. It lives in its own boolean preference rather
  // than in default_food_data_provider_id, which is a uuid column and cannot
  // hold the sentinel. The length check mirrors the dropdown, which only offers
  // "All Providers" above one provider: below that the option is not rendered,
  // so returning the sentinel would strand the Select on a value with no
  // SelectItem. Falling through instead degrades to the single provider without
  // touching the stored preference, so re-activating a provider restores the
  // aggregated default rather than silently losing it.
  if (allProvidersDefault && foodProviderOptions.length > 1) {
    return ALL_PROVIDERS_VALUE;
  }
  if (
    defaultFoodDataProviderId &&
    optionIds.includes(defaultFoodDataProviderId)
  ) {
    return defaultFoodDataProviderId;
  }
  return foodProviderOptions[0]?.id ?? null;
};

/**
 * Value for the Default Food Data Provider picker in settings.
 *
 * Kept next to resolveFoodProviderId because the two have to agree: that one
 * decides which provider a search actually runs against, and this one decides
 * what settings claims the default is. They diverged once, and settings showed
 * a blank trigger while search was quietly using the first active provider.
 *
 * A stored provider that is no longer active therefore resolves to the first
 * active one rather than to the placeholder. An unset default stays empty, so
 * the placeholder keeps meaning "nothing chosen" rather than "the thing you
 * chose is gone".
 */
export const resolveSettingsFoodProviderValue = (
  defaultFoodDataProviderId: string | null,
  foodProviderOptions: { id: string }[],
  allProvidersDefault: boolean
): string => {
  // Mirrors the dropdown, which only offers "All Providers" above one provider.
  if (allProvidersDefault && foodProviderOptions.length > 1) {
    return ALL_PROVIDERS_VALUE;
  }
  if (!defaultFoodDataProviderId) {
    return '';
  }
  const stored = foodProviderOptions.find(
    (p) => p.id === defaultFoodDataProviderId
  );
  return stored?.id ?? foodProviderOptions[0]?.id ?? '';
};

/**
 * Example base URL for self-hosted data provider inputs.
 * Uses RFC 2606 reserved domains (example.com) to avoid real domain squatting or phishing risks.
 */
export const getProviderBaseUrlExample = (providerType?: string): string => {
  switch (providerType) {
    case 'norish':
      return 'https://norish.example.com';
    case 'tandoor':
      return 'http://tandoor.example.com';
    case 'mealie':
      return 'http://mealie.example.com';
    default:
      return providerType
        ? `http://${providerType}.example.com`
        : 'http://mealie.example.com';
  }
};
