import externalProviderRepository from '../models/externalProviderRepository.js';
import globalSettingsRepository from '../models/globalSettingsRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import { log } from '../config/logging.js';
import {
  assertSecureOpenFoodFactsWriteBaseUrl,
  createOpenFoodFactsProviderConfigurationIdentity,
  invalidateOpenFoodFactsSession,
} from '../integrations/openfoodfacts/openFoodFactsAuth.js';
import {
  YAZIO_OAUTH_CONFIG_ERROR,
  hasYazioProviderOAuthConfig,
  resolveYazioCredentials,
} from '../integrations/yazio/yazioService.js';
import {
  evaluateOpenFoodFactsProviderCredentials,
  OPEN_FOOD_FACTS_PROVIDER_TYPE,
} from './openFoodFactsProviderCredentials.js';
import {
  assertOutboundUrlShapeAndLiteralAllowed,
  resolveFoodProviderNetworkPolicy,
  resolveHostnameForOutboundConnection,
  isOutboundUrlBlockedError,
  OutboundUrlShapeError,
} from '../utils/outboundUrlPolicy.js';
import { resolveIsAdminByUserId } from '../utils/adminCheck.js';
import { resolveCorosMcpUrl } from '../integrations/coros/corosConstants.js';
import { normalizeDexcomRegion } from '../integrations/dexcom/dexcomRegions.js';
import { updateDexcomProvider } from '../integrations/dexcom/dexcomService.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import {
  GARMIN_PERSONAL_PROVIDER_TYPE,
  MCP_SERVER_PROVIDER_TYPE,
  ROUTING_PROVIDER_TYPE,
  WEATHER_PROVIDER_TYPE,
  type McpServerOptions,
  type ExternalDataProvidersInitializer,
  mcpServerOptionsSchema,
} from '@workspace/shared';

// Provider types whose stored base_url is fetched server-side, making it an
// SSRF surface. Their base_url is validated against the food-provider network
// policy at save time.
const BASE_URL_FETCHING_PROVIDER_TYPES = new Set([
  'mealie',
  'tandoor',
  'norish',
  'zeppbridge',
  OPEN_FOOD_FACTS_PROVIDER_TYPE,
  ROUTING_PROVIDER_TYPE,
  WEATHER_PROVIDER_TYPE,
  MCP_SERVER_PROVIDER_TYPE,
]);

// Reject a private/internal base_url for the self-hosted providers (recipe,
// routing and weather).
// Admins may point at a private/LAN address (a single-user self-host is an
// admin, so no config is needed); a non-admin on a multi-user server is
// blocked unless the operator opts in, either with the admin
// `allow_private_network_food_providers` toggle or
// ALLOW_PRIVATE_NETWORK_FOOD_PROVIDERS=true.
// Reuses the same guard the AI-service URLs use, but surfaces a food-specific
// message so the user isn't told about "AI service URL".
async function validateFoodProviderBaseUrl(
  providerType: string | null | undefined,
  baseUrl: string | null | undefined,
  authenticatedUserId: string
) {
  if (!providerType || !BASE_URL_FETCHING_PROVIDER_TYPES.has(providerType)) {
    return;
  }
  if (baseUrl === undefined || baseUrl === null || baseUrl === '') return;
  // The provider services accept a scheme-less base_url and default it to
  // https:// (e.g. "mealie.example.com"). Normalize the same way before
  // validating so a bare host/IP isn't rejected as a malformed URL.
  let normalized = String(baseUrl).trim();
  if (normalized && !/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }
  const isAdmin = await resolveIsAdminByUserId(authenticatedUserId);
  const policy = await resolveFoodProviderNetworkPolicy(isAdmin);
  try {
    const url = assertOutboundUrlShapeAndLiteralAllowed(normalized, policy);
    // Resolve the hostname too, not just literal-IP shape: a non-admin could
    // otherwise point at a hostname whose A record is a private/internal
    // address (e.g. 10.0.0.1, 169.254.169.254). For admins the policy allows
    // private, so this returns without a DNS block and split-horizon
    // (public + LAN) hostnames keep working.
    await resolveHostnameForOutboundConnection(url.hostname, policy);
  } catch (error) {
    if (isOutboundUrlBlockedError(error)) {
      throw badRequest(
        'Provider base URL resolves to a private or internal address. Only admins can use a local/self-hosted address by default; to allow all users, enable "Allow Private / LAN Recipe Providers" in Admin > Global Provider Settings (the setting covers every self-hosted provider, including routing and weather) or set ALLOW_PRIVATE_NETWORK_FOOD_PROVIDERS=true in your server environment.'
      );
    }
    if (error instanceof OutboundUrlShapeError) {
      throw badRequest(
        'Provider base URL is invalid: it must be a well-formed http(s) URL without embedded credentials or URL fragments.'
      );
    }
    throw error;
  }
}

