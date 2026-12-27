import dns from 'node:dns/promises';
import net from 'node:net';
import ipaddr from 'ipaddr.js';
import undici, { type Dispatcher } from 'undici';
import {
  isPrivateNetworkAiAllowed,
  isPrivateNetworkFoodProvidersAllowed,
} from '../models/globalSettingsRepository.js';
import type { QueryDeadlineOptions } from '../db/queryDeadline.js';

const { Agent, buildConnector, Dispatcher1Wrapper } = undici;

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

export interface AiNetworkPolicy {
  allowPrivateNetwork: boolean;
  reason: 'admin' | 'global' | 'env' | 'settings' | 'public-only';
}

interface AiServicePolicySource {
  is_public?: boolean | null;
  source?: string | null;
}

interface LookupAddress {
  address: string;
  family: number;
}

export class OutboundUrlBlockedError extends Error {
  statusCode = 403;
  code = 'private_network_forbidden';

  constructor(
    message = 'Private or internal AI service URLs are not allowed. To allow connections to local services (e.g., local Ollama), enable "Allow Private Network Endpoints" in Admin > Global AI Settings (or set ALLOW_PRIVATE_NETWORK_AI=true in your server environment).'
  ) {
    super(message);
    this.name = 'OutboundUrlBlockedError';
  }
}

// A URL fetch could never use regardless of trust (malformed, wrong scheme,
// embedded credentials) — bad input (400), not a network-policy denial (403).
export class OutboundUrlShapeError extends Error {
  statusCode = 400;
  code = 'invalid_outbound_url';

  constructor(message: string) {
    super(message);
    this.name = 'OutboundUrlShapeError';
  }
}

export const PUBLIC_ONLY_AI_NETWORK_POLICY: AiNetworkPolicy = {
  allowPrivateNetwork: false,
  reason: 'public-only',
};

export function requiresUserSuppliedAiUrl(serviceType: string): boolean {
  return (
    serviceType === 'ollama' ||
    serviceType === 'openai_compatible' ||
    serviceType === 'custom'
  );
}

export function deriveAiNetworkPolicy(
  aiService: AiServicePolicySource | null | undefined,
  isAdmin: boolean,
  allowPrivateNetworkSetting?: boolean
): AiNetworkPolicy {
  if (isAdmin) {
    return { allowPrivateNetwork: true, reason: 'admin' };
  }
  if (aiService?.is_public || aiService?.source === 'global') {
    return { allowPrivateNetwork: true, reason: 'global' };
  }
  if (
    allowPrivateNetworkSetting === true ||
    process.env.ALLOW_PRIVATE_NETWORK_AI === 'true'
  ) {
    return {
      allowPrivateNetwork: true,
      reason: allowPrivateNetworkSetting ? 'settings' : 'env',
    };
  }
  return PUBLIC_ONLY_AI_NETWORK_POLICY;
}

/**
 * The form callers should use: `deriveAiNetworkPolicy` plus the admin
 * `allow_private_network_ai` toggle. The sync derive already covers every case
 * that grants private access without touching the database (admin, global
 * service, env opt-in), so the settings lookup only runs when the answer would
 * otherwise be a denial — the common paths cost no extra query.
 */
export async function resolveAiNetworkPolicy(
  aiService: AiServicePolicySource | null | undefined,
  isAdmin: boolean,
  options?: QueryDeadlineOptions
): Promise<AiNetworkPolicy> {
  const policy = deriveAiNetworkPolicy(aiService, isAdmin);
  if (policy.allowPrivateNetwork) {
    return policy;
  }
  return deriveAiNetworkPolicy(
    aiService,
    isAdmin,
    await isPrivateNetworkAiAllowed(options)
  );
}

// Outbound policy for user-configured self-hosted food providers (Mealie,
// Tandoor, Norish). Mirrors the AI policy: admins may point at a private/LAN
// address (a single-user self-host IS an admin, so their local recipe server
// works with no extra config), while a non-admin user on a multi-user server
// is blocked unless the operator opts in via Admin settings or env fallback.
export function deriveFoodProviderNetworkPolicy(
  isAdmin: boolean,
  allowPrivateNetworkSetting?: boolean
): AiNetworkPolicy {
  if (isAdmin) {
    return { allowPrivateNetwork: true, reason: 'admin' };
  }
  if (
    allowPrivateNetworkSetting === true ||
    process.env.ALLOW_PRIVATE_NETWORK_FOOD_PROVIDERS === 'true'
  ) {
    return {
      allowPrivateNetwork: true,
      reason: allowPrivateNetworkSetting ? 'settings' : 'env',
    };
  }
  return { allowPrivateNetwork: false, reason: 'public-only' };
}

