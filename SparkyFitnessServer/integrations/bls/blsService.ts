import fs from 'node:fs';
import { finished } from 'node:stream/promises';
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
 * Downloads a BLS release archive (ZIP) straight to a file on disk, following
 * redirects and refusing responses larger than MAX_ARCHIVE_BYTES. The response
 * body is written incrementally with backpressure, so a fast download cannot
 * pile up in memory. Throws on HTTP errors, policy-blocked URLs, timeouts and
 * oversized responses; a partial file may remain at destinationPath on
 * failure (the caller removes its temporary directory).
 */
export async function downloadBlsArchiveToFile(
  url: string,
  destinationPath: string,
  signal?: AbortSignal
): Promise<void> {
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
  if (!response.body) {
    throw new Error('Downloaded BLS archive is empty');
  }
  const reader = response.body.getReader();
  const output = fs.createWriteStream(destinationPath);
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ARCHIVE_BYTES) {
        throw new Error(
          `BLS archive exceeds the ${MAX_ARCHIVE_BYTES} byte download limit`
        );
      }
      // The write callback fires once the chunk is flushed, which applies
      // backpressure so at most one chunk waits in memory.
      await new Promise<void>((resolve, reject) => {
        output.write(Buffer.from(value), (error) =>
          error ? reject(error) : resolve()
        );
      });
    }
    output.end();
    await finished(output);
  } catch (error) {
    await reader.cancel().catch(() => {});
    output.destroy();
    throw error;
  }
  if (total === 0) {
    throw new Error('Downloaded BLS archive is empty');
  }
}