// Build a 400-tagged Error for user-input validation failures so the
// centralized errorHandler surfaces them as client errors instead of the
// default 500 Internal Server Error.
function badRequest(message: string) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

// Dexcom's link, sync, status and disconnect work on the user's Dexcom row, and
// its readings share one reserved source, so a user has at most one Dexcom row.
// The index decides; the check before a save only answers earlier.
const ONE_DEXCOM_INDEX = 'uq_external_data_providers_user_dexcom';

function secondDexcomProviderError() {
  return badRequest(
    'You already have a Dexcom provider. Edit that one instead of adding another.'
  );
}

async function refuseSecondDexcomProvider(
  userId: string,
  exceptProviderId: string | null = null
) {
  if (
    await externalProviderRepository.userHasProviderOfType(
      userId,
      'dexcom',
      exceptProviderId
    )
  ) {
    throw secondDexcomProviderError();
  }
}

// A Dexcom row keeps its region key in base_url; only the known keys are stored.
function dexcomRegionOrBadRequest(value: unknown) {
  try {
    return normalizeDexcomRegion(value);
  } catch (err: unknown) {
    throw badRequest(
      err instanceof Error ? err.message : 'Invalid Dexcom region'
    );
  }
}

// Chat acts on what a tool server returns, so one is only ever an admin's global
// provider: never a person's own row, even an admin's.
function refuseMcpServerOnUserPath(
  ...providerTypes: (string | null | undefined)[]
) {
  if (providerTypes.includes(MCP_SERVER_PROVIDER_TYPE)) {
    throw badRequest('MCP tool servers can only be managed in Admin settings.');
  }
}

// The custom food source is one instance-wide admin setting (#2455); users
// cannot add or switch to their own row through the generic provider form.
function refuseCustomFoodSourceOnUserPath(
  ...providerTypes: (string | null | undefined)[]
) {
  if (providerTypes.includes('custom')) {
    throw badRequest(
      'The custom food source can only be configured in Admin settings.'
    );
  }
}

// A Garmin Personal API key is checked by trading it with Garmin before it is
// saved, which only POST /integrations/garmin/personal/connect does. The
// generic form could otherwise save an unchecked key, or switch a row to or
// from the key kind with the other kind's credentials left in it.
function refuseGarminPersonalOnUserPath(
  newType: string | null | undefined,
  existingType?: string | null,
  changesKey = false
) {
  const switchesKind =
    newType !== undefined &&
    newType !== null &&
    newType !== existingType &&
    (newType === GARMIN_PERSONAL_PROVIDER_TYPE ||
      existingType === GARMIN_PERSONAL_PROVIDER_TYPE);
  const replacesKey =
    changesKey && existingType === GARMIN_PERSONAL_PROVIDER_TYPE;
  if (switchesKind || replacesKey) {
    throw badRequest(
      'Connect Garmin with a Personal API key from the Garmin connection screen.'
    );
  }
}

interface GlobalProviderOptionsInput {
  authenticatedUserId: string;
  providerType: string | undefined;
  /** The row's current type. Unset when the row is being created. */
  existingProviderType?: string;
  existingBaseUrl?: string | null;
  existingHasAppKey?: boolean;
  appKey?: string | null;
  existingProviderOptions?: unknown;
  baseUrl: string | null | undefined;
  providerOptions: McpServerOptions | undefined;
}

/**
 * Checks a global provider write and returns the `provider_options` to store.
 * On create, a tool server with none starts with every tool blocked; on update,
 * undefined leaves the stored options alone unless the URL changes.
 */