/**
 * The form callers should use: `deriveFoodProviderNetworkPolicy` plus the admin
 * `allow_private_network_food_providers` toggle. Same lazy lookup as
 * `resolveAiNetworkPolicy` — only queried when the sync derive would deny.
 */
export async function resolveFoodProviderNetworkPolicy(
  isAdmin: boolean
): Promise<AiNetworkPolicy> {
  const policy = deriveFoodProviderNetworkPolicy(isAdmin);
  if (policy.allowPrivateNetwork) {
    return policy;
  }
  return deriveFoodProviderNetworkPolicy(
    isAdmin,
    await isPrivateNetworkFoodProvidersAllowed()
  );
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function parseIp(hostname: string): ipaddr.IPv4 | ipaddr.IPv6 | null {
  try {
    return ipaddr.parse(stripIpv6Brackets(hostname));
  } catch {
    return null;
  }
}

function publicAddressError(address: string): OutboundUrlBlockedError {
  return new OutboundUrlBlockedError(
    `AI service URL resolves to a private or internal address (${address}).`
  );
}

export function isPublicIpAddress(address: string): boolean {
  let parsed = parseIp(address);
  if (!parsed) return false;

  if (
    parsed.kind() === 'ipv6' &&
    'isIPv4MappedAddress' in parsed &&
    parsed.isIPv4MappedAddress()
  ) {
    parsed = parsed.toIPv4Address();
  }

  return parsed.range() === 'unicast';
}

export function parseOutboundHttpUrl(urlString: unknown): URL {
  if (typeof urlString !== 'string' || !urlString.trim()) {
    throw new OutboundUrlShapeError('AI service URL is required.');
  }

  let url: URL;
  try {
    url = new URL(urlString.trim());
  } catch {
    throw new OutboundUrlShapeError('AI service URL is malformed.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OutboundUrlShapeError('AI service URL must use http or https.');
  }

  if (url.username || url.password) {
    throw new OutboundUrlShapeError(
      'AI service URL must not include embedded credentials.'
    );
  }

  if (url.hash || (typeof urlString === 'string' && urlString.includes('#'))) {
    throw new OutboundUrlShapeError(
      'Outbound URL must not include a URL fragment.'
    );
  }

  return url;
}

async function defaultLookup(hostname: string): Promise<LookupAddress[]> {
  return dns.lookup(hostname, { all: true, verbatim: false });
}

export async function resolveHostnameForOutboundConnection(
  hostname: string,
  policy: AiNetworkPolicy,
  lookup: (hostname: string) => Promise<LookupAddress[]> = defaultLookup
): Promise<string> {
  const normalizedHostname = stripIpv6Brackets(hostname.toLowerCase());

  if (policy.allowPrivateNetwork) {
    return normalizedHostname;
  }

  const literalIp = parseIp(normalizedHostname);
  if (literalIp) {
    if (!isPublicIpAddress(normalizedHostname)) {
      throw publicAddressError(normalizedHostname);
    }
    return normalizedHostname;
  }

  const addresses = await lookup(normalizedHostname);
  if (!addresses.length) {
    throw new OutboundUrlBlockedError(
      'AI service URL hostname did not resolve.'
    );
  }

  for (const { address } of addresses) {
    if (!isPublicIpAddress(address)) {
      throw publicAddressError(address);
    }
  }

  return addresses[0].address;
}

export function assertOutboundUrlShapeAndLiteralAllowed(
  urlString: unknown,
  policy: AiNetworkPolicy
): URL {
  const url = parseOutboundHttpUrl(urlString);
  assertLiteralHostnameAllowed(url.hostname, policy);
  return url;
}

function assertLiteralHostnameAllowed(
  hostname: string,
  policy: AiNetworkPolicy
): void {
  if (policy.allowPrivateNetwork) return;
  hostname = stripIpv6Brackets(hostname.toLowerCase());
  if (hostname === 'localhost' || hostname === 'localhost.') {
    throw publicAddressError(hostname);
  }
  const literalIp = parseIp(hostname);
  if (literalIp && !isPublicIpAddress(hostname)) {
    throw publicAddressError(hostname);
  }
}

export function createGuardedLookup(
  policy: AiNetworkPolicy
): net.LookupFunction {
  return (hostname, options, callback) => {
    resolveHostnameForOutboundConnection(hostname, policy)
      .then((address) => {
        const family = net.isIP(address);
        if (options.all) {
          callback(null, [{ address, family }]);
          return;
        }
        callback(null, address, family);
      })
      .catch((error) => {
        callback(
          error instanceof Error
            ? error
            : new OutboundUrlBlockedError(String(error)),
          '',
          0
        );
      });
  };
}

export function createGuardedDispatcher(
  policy: AiNetworkPolicy,
  agentOptions: Record<string, unknown> = {}
) {
  const requestedConnectTimeout = agentOptions.connectTimeout;
  const connectTimeout =
    typeof requestedConnectTimeout === 'number' &&
    Number.isFinite(requestedConnectTimeout) &&
    requestedConnectTimeout > 0
      ? requestedConnectTimeout
      : DEFAULT_CONNECT_TIMEOUT_MS;
  const standardConnector = buildConnector({
    timeout: connectTimeout,
    ...(policy.allowPrivateNetwork
      ? {}
      : { lookup: createGuardedLookup(policy) }),
  });

  return new Agent({
    ...agentOptions,
    connect(options, callback): void {
      try {
        // net/tls bypass their lookup hook for literal IPs, so enforce the same
        // literal-address rule before delegating to Undici's connector.
        assertLiteralHostnameAllowed(options.hostname, policy);
        standardConnector(options, callback);
      } catch (error) {
        callback(
          error instanceof Error
            ? error
            : new OutboundUrlBlockedError(String(error)),
          null
        );
      }
    },
  });
}

// Dispatcher behavior depends only on `allowPrivateNetwork` (the lookup guard
// and the literal check read nothing else from the policy), so two
// process-lifetime agents cover every policy. Sharing them restores connection
// reuse instead of paying a fresh Agent and socket pool per AI request.
const sharedGuardedDispatchers = new Map<
  boolean,
  ReturnType<typeof createGuardedDispatcher>
>();

function sharedGuardedDispatcher(policy: AiNetworkPolicy) {
  let dispatcher = sharedGuardedDispatchers.get(policy.allowPrivateNetwork);
  if (!dispatcher) {
    dispatcher = createGuardedDispatcher(policy);
    sharedGuardedDispatchers.set(policy.allowPrivateNetwork, dispatcher);
  }
  return dispatcher;
}

// Node's built-in fetch runs on the undici copy bundled with Node, not on the
// `undici` package, and the two can speak different dispatcher handler APIs
// (Node 24 bundles undici 7, the package is undici 8). Passed as `dispatcher`
// directly, a package Agent then fails every request with "invalid
// onRequestStart method". Dispatcher1Wrapper is the bridge undici's own
// setGlobalDispatcher installs for Node's fetch; it passes handlers that
// already use the current API through unchanged.
export function forNativeFetch(dispatcher: Dispatcher): Dispatcher {
  return new Dispatcher1Wrapper(dispatcher);
}

function guardedFetchOver(
  policy: AiNetworkPolicy,
  dispatcher: Dispatcher
): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.toString()
          : String(input);

    assertOutboundUrlShapeAndLiteralAllowed(url, policy);

    return fetch(input, {
      ...init,
      redirect: 'manual',
      // Undici-specific option supported by Node's fetch implementation.
      dispatcher,
    } as RequestInit & { dispatcher: unknown });
  }) as typeof fetch;
}

