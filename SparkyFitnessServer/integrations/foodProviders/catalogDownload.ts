import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  createGuardedFetch,
  PUBLIC_ONLY_AI_NETWORK_POLICY,
} from '../../utils/outboundUrlPolicy.js';

/**
 * The guarded download the mass-imported food catalogs share (#3478): https on
 * every hop, a response-size cap and a timeout, streamed straight to disk.
 *
 * It mirrors integrations/cnf/cnfService.ts#cnfFetch: a module-level guarded
 * fetch under the public-only network policy and a manual redirect loop in
 * which every redirect target is re-validated by the guarded fetch itself.
 */

const guardedFetch = createGuardedFetch(PUBLIC_ONLY_AI_NETWORK_POLICY);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const DOWNLOAD_TIMEOUT_MS = 120_000;

export interface CatalogDownloadOptions {
  /** Short source name used in messages, e.g. 'BLS'. */
  label: string;
  /** What is downloaded, used in messages, e.g. 'BLS archive'. */
  fileLabel: string;
  maxBytes: number;
  /** Aborted when the server shuts down. */
  signal?: AbortSignal;
}

/**
 * Files are only downloaded over https, on every hop. The public-only network
 * policy accepts http as well, but a link can carry a token in its path or
 * query, which plain http would expose to anyone on the path, and the file
 * itself could be altered in transit.
 */
function assertHttps(url: string, options: CatalogDownloadOptions): void {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    // Not the original error: a URL parse error carries the input (and, for a
    // redirect, the base), which is the signed download link.
    throw new Error(`The ${options.label} download URL is not a valid URL.`);
  }
  if (protocol !== 'https:') {
    throw new Error(`${options.fileLabel}s can only be downloaded over https.`);
  }
}

/**
 * Resolves a redirect target against the URL that issued it. A malformed
 * `Location` makes `new URL` throw an error whose `input` and `base`
 * properties hold the target and the full download URL, token included, and
 * that error ends up in the server log. A fixed-message error without a
 * `cause` is thrown instead, so the host-only logging guarantee holds on this
 * path too.
 */
function resolveRedirect(
  location: string,
  base: string,
  options: CatalogDownloadOptions
): string {
  try {
    return new URL(location, base).toString();
  } catch {
    throw new Error(
      `The ${options.label} download redirected to an invalid URL.`
    );
  }
}

async function fetchFollowingRedirects(
  url: string,
  options: CatalogDownloadOptions
): Promise<Response> {
  const { signal } = options;
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let currentUrl = url;
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    // The guarded fetch re-validates every URL it is given, so each redirect
    // target is checked against the public-only policy before it is requested.
    assertHttps(currentUrl, options);
    const response = await guardedFetch(currentUrl, {
      signal: combined,
      headers: { 'User-Agent': 'SparkyFitness/1.0' },
    });
    if (!REDIRECT_STATUSES.has(response.status)) {
      return response;
    }
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) {
      return response;
    }
    currentUrl = resolveRedirect(location, currentUrl, options);
  }
  throw new Error(`${options.label} fetch exceeded ${MAX_REDIRECTS} redirects`);
}

/**
 * Downloads a file straight to disk, following redirects and refusing
 * responses larger than `maxBytes`. The body is piped through a byte-counting
 * transform into the file, so backpressure keeps at most a chunk in memory and
 * every stream error (disk full, aborted download, size limit) rejects the
 * returned promise instead of surfacing as an unhandled stream event. Throws on
 * HTTP errors, policy-blocked URLs, timeouts, an aborted `signal` and oversized
 * responses; a partial file may remain at destinationPath on failure (the
 * caller removes its temporary directory).
 */
export async function downloadCatalogFile(
  url: string,
  destinationPath: string,
  options: CatalogDownloadOptions
): Promise<void> {
  const { fileLabel, maxBytes, signal } = options;
  const response = await fetchFollowingRedirects(url, options);
  // Both early rejections release the response body first, so the connection
  // is not held until the body is consumed or the timeout fires.
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Failed to download ${fileLabel}: HTTP ${response.status}`);
  }
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new Error(
      `${fileLabel} announces ${contentLength} bytes, over the ${maxBytes} byte limit`
    );
  }
  if (!response.body) {
    throw new Error(`Downloaded ${fileLabel} is empty`);
  }
  let total = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        callback(
          new Error(`${fileLabel} exceeds the ${maxBytes} byte download limit`)
        );
        return;
      }
      callback(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(response.body as unknown as NodeWebReadableStream),
    limit,
    fs.createWriteStream(destinationPath),
    signal ? { signal } : {}
  );
  if (total === 0) {
    throw new Error(`Downloaded ${fileLabel} is empty`);
  }
}
