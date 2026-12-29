import { log } from '../../config/logging.js';
import { downloadCatalogFile } from '../foodProviders/catalogDownload.js';

/**
 * Download of the official Bundeslebensmittelschlüssel (BLS) release archive
 * (https://blsdb.de, Max Rubner-Institut). The archive is a ZIP of XLSX
 * files; the bulk import streams it to a temporary file on disk and parses
 * it from there with bounded-memory readers, so the archive is never held
 * in memory whole. The guarded download itself is shared by the catalogs:
 * integrations/foodProviders/catalogDownload.ts.
 */

export const OFFICIAL_BLS_ARCHIVE_URL =
  'https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip';

/** The official 4.0 (2025) archive is ~14 MB; cap downloads with headroom. */
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;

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

/** Downloads a BLS release archive (ZIP) straight to a file on disk. */
export async function downloadBlsArchiveToFile(
  url: string,
  destinationPath: string,
  signal?: AbortSignal
): Promise<void> {
  log('info', `Downloading BLS archive from ${redactUrlForDisplay(url)}`);
  await downloadCatalogFile(url, destinationPath, {
    label: 'BLS',
    fileLabel: 'BLS archive',
    maxBytes: MAX_ARCHIVE_BYTES,
    signal,
  });
}