export function createGuardedFetch(policy: AiNetworkPolicy): typeof fetch {
  return guardedFetchOver(
    policy,
    forNativeFetch(sharedGuardedDispatcher(policy))
  );
}

/**
 * A guarded fetch whose response-header and body waits last `waitMs` instead
 * of undici's 300 s default, for a request a person allowed more time. It
 * needs its own dispatcher, so connections are not reused across requests;
 * call `close` when the request is done.
 */
export function createGuardedFetchWithWait(
  policy: AiNetworkPolicy,
  waitMs: number
): { fetch: typeof fetch; close: () => void } {
  const agent = createGuardedDispatcher(policy, {
    headersTimeout: waitMs,
    bodyTimeout: waitMs,
  });
  return {
    fetch: guardedFetchOver(policy, forNativeFetch(agent)),
    close: () => {
      void agent.destroy();
    },
  };
}

export function isOutboundUrlBlockedError(error: unknown): boolean {
  return getOutboundUrlBlockedError(error) !== null;
}

export function getOutboundUrlBlockedError(
  error: unknown
): OutboundUrlBlockedError | null {
  const seen = new Set<unknown>();
  let current = error;

  while (typeof current === 'object' && current !== null) {
    if (current instanceof OutboundUrlBlockedError) return current;
    if (seen.has(current)) return null;
    seen.add(current);

    if (!('cause' in current)) return null;
    current = (current as { cause?: unknown }).cause;
  }

  return null;
}
