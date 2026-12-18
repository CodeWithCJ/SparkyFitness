import { log } from '../../config/logging.js';
import {
  createGuardedFetch,
  PUBLIC_ONLY_AI_NETWORK_POLICY,
} from '../../utils/outboundUrlPolicy.js';

/**
 * Download of the official Bundeslebensmittelschlüssel (BLS) release archive
 * (https://blsdb.de, Max Rubner-Institut). The archive is a ZIP of XLSX
 * files; the bulk import parses it from memory.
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

async function blsFetch(url: string, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let currentUrl = url;
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    // The guarded fetch re-validates every URL it is given, so each redirect
    // target is checked against the public-only policy before it is requested.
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
    currentUrl = new URL(location, currentUrl).toString();
  }
  throw new Error(`BLS fetch exceeded ${MAX_REDIRECTS} redirects`);
}

/**
 * Downloads a BLS release archive (ZIP) into memory, following redirects and
 * refusing responses larger than MAX_ARCHIVE_BYTES. Throws on HTTP errors,
 * policy-blocked URLs, timeouts and oversized responses.
 */
export async function downloadBlsArchive(
  url: string,
  signal?: AbortSignal
): Promise<Buffer> {
  log('info', `Downloading BLS archive from ${url}`);
  const response = await blsFetch(url, signal);
  if (!response.ok) {
    throw new Error(`Failed to download BLS archive: HTTP ${response.status}`);
  }
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_ARCHIVE_BYTES) {
    throw new Error(
      `BLS archive announces ${contentLength} bytes, over the ${MAX_ARCHIVE_BYTES} byte limit`
    );
  }
  const chunks: Buffer[] = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ARCHIVE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error(
          `BLS archive exceeds the ${MAX_ARCHIVE_BYTES} byte download limit`
        );
      }
      chunks.push(Buffer.from(value));
    }
  }
  if (total === 0) {
    throw new Error('Downloaded BLS archive is empty');
  }
  return Buffer.concat(chunks, total);
}
