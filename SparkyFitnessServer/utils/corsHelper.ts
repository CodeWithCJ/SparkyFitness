import ipaddr from 'ipaddr.js';
import { log } from '../config/logging.js';
import { MOOD_MODEL_VERSION_HEADER } from '@workspace/shared';

/** Request headers a browser client may send cross-origin. */
export const CORS_ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'x-provider-id',
  'x-api-key',
  'x-client-id',
  'x-requested-with',
  // Opts a client into several mood check-ins per day.
  MOOD_MODEL_VERSION_HEADER.toLowerCase(),
  // MCP StreamableHTTP headers; browser clients fail CORS preflight without
  // them.
  'mcp-protocol-version',
  'mcp-session-id',
  'last-event-id',
  'x-on-behalf-of-user-id',
];
/**
 * Check if a host is a private network address
 * @param {string} hostname - The hostname to check (e.g., "192.168.1.100", "localhost", "10.0.0.5")
 * @returns {boolean} True if the host is a private network address
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isPrivateNetworkAddress(hostname: any) {
  if (!hostname) return false;
  let cleanHostname = hostname.toLowerCase();
  // Try to clean up port if present using URL parser
  // We prepend http:// to ensure it parses as a URL from a hostname string
  try {
    // Check if it already has a protocol, if not add one
    const urlStr = cleanHostname.match(/^[a-z]+:\/\//)
      ? cleanHostname
      : `http://${cleanHostname}`;
    const url = new URL(urlStr);
    cleanHostname = url.hostname;
    // Remove brackets for IPv6 [::1] -> ::1 as ipaddr.js expects raw address
    if (cleanHostname.startsWith('[') && cleanHostname.endsWith(']')) {
      cleanHostname = cleanHostname.slice(1, -1);
    }
  } catch {
    // If URL parsing fails, proceed with original string
  }
  // Check localhost explicitly as it's not an IP address
  if (cleanHostname === 'localhost') {
    return true;
  }
  try {
    // Parse the hostname as an IP address
    const addr = ipaddr.parse(cleanHostname);
    const range = addr.range();
    // Check for various private/local ranges
    const privateRanges = ['loopback', 'private', 'linkLocal', 'uniqueLocal'];
    if (privateRanges.includes(range)) {
      return true;
    }
    // Special handling for IPv4-mapped IPv6 addresses (e.g., ::ffff:192.168.1.1)
    // @ts-expect-error TS(2339): Property 'isIPv4MappedAddress' does not exist on t... Remove this comment to see the full error message
    if (addr.kind() === 'ipv6' && addr.isIPv4MappedAddress()) {
      // @ts-expect-error TS(2339): Property 'toIPv4Address' does not exist on type 'I... Remove this comment to see the full error message
      const ipv4Addr = addr.toIPv4Address();
      if (privateRanges.includes(ipv4Addr.range())) {
        return true;
      }
    }
  } catch {
    // If not a valid IP address, ipaddr.parse throws an error.
    // In this context, that means it's a non-IP hostname (like a public domain),
    // so we return false as it's not a private network address.
    return false;
  }
  return false;
}
/**
 * Create a CORS origin checker function that allows configured frontend URL and optionally private networks
 * @param {string} configuredFrontendUrl - The frontend URL from environment (e.g., "http://localhost:8080")
 * @param {boolean} allowPrivateNetworks - Whether to allow private network addresses (default: false for security)
 * @param {string} extraTrustedOrigins - Comma-separated list of extra trusted origins
 * @returns {Function} A function suitable for the `origin` option in cors middleware
 */
function createCorsOriginChecker(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  configuredFrontendUrl: any,
  allowPrivateNetworks = false,
  extraTrustedOrigins = ''
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allowedOrigins: any = [];
  // Add configured frontend URL with validation
  if (configuredFrontendUrl) {
    try {
      // Validate URL format
      const url = new URL(configuredFrontendUrl);
      allowedOrigins.push(url.origin);
    } catch {
      console.warn(`Invalid configured frontend URL: ${configuredFrontendUrl}`);
    }
  }
  // Add extra trusted origins
  if (extraTrustedOrigins) {
    extraTrustedOrigins.split(',').forEach((originStr) => {
      const origin = originStr.trim();
      if (!origin) return;
      try {
        const url = new URL(origin);
        allowedOrigins.push(url.origin);
      } catch {
        console.warn(`Invalid extra trusted origin: ${origin}`);
      }
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (origin: any, callback: any, req: any) => {
    // 1. Basic Check: Match the origin exactly against your list
    const effectiveOrigin = origin === 'null' ? undefined : origin;
    if (effectiveOrigin && allowedOrigins.includes(effectiveOrigin)) {
      return callback(null, true);
    }
    // 2. Private Network Check (Broad switch)
    try {
      if (effectiveOrigin) {
        const { hostname } = new URL(effectiveOrigin);
        if (allowPrivateNetworks && isPrivateNetworkAddress(hostname)) {
          return callback(null, true);
        }
      }
    } catch {
      /* ignore invalid origins */
    }
    // 3. Fallback: Check the Referer (Fixes HTTPS to HTTP IP failures)
    const referer = req?.headers?.referer;
    if (referer) {
      try {
        const refOrigin = new URL(referer).origin;
        if (allowedOrigins.includes(refOrigin)) {
          return callback(null, true);
        }
      } catch {
        /* ignore invalid referers */
      }
    }

    // 4. Default: Reject requests with no headers for maximum security
    if (!effectiveOrigin && !referer) {
      return callback(null, false);
    }
    // 5. Reject if no match found.
    // Only log when a real cross-origin request is declined. Requests with no
    // Origin header (e.g. the dev Vite proxy, which strips it) hit this path on
    // every reload but are same-origin and succeed regardless, so logging them
    // is just misleading noise.
    if (effectiveOrigin) {
      const rejectionReason = allowPrivateNetworks
        ? 'origin/referer not in allowlist and not a private network'
        : 'origin/referer not in allowlist (private networks disabled)';
      log('debug', `CORS: Rejected ${origin} - ${rejectionReason}`);
    }
    return callback(null, false);
  };
}
export { isPrivateNetworkAddress };
export { createCorsOriginChecker };
export default {
  isPrivateNetworkAddress,
  createCorsOriginChecker,
};
