import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { log } from '../../config/logging.js';
import {
  createGuardedFetch,
  PUBLIC_ONLY_AI_NETWORK_POLICY,
} from '../../utils/outboundUrlPolicy.js';

/**
 * Download of the official Bundeslebensmittelschlüssel (BLS) release archive
 * (https://blsdb.de, Max Rubner-Institut). The archive is a ZIP of XLSX
 * files; the bulk import streams it to a temporary file on disk and parses
 * it from there with bounded-memory readers, so the archive is never held
 * in memory whole.
 *
 * The fetch mirrors integrations/cnf/cnfService.ts#cnfFetch — the closer of
 * the two guarded-download patterns in this codebase (the other is
 * services/openNutritionBulkImportService.ts): a module-level guarded fetch
 * under the public-only network policy, a manual redirect loop in which
 * every redirect target is re-validated by the guarded fetch itself, plus a
 * response-size cap and a timeout appropriate for a ~15 MB archive.
 */

export const OFFICIAL_BLS_ARCHIVE_URL =
  'https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip';

const guardedFetch = createGuardedFetch(PUBLIC_ONLY_AI_NETWORK_POLICY);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
/** The official 4.0 (2025) archive is ~14 MB; cap downloads with headroom. */
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * Archives are only downloaded over https, on every hop. The public-only
 * network policy accepts http as well, but a custom link can carry a token in
 * its path or query, which plain http would expose to anyone on the path, and
 * the archive itself could be altered in transit.
 */
function assertHttps(url: string): void {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    // Not the original error: a URL parse error carries the input (and, for a
    // redirect, the base), which is the signed download link.
    throw new Error('The BLS download URL is not a valid URL.');
  }
  if (protocol !== 'https:') {
    throw new Error('BLS archives can only be downloaded over https.');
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
function resolveRedirect(location: string, base: string): string {
  try {
    return new URL(location, base).toString();
  } catch {
    throw new Error('The BLS download redirected to an invalid URL.');
  }
}

async function blsFetch(url: string, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let currentUrl = url;
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    // The guarded fetch re-validates every URL it is given, so each redirect
    // target is checked against the public-only policy before it is requested.
    assertHttps(currentUrl);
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
    currentUrl = resolveRedirect(location, currentUrl);
  }
  throw new Error(`BLS fetch exceeded ${MAX_REDIRECTS} redirects`);
}

/**
 * The URL as it may appear in logs and stored release metadata. The official
 * download URL is public and shown whole. A custom one is reduced to its
 * host: an administrator can supply a signed link whose secret travels in the
 * query string or, as some services do, in the path, and a path cannot be told
 * from a secret. Nothing that reads the log or the catalog needs more than the
 * host to see where a release came from. An unparseable value is replaced
 * rather than echoed.
 */
export function redactUrlForDisplay(url: string): string {
  try {
    const parsed = new URL(url);
    const official = new URL(OFFICIAL_BLS_ARCHIVE_URL);
    if (
      parsed.origin === official.origin &&
      parsed.pathname === official.pathname
    ) {
      return OFFICIAL_BLS_ARCHIVE_URL;
    }
    return `${parsed.protocol}//${parsed.host}/…`;
  } catch {
    return '[invalid URL]';
  }
}

/**
 * Downloads a BLS release archive (ZIP) straight to a file on disk, following
 * redirects and refusing responses larger than MAX_ARCHIVE_BYTES. The body is
 * piped through a byte-counting transform into the file, so backpressure keeps
 * at most a chunk in memory and every stream error (disk full, aborted
 * download, size limit) rejects the returned promise instead of surfacing as
 * an unhandled stream event. Throws on HTTP errors, policy-blocked URLs,
 * timeouts, an aborted `signal` (the server shutting down) and oversized
 * responses; a partial file may remain at destinationPath on failure (the
 * caller removes its temporary directory).
 */
export async function downloadBlsArchiveToFile(
  url: string,
  destinationPath: string,
  signal?: AbortSignal
): Promise<void> {
  log('info', `Downloading BLS archive from ${redactUrlForDisplay(url)}`);
  const response = await blsFetch(url, signal);
  // Both early rejections release the response body first, so the connection
  // is not held until the body is consumed or the timeout fires.
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Failed to download BLS archive: HTTP ${response.status}`);
  }
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_ARCHIVE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error(
      `BLS archive announces ${contentLength} bytes, over the ${MAX_ARCHIVE_BYTES} byte limit`
    );
  }
  if (!response.body) {
    throw new Error('Downloaded BLS archive is empty');
  }
  let total = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.byteLength;
      if (total > MAX_ARCHIVE_BYTES) {
        callback(
          new Error(
            `BLS archive exceeds the ${MAX_ARCHIVE_BYTES} byte download limit`
          )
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
    throw new Error('Downloaded BLS archive is empty');
  }
}
