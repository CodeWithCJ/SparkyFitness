import {
  foodProviderImageParamsSchema,
  isFoodProviderImageProviderType,
  isFoodProviderImageSrc,
  type FoodProviderImageProviderType,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { mealieAuthorizationHeader } from '../integrations/mealie/mealieService.js';
import { norishAuthHeaders } from '../integrations/norish/norishService.js';
import { tandoorAuthorizationHeader } from '../integrations/tandoor/tandoorService.js';
import { parseProviderOrigin } from '../utils/foodProviderImagePath.js';
import { hasValidProviderImageSignature } from '../utils/foodProviderImageSignature.js';
import { describeError } from '../utils/errors.js';
import { foodProviderPolicyFor } from '../utils/foodProviderPolicy.js';
import {
  IMAGE_CONTENT_TYPE_EXTENSIONS,
  MAX_IMAGE_BYTES,
  MAX_REDIRECTS,
  REDIRECT_STATUSES,
} from '../utils/imageDownloader.js';
import {
  createGuardedFetch,
  getOutboundUrlBlockedError,
} from '../utils/outboundUrlPolicy.js';
import externalProviderService from './externalProviderService.js';

/**
 * Recipe pictures of a self-hosted food provider (#4031): the one fetch path
 * behind the `/api/v2/food-provider-images` route and the save-time download.
 * It follows the provider's own rules: the provider's base URL and credentials,
 * private addresses only where the food-provider policy allows them, only paths
 * on the provider's origin that the server signed, raster image types and a
 * size limit.
 */

const DEFAULT_DEADLINE_MS = 20_000;
const ACCEPT_HEADER = 'image/png,image/jpeg,image/gif,image/webp';

export type ProviderImageErrorCode =
  | 'invalid_request'
  | 'provider_not_found'
  | 'invalid_signature'
  | 'redirect_off_host'
  | 'blocked'
  | 'upstream_unreachable'
  | 'upstream_status'
  | 'not_an_image'
  | 'too_large'
  | 'timeout'
  | 'aborted';

/** A failure with a status and a short code that is safe to show a client. */
export class ProviderImageError extends Error {
  status: 400 | 403 | 404 | 502 | 504;
  code: ProviderImageErrorCode;

  constructor(
    status: 400 | 403 | 404 | 502 | 504,
    code: ProviderImageErrorCode
  ) {
    super(code);
    this.name = 'ProviderImageError';
    this.status = status;
    this.code = code;
  }
}

function credentialHeaders(
  providerType: FoodProviderImageProviderType,
  apiKey: string | null | undefined
): Record<string, string> {
  if (!apiKey) return {};
  switch (providerType) {
    case 'tandoor':
      return { Authorization: tandoorAuthorizationHeader(apiKey) };
    case 'mealie':
      return { Authorization: mealieAuthorizationHeader(apiKey) };
    case 'norish':
      return norishAuthHeaders(apiKey);
  }
}

function resolveRedirect(location: string | null, from: URL): URL | null {
  if (!location) return null;
  try {
    return new URL(location, from);
  } catch {
    return null;
  }
}

export interface OpenedProviderImage {
  /** The upstream response with its body unread. */
  response: Response;
  contentType: string;
  contentLength: number | null;
  /** The final provider URL; names the saved file, never sent to a client. */
  sourceUrl: string;
}

interface OpenProviderImageOptions {
  signal?: AbortSignal;
  /** Epoch ms after which the fetch gives up (default 20 s from now). */
  deadlineAt?: number;
}

async function loadProvider(actorUserId: string, providerId: string) {
  let details: Awaited<
    ReturnType<typeof externalProviderService.getExternalDataProviderDetails>
  >;
  try {
    details = await externalProviderService.getExternalDataProviderDetails(
      actorUserId,
      providerId
    );
  } catch {
    throw new ProviderImageError(404, 'provider_not_found');
  }
  if (
    !details ||
    !details.is_active ||
    !isFoodProviderImageProviderType(details.provider_type) ||
    !details.base_url
  ) {
    throw new ProviderImageError(404, 'provider_not_found');
  }
  const origin = parseProviderOrigin(details.base_url);
  if (!origin) throw new ProviderImageError(404, 'provider_not_found');
  return {
    ownerUserId: typeof details.user_id === 'string' ? details.user_id : null,
    providerType: details.provider_type,
    apiKey: details.app_key as string | null | undefined,
    origin,
  };
}

/**
 * A provider the actor does not own (shared, or a global one) was set up by
 * someone else, who may have pointed it at an internal host. A shared food can
 * carry a picture path for it, so the actor's view would trigger the fetch:
 * private addresses are therefore allowed only when BOTH the actor and the
 * owner's own role/settings allow them (the stricter of the two). Admin-owned
 * global providers used by non-admins behave exactly as searches do.
 */
async function policyForProvider(
  actorUserId: string,
  ownerUserId: string | null
) {
  const actorPolicy = await foodProviderPolicyFor(actorUserId);
  if (!ownerUserId || ownerUserId === actorUserId) return actorPolicy;
  const ownerPolicy = await foodProviderPolicyFor(ownerUserId);
  return actorPolicy.allowPrivateNetwork && !ownerPolicy.allowPrivateNetwork
    ? ownerPolicy
    : actorPolicy;
}

/**
 * Opens one picture of a provider the actor may use. The caller reads the
 * body (and cancels it when it refuses the picture).
 */
export async function openProviderImage(
  actorUserId: string,
  providerId: string,
  src: string,
  sig: string,
  options: OpenProviderImageOptions = {}
): Promise<OpenedProviderImage> {
  if (!foodProviderImageParamsSchema.safeParse({ providerId }).success) {
    throw new ProviderImageError(404, 'provider_not_found');
  }
  if (!isFoodProviderImageSrc(src)) {
    throw new ProviderImageError(400, 'invalid_request');
  }
  const provider = await loadProvider(actorUserId, providerId);
  // Only a path the server itself made from this provider's recipe answer, at
  // the provider's current origin; anything else is never fetched.
  if (!hasValidProviderImageSignature(providerId, provider.origin, src, sig)) {
    throw new ProviderImageError(403, 'invalid_signature');
  }
  const policy = await policyForProvider(actorUserId, provider.ownerUserId);
  const guardedFetch = createGuardedFetch(policy);

  let target: URL;
  try {
    target = new URL(src, provider.origin);
  } catch {
    throw new ProviderImageError(400, 'invalid_request');
  }
  if (target.origin !== provider.origin) {
    throw new ProviderImageError(400, 'invalid_request');
  }

  const deadlineSignal = AbortSignal.timeout(
    Math.max(
      0,
      (options.deadlineAt ?? Date.now() + DEFAULT_DEADLINE_MS) - Date.now()
    )
  );
  const signal = options.signal
    ? AbortSignal.any([deadlineSignal, options.signal])
    : deadlineSignal;
  const headers = {
    Accept: ACCEPT_HEADER,
    // Ask for the bytes as stored; the route never forwards a length anyway.
    'Accept-Encoding': 'identity',
    ...credentialHeaders(provider.providerType, provider.apiKey),
  };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Response;
    try {
      response = await guardedFetch(target.toString(), {
        method: 'GET',
        headers,
        signal,
      });
    } catch (error) {
      if (options.signal?.aborted) {
        throw new ProviderImageError(504, 'aborted');
      }
      if (deadlineSignal.aborted) {
        throw new ProviderImageError(504, 'timeout');
      }
      if (getOutboundUrlBlockedError(error)) {
        log(
          'warn',
          `[foodProviderImage] ${provider.providerType} picture blocked by the network policy`
        );
        throw new ProviderImageError(502, 'blocked');
      }
      log(
        'warn',
        `[foodProviderImage] ${provider.providerType} picture fetch failed: ${describeError(error)}`
      );
      throw new ProviderImageError(502, 'upstream_unreachable');
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      const next = resolveRedirect(location, target);
      // Credentials go only to the provider's own origin.
      if (!next || next.origin !== provider.origin) {
        throw new ProviderImageError(502, 'redirect_off_host');
      }
      target = next;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new ProviderImageError(502, 'upstream_status');
    }
    const contentType = (response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!IMAGE_CONTENT_TYPE_EXTENSIONS.has(contentType)) {
      await response.body?.cancel().catch(() => {});
      throw new ProviderImageError(502, 'not_an_image');
    }
    const declared = response.headers.get('content-length');
    const contentLength =
      declared !== null && Number.isFinite(Number(declared))
        ? Number(declared)
        : null;
    if (contentLength !== null && contentLength > MAX_IMAGE_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new ProviderImageError(502, 'too_large');
    }
    return {
      response,
      contentType,
      contentLength,
      sourceUrl: target.toString(),
    };
  }
  throw new ProviderImageError(502, 'upstream_unreachable');
}