async function resolveGlobalProviderOptions({
  authenticatedUserId,
  providerType,
  existingProviderType,
  existingBaseUrl,
  existingHasAppKey,
  appKey,
  existingProviderOptions,
  baseUrl,
  providerOptions,
}: GlobalProviderOptionsInput): Promise<McpServerOptions | undefined> {
  const isCreate = existingProviderType === undefined;
  const nextType = providerType ?? existingProviderType;
  if (
    !isCreate &&
    nextType !== existingProviderType &&
    (nextType === MCP_SERVER_PROVIDER_TYPE ||
      existingProviderType === MCP_SERVER_PROVIDER_TYPE)
  ) {
    throw badRequest(
      'An MCP tool server cannot change to or from another type.'
    );
  }
  if (nextType !== MCP_SERVER_PROVIDER_TYPE) {
    if (providerOptions !== undefined) {
      throw badRequest('Only an MCP tool server has provider_options.');
    }
    return undefined;
  }
  if (isCreate || baseUrl !== undefined) {
    if (!baseUrl) {
      throw badRequest('An MCP tool server needs a server URL.');
    }
    await validateFoodProviderBaseUrl(nextType, baseUrl, authenticatedUserId);
  }
  const urlChanged =
    !isCreate && baseUrl !== undefined && baseUrl?.trim() !== existingBaseUrl;
  if (urlChanged && existingHasAppKey && !appKey?.trim()) {
    throw badRequest('Enter the token again when you change the server URL.');
  }
  if (providerOptions !== undefined) return providerOptions;
  if (urlChanged) {
    const storedOptions = mcpServerOptionsSchema.safeParse(
      existingProviderOptions
    );
    return {
      allowed_tools: [],
      send_user_id: storedOptions.success
        ? storedOptions.data.send_user_id
        : false,
    };
  }
  return isCreate ? { allowed_tools: [], send_user_id: false } : undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function hasYazioLoginCredentials(appId: any, appKey: any) {
  const credentials = resolveYazioCredentials({
    username: appId,
    password: appKey,
  });
  return !!credentials.username && !!credentials.password;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function hasYazioClientCredentials(appId: any, appKey: any) {
  return hasYazioProviderOAuthConfig({
    username: appId,
    password: appKey,
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function validateYazioProviderCredentials(appId: any, appKey: any) {
  const hasLogin = hasYazioLoginCredentials(appId, appKey);
  const hasClient = hasYazioClientCredentials(appId, appKey);

  if (!hasLogin || !hasClient) {
    throw badRequest(
      'YAZIO credentials must include Email/Username, Password, Client ID, and Client Secret.'
    );
  }
}

type ProviderResponseRow = Record<string, unknown>;

function stripCredentialStorageFields(
  provider: ProviderResponseRow
): ProviderResponseRow {
  const sanitized = { ...provider };
  for (const field of Object.keys(sanitized)) {
    if (
      field.startsWith('encrypted_') ||
      field.endsWith('_iv') ||
      field.endsWith('_tag')
    ) {
      delete sanitized[field];
    }
  }
  return sanitized;
}

function omitProviderFields(
  provider: ProviderResponseRow,
  fields: readonly string[]
): ProviderResponseRow {
  const sanitized = { ...provider };
  for (const field of fields) {
    delete sanitized[field];
  }
  return sanitized;
}

// Serialized database ciphertext, IVs, and authentication tags never belong
// in a browser response. Non-owners additionally cannot receive decrypted
// credentials, and OFF passwords stay server-side even for the row owner.
function redactCredentialsForNonOwner(
  provider: ProviderResponseRow,
  authenticatedUserId: string
): ProviderResponseRow {
  const sanitized = stripCredentialStorageFields(provider);
  if (sanitized.user_id === authenticatedUserId) {
    // OFF passwords and Garmin Personal API keys stay server-side: a key is
    // shown once, when it is connected, and never again.
    return sanitized.provider_type === OPEN_FOOD_FACTS_PROVIDER_TYPE ||
      sanitized.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE
      ? omitProviderFields(sanitized, ['app_key'])
      : sanitized;
  }
  return omitProviderFields(sanitized, ['app_id', 'app_key']);
}

// Strip every decrypted secret from a single provider's detail row before it
// leaves the server to a non-owner. Unlike `redactCredentialsForNonOwner`
// (which only sheds `app_id`/`app_key`), the by-id detail row also carries the
// decrypted Garmin session dump and the provider's base URL / external user id,
// so the detail endpoint needs a wider net. Non-OFF owners retain the decrypted
// values required by existing browser integrations such as Nutritionix.
function redactProviderDetailsForNonOwner(
  provider: null,
  authenticatedUserId: string
): null;
function redactProviderDetailsForNonOwner(
  provider: ProviderResponseRow,
  authenticatedUserId: string
): ProviderResponseRow;
function redactProviderDetailsForNonOwner(
  provider: ProviderResponseRow | null,
  authenticatedUserId: string
): ProviderResponseRow | null;
function redactProviderDetailsForNonOwner(
  provider: ProviderResponseRow | null,
  authenticatedUserId: string
): ProviderResponseRow | null {
  if (!provider) {
    return null;
  }
  const sanitized = stripCredentialStorageFields(provider);
  if (sanitized.user_id === authenticatedUserId) {
    return sanitized.provider_type === OPEN_FOOD_FACTS_PROVIDER_TYPE ||
      sanitized.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE
      ? omitProviderFields(sanitized, ['app_key'])
      : sanitized;
  }
  return omitProviderFields(sanitized, [
    'app_id',
    'app_key',
    'garth_dump',
    'external_user_id',
    'base_url',
  ]);
}

function redactGlobalProviderForBrowser(
  provider: ProviderResponseRow
): ProviderResponseRow {
  return omitProviderFields(stripCredentialStorageFields(provider), [
    'app_key',
  ]);
}

// Keep misconfigured YAZIO rows visible in Settings while preventing clients
// from offering them as usable search providers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyRuntimeAvailability(provider: any) {
  if (
    provider.provider_type === 'yazio' &&
    (!hasYazioProviderOAuthConfig({
      username: provider.app_id,
      password: provider.app_key,
    }) ||
      !hasYazioLoginCredentials(provider.app_id, provider.app_key))
  ) {
    return {
      ...provider,
      is_active: false,
      availability_error: YAZIO_OAUTH_CONFIG_ERROR,
    };
  }

  return provider;
}

function stripCredentialSecret(
  provider: ProviderResponseRow
): ProviderResponseRow {
  return omitProviderFields(stripCredentialStorageFields(provider), [
    'app_key',
  ]);
}

async function getExternalDataProviders(
  targetUserId: string,
  authenticatedUserId: string = targetUserId
) {
  try {
    const providers = await externalProviderRepository.getExternalDataProviders(
      targetUserId,
      authenticatedUserId
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const providersWithVisibility = providers.map((p: any) =>
      stripCredentialSecret(
        redactCredentialsForNonOwner(
          applyRuntimeAvailability({
            ...p,

            visibility: p.is_public
              ? 'public'
              : p.user_id === authenticatedUserId
                ? 'private'
                : 'family',

            is_public: !!p.is_public,

            has_token:
              p.encrypted_access_token !== null &&
              p.encrypted_access_token !== undefined,
          }),
          authenticatedUserId
        )
      )
    );
    // log('debug', `externalProviderService: Providers from repository for user ${userId}:`, providersWithVisibility);
    return providersWithVisibility;
  } catch (error) {
    log(
      'error',
      `Error fetching external data providers for target user ${targetUserId} by ${authenticatedUserId} in externalProviderService:`,
      error
    );
    throw error;
  }
}
async function getExternalDataProvidersForUser(
  authenticatedUserId: string,
  targetUserId: string
) {
  try {
    if (authenticatedUserId !== targetUserId) {
      const hasPermission = await canAccessUserData(
        targetUserId,
        'share_external_providers',
        authenticatedUserId
      );
      if (!hasPermission) {
        throw new Error(
          'Forbidden: You do not have permission to access external data providers for this user.'
        );
      }
    }
    // RLS will enforce visibility (owner/family/public). Use the viewer-scoped repository call
    // to let the DB filter rows. Then map visibility for the response.
    const providers =
      await externalProviderRepository.getExternalDataProvidersByUserId(
        authenticatedUserId,
        targetUserId
      );
    // Filter out restricted providers for non-owners using the dynamic flag
    const filteredProviders =
      authenticatedUserId === targetUserId
        ? providers
        : providers.filter((p) => !p.is_strictly_private);
    const providersWithVisibility = filteredProviders.map((p) =>
      redactCredentialsForNonOwner(
        applyRuntimeAvailability({
          ...p,
          visibility: p.is_public
            ? 'public'
            : p.user_id === authenticatedUserId
              ? 'private'
              : 'family',
          is_public: !!p.is_public,
          has_token:
            p.encrypted_access_token !== null &&
            p.encrypted_access_token !== undefined,
        }),
        authenticatedUserId
      )
    );
    return providersWithVisibility;
  } catch (error) {
    log(
      'error',
      `Error fetching external data providers for target user ${targetUserId} by ${authenticatedUserId} in externalProviderService:`,
      error
    );
    throw error;
  }
}

type ProviderWrite = Omit<
  ExternalDataProvidersInitializer,
  'user_id' | 'provider_type'
> & {
  user_id?: string;
  provider_type: string;
};

async function createExternalDataProvider(
  authenticatedUserId: string,
  providerData: ProviderWrite
) {
  try {
    refuseMcpServerOnUserPath(providerData.provider_type);
    refuseCustomFoodSourceOnUserPath(providerData.provider_type);
    refuseGarminPersonalOnUserPath(providerData.provider_type);
    providerData.user_id = authenticatedUserId;
    providerData.is_public = false; // Regular users cannot create global public providers
    await validateFoodProviderBaseUrl(
      providerData.provider_type,
      providerData.base_url,
      authenticatedUserId
    );
    const openFoodFactsCredentials = evaluateOpenFoodFactsProviderCredentials(
      undefined,
      providerData
    );
    Object.assign(providerData, openFoodFactsCredentials.credentialPatch);
    if (providerData.provider_type === 'yazio') {
      validateYazioProviderCredentials(
        providerData.app_id,
        providerData.app_key
      );
    }
    if (providerData.provider_type === 'coros_mcp') {
      try {
        providerData.base_url = resolveCorosMcpUrl(providerData.base_url);
      } catch (err: unknown) {
        throw badRequest(
          err instanceof Error ? err.message : 'Invalid COROS MCP URL'
        );
      }
      delete providerData.app_id;
      delete providerData.app_key;
    }
    if (providerData.provider_type === 'dexcom') {
      await refuseSecondDexcomProvider(authenticatedUserId);
      providerData.base_url = dexcomRegionOrBadRequest(providerData.base_url);
    }
    const newProvider =
      await externalProviderRepository.createExternalDataProvider(providerData);
    if (
      providerData.provider_type === OPEN_FOOD_FACTS_PROVIDER_TYPE &&
      newProvider?.id
    ) {
      invalidateOpenFoodFactsSession(authenticatedUserId, newProvider.id);
    }
    return newProvider;
  } catch (error) {
    if (isUniqueViolationOn(error, ONE_DEXCOM_INDEX)) {
      throw secondDexcomProviderError();
    }
    log(
      'error',
      `Error creating external data provider for user ${authenticatedUserId} in externalProviderService:`,
      error
    );
    throw error;
  }
}
async function updateExternalDataProvider(
  authenticatedUserId: string,
  providerId: string,
  updateData: Partial<ProviderWrite>
) {
  try {
    const isOwner =
      await externalProviderRepository.checkExternalDataProviderOwnership(
        providerId,
        authenticatedUserId
      );
    if (!isOwner) {
      throw new Error(
        'Forbidden: You do not have permission to update this external data provider.'
      );
    }
    // Users cannot change private providers to public
    if (updateData.is_public !== undefined) {
      delete updateData.is_public;
    }
    // Fetch current provider once — used for several guards and to know whether
    // we need to invalidate the OFF session cache after the update.
    const existingProvider =
      await externalProviderRepository.getExternalDataProviderById(providerId);
    refuseMcpServerOnUserPath(
      updateData.provider_type,
      existingProvider?.provider_type
    );
    refuseCustomFoodSourceOnUserPath(
      updateData.provider_type,
      existingProvider?.provider_type
    );
    if (
      existingProvider?.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE &&
      (updateData.app_key === '' || updateData.app_key === null)
    ) {
      // A blank key field is not a credential change; keep the checked key.
      delete updateData.app_key;
    }
    if (
      existingProvider?.provider_type === GARMIN_PERSONAL_PROVIDER_TYPE &&
      updateData.provider_name !== undefined &&
      updateData.provider_name !== existingProvider.provider_name
    ) {
      // Garmin lookups find the connection by its fixed name `garmin`.
      throw badRequest('The Garmin connection name cannot be changed.');
    }
    refuseGarminPersonalOnUserPath(
      updateData.provider_type,
      existingProvider?.provider_type,
      typeof updateData.app_key === 'string' && updateData.app_key !== ''
    );

    // Validate against the effective (post-update) provider type and base_url so
    // switching a provider to mealie/tandoor/norish, or repointing its base_url,
    // is guarded the same as a fresh create.
    await validateFoodProviderBaseUrl(
      updateData.provider_type ?? existingProvider?.provider_type,
      updateData.base_url ?? existingProvider?.base_url,
      authenticatedUserId
    );

    const openFoodFactsCredentials = evaluateOpenFoodFactsProviderCredentials(
      existingProvider,
      updateData
    );
    Object.assign(updateData, openFoodFactsCredentials.credentialPatch);

    // Credential validation follows the post-update provider type. The old
    // type is relevant only for invalidating an existing OFF session below.
    const isYazio = openFoodFactsCredentials.finalProviderType === 'yazio';
    const effectiveProviderType =
      updateData.provider_type ?? existingProvider?.provider_type;
    if (effectiveProviderType === 'coros_mcp') {
      if (updateData.base_url !== undefined) {
        try {
          updateData.base_url = resolveCorosMcpUrl(updateData.base_url);
        } catch (err: unknown) {
          throw badRequest(
            err instanceof Error ? err.message : 'Invalid COROS MCP URL'
          );
        }
      }
      delete updateData.app_id;
      delete updateData.app_key;
    }
    const becomesDexcom =
      updateData.provider_type === 'dexcom' &&
      existingProvider?.provider_type !== 'dexcom';
    if (becomesDexcom) {
      await refuseSecondDexcomProvider(authenticatedUserId, providerId);
    }
    if (
      effectiveProviderType === 'dexcom' &&
      // The other type's URL is not a region, so entering Dexcom always sets one.
      (becomesDexcom || updateData.base_url !== undefined)
    ) {
      updateData.base_url = dexcomRegionOrBadRequest(updateData.base_url);
    }
    if (isYazio) {
      // Only preserve stored credentials when the row is already YAZIO. When the
      // type is being changed to YAZIO from another provider, the stored
      // app_id/app_key belong to that old provider and must not be merged in, or
      // the old provider's secret would leak into the new YAZIO credentials.
      const existingYazio =
        existingProvider?.provider_type === 'yazio'
          ? existingProvider
          : undefined;
      const resolveField = (
        nextVal: string | null | undefined,
        currentVal: string | null | undefined
      ) => {
        if (nextVal === null) return null;
        if (nextVal === undefined) return currentVal;
        return nextVal;
      };
      const nextAppId = resolveField(updateData.app_id, existingYazio?.app_id);
      const nextAppKey = resolveField(
        updateData.app_key,
        existingYazio?.app_key
      );
      const currentCredentials = resolveYazioCredentials({
        username: existingYazio?.app_id ?? undefined,
        password: existingYazio?.app_key ?? undefined,
      });
      const nextCredentials = resolveYazioCredentials({
        username: nextAppId ?? undefined,
        password: nextAppKey ?? undefined,
      });
      const mergedCredentials = {
        username: nextCredentials.username || currentCredentials.username,
        password: nextCredentials.password || currentCredentials.password,
        clientId: nextCredentials.clientId || currentCredentials.clientId,
        clientSecret:
          nextCredentials.clientSecret || currentCredentials.clientSecret,
      };
      validateYazioProviderCredentials(
        JSON.stringify({
          username: mergedCredentials.username || '',
          clientId: mergedCredentials.clientId || '',
        }),
        JSON.stringify({
          password: mergedCredentials.password || '',
          clientSecret: mergedCredentials.clientSecret || '',
        })
      );

      // Normalize partial YAZIO credential edits into the packed storage format.
      // This lets users update only Client ID or Client Secret without needing
      // to re-enter every existing value.
      if (updateData.app_id !== undefined || updateData.app_key !== undefined) {
        updateData.app_id = JSON.stringify({
          username: mergedCredentials.username || '',
          clientId: mergedCredentials.clientId || '',
        });
        updateData.app_key = JSON.stringify({
          password: mergedCredentials.password || '',
          clientSecret: mergedCredentials.clientSecret || '',
        });
      }
    }

    const save =
      effectiveProviderType === 'dexcom' ||
      existingProvider?.provider_type === 'dexcom'
        ? updateDexcomProvider
        : externalProviderRepository.updateExternalDataProvider;
    const updatedProvider = await save(
      providerId,
      authenticatedUserId,
      updateData
    );
    if (!updatedProvider) {
      throw new Error(
        'External data provider not found or not authorized to update.'
      );
    }
    if (openFoodFactsCredentials.shouldInvalidateSession) {
      invalidateOpenFoodFactsSession(authenticatedUserId, providerId);
    }
    return updatedProvider;
  } catch (error) {
    if (isUniqueViolationOn(error, ONE_DEXCOM_INDEX)) {
      throw secondDexcomProviderError();
    }
    log(
      'error',
      `Error updating external data provider ${providerId} by user ${authenticatedUserId} in externalProviderService:`,
      error
    );
    throw error;
  }
}

async function getExternalDataProviderDetails(
  authenticatedUserId: string,
  providerId: string
) {
  try {
    const hasAccess =
      await externalProviderRepository.checkExternalDataProviderAccess(
        providerId,
        authenticatedUserId
      );
    const details = hasAccess
      ? await externalProviderRepository.getExternalDataProviderById(providerId)
      : null;
    // An active global row passes the access check for everyone, and the row's
    // owner would get its token back, so a tool server is refused here too.
    if (!hasAccess || details?.provider_type === MCP_SERVER_PROVIDER_TYPE) {
      throw new Error(
        'Forbidden: You do not have permission to access this external data provider.'
      );
    }
    return details;
  } catch (error) {
    log(
      'error',
      `Error fetching external data provider details for ${providerId} by user ${authenticatedUserId} in externalProviderService:`,
      error
    );
    throw error;
  }
}

async function deleteExternalDataProvider(
  authenticatedUserId: string,
  providerId: string
) {
  try {
    const isOwner =
      await externalProviderRepository.checkExternalDataProviderOwnership(
        providerId,
        authenticatedUserId
      );
    if (!isOwner) {
      throw new Error(
        'Forbidden: You do not have permission to delete this external data provider.'
      );
    }
    const existingProvider =
      await externalProviderRepository.getExternalDataProviderById(providerId);
    refuseMcpServerOnUserPath(existingProvider?.provider_type);
    const success = await externalProviderRepository.deleteExternalDataProvider(
      providerId,
      authenticatedUserId
    );
    if (!success) {
      throw new Error(
        'External data provider not found or not authorized to delete.'
      );
    }
    invalidateOpenFoodFactsSession(authenticatedUserId, providerId);
    return true;
  } catch (error) {
    log(
      'error',
      `Error deleting external data provider ${providerId} by user ${authenticatedUserId} in externalProviderService:`,
      error
    );
    throw error;
  }
}

// Returns the id of the first active OFF provider owned by (or shared with)
// the user, preferring one with populated login credentials — those enable
// authenticated requests, which helps with rate limiting. Falls back to the
// first active OFF provider without credentials (e.g. the seeded global
// default row, or a self-hosted row configured with only a custom base_url
// and no login) so a self-hosted-only setup is still selected: base_url
// must be resolved for every OFF call now, not just credentialed ones.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getActiveOpenFoodFactsProviderId(userId: any) {
  try {
    const providers =
      await externalProviderRepository.getExternalDataProvidersByUserId(
        userId,
        userId
      );
    const isActiveOff = (p: { provider_type: string; is_active: boolean }) =>
      p.provider_type === 'openfoodfacts' && p.is_active;
    const match =
      providers.find((p) => isActiveOff(p) && p.app_id && p.app_key) ||
      providers.find((p) => isActiveOff(p));
    return match ? match.id : null;
  } catch (error) {
    log(
      'warn',
      `getActiveOpenFoodFactsProviderId failed for user ${userId}:`,
      error
    );
    return null;
  }
}

interface WritableOpenFoodFactsProviderRow {
  id: string;
  user_id: string;
  provider_type: string;
  is_active: boolean | null;
  is_public: boolean;
  app_id: string | null;
  app_key: string | null;
  base_url?: string | null;
}

export interface WritableOpenFoodFactsProvider {
  id: string;
  scope: 'personal' | 'global';
  configurationIdentity: string;
}

function hasWritableOpenFoodFactsCredentials(
  provider: WritableOpenFoodFactsProviderRow
): boolean {
  const hasCredentials =
    provider.provider_type === 'openfoodfacts' &&
    provider.is_active === true &&
    typeof provider.app_id === 'string' &&
    provider.app_id.trim().length > 0 &&
    typeof provider.app_key === 'string' &&
    provider.app_key.length > 0;
  if (!hasCredentials) return false;

  try {
    assertSecureOpenFoodFactsWriteBaseUrl(provider.base_url);
    return true;
  } catch {
    return false;
  }
}

async function getAvailableOpenFoodFactsProvider(
  authenticatedUserId: string
): Promise<WritableOpenFoodFactsProvider | null> {
  const providers = (await externalProviderRepository.getExternalDataProviders(
    authenticatedUserId
  )) as WritableOpenFoodFactsProviderRow[];

  const personal = providers.find(
    (provider) =>
      !provider.is_public &&
      provider.user_id === authenticatedUserId &&
      hasWritableOpenFoodFactsCredentials(provider)
  );
  if (personal) {
    return {
      id: personal.id,
      scope: 'personal',
      configurationIdentity:
        createOpenFoodFactsProviderConfigurationIdentity(personal),
    };
  }

  const global = providers.find(
    (provider) =>
      provider.is_public && hasWritableOpenFoodFactsCredentials(provider)
  );
  return global
    ? {
        id: global.id,
        scope: 'global',
        configurationIdentity:
          createOpenFoodFactsProviderConfigurationIdentity(global),
      }
    : null;
}

async function getAutomaticOpenFoodFactsProvider(
  authenticatedUserId: string
): Promise<WritableOpenFoodFactsProvider | null> {
  const [serverEnabled, preferences] = await Promise.all([
    globalSettingsRepository.isOpenFoodFactsContributionAllowed(),
    preferenceRepository.getOpenFoodFactsContributionPreferences(
      authenticatedUserId
    ),
  ]);
  if (!serverEnabled || !preferences.enabled) return null;
  return getAvailableOpenFoodFactsProvider(authenticatedUserId);
}

// The custom food source is usable only while its global provider row exists
// and is active. Admin deactivation must stop searches before any outbound
// request uses the stored config and headers.
async function assertActiveGlobalCustomProvider() {
  const provider = await externalProviderRepository.getGlobalCustomProvider();
  if (!provider || !provider.is_active) {
    throw Object.assign(new Error('Provider not found or is inactive'), {
      status: 400,
    });
  }
  return provider;
}

// A type nobody but an admin can add stays off every other list, including the
// one chat reads out.
async function getExternalProviderTypes({ includeAdminOnly = false } = {}) {
  const types = await externalProviderRepository.getExternalProviderTypes();
  // 'custom' is an instance-wide admin setting configured from its own Admin
  // card, never through the per-user / generic global provider form.
  const withoutCustom = types.filter(
    (type: { id: string }) => type.id !== 'custom'
  );
  return includeAdminOnly
    ? withoutCustom
    : withoutCustom.filter(
        (type: { id: string }) => type.id !== MCP_SERVER_PROVIDER_TYPE
      );
}

export { getExternalDataProviders };
export { getExternalDataProvidersForUser };
export { createExternalDataProvider };
export { updateExternalDataProvider };
export { getExternalDataProviderDetails };
export { redactProviderDetailsForNonOwner };
export { redactGlobalProviderForBrowser };
export { deleteExternalDataProvider };
export { getExternalProviderTypes };
export { assertActiveGlobalCustomProvider };
export { getAvailableOpenFoodFactsProvider };
export { getAutomaticOpenFoodFactsProvider };
export { validateFoodProviderBaseUrl };
export { resolveGlobalProviderOptions };
export default {
  getExternalDataProviders,
  getExternalDataProvidersForUser,
  createExternalDataProvider,
  updateExternalDataProvider,
  getExternalDataProviderDetails,
  redactProviderDetailsForNonOwner,
  redactGlobalProviderForBrowser,
  deleteExternalDataProvider,
  getActiveOpenFoodFactsProviderId,
  getAvailableOpenFoodFactsProvider,
  getAutomaticOpenFoodFactsProvider,
  getExternalProviderTypes,
  assertActiveGlobalCustomProvider,
  validateFoodProviderBaseUrl,
  resolveGlobalProviderOptions,
};
