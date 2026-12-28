import fs from 'fs';
import { promises } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Readable } from 'node:stream';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { log } from '../config/logging.js';
import {
  createGuardedFetch,
  PUBLIC_ONLY_AI_NETWORK_POLICY,
} from './outboundUrlPolicy.js';
import { isSafePathSegment } from './uploadsPath.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fsp = { promises }.promises; // Import fs.promises as fsp
const baseUploadsDir = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY)
  : path.join(__dirname, '../uploads');

// Domains that may own a downloaded-image subdirectory under the uploads root.
// Kept as a closed union so a caller can never steer writes outside the base dir.
type ImageDomain =
  | 'exercises'
  | 'foods'
  | 'meals'
  | 'food_entries'
  | 'food_entry_meals'
  | 'gym_machines';

function domainUploadsDir(domain: ImageDomain): string {
  return path.join(baseUploadsDir, domain);
}

// Image URLs are externally sourced; download through the public-host guard and
// accept only raster image types/sizes before writing under the served uploads dir.
const guardedFetch = createGuardedFetch(PUBLIC_ONLY_AI_NETWORK_POLICY);
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_REDIRECTS = 5;
const DEFAULT_IMAGE_DOWNLOAD_DEADLINE_MS = 30_000;
export const IMAGE_CONTENT_TYPE_EXTENSIONS = new Map<string, readonly string[]>(
  [
    ['image/png', ['.png']],
    ['image/jpeg', ['.jpg', '.jpeg']],
    ['image/gif', ['.gif']],
    ['image/webp', ['.webp']],
  ]
);
export const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function fetchImageResponse(
  imageUrl: string,
  deadlineAt?: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  let currentUrl = imageUrl;

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    const timeoutSignal = AbortSignal.timeout(
      Math.max(
        0,
        (deadlineAt ?? Date.now() + DEFAULT_IMAGE_DOWNLOAD_DEADLINE_MS) -
          Date.now()
      )
    );
    const signal = externalSignal
      ? AbortSignal.any([timeoutSignal, externalSignal])
      : timeoutSignal;
    if (deadlineAt !== undefined && deadlineAt - Date.now() <= 0) {
      throw new Error('[imageDownloader] Image download deadline exceeded');
    }
    let response: Response;
    try {
      response = await guardedFetch(currentUrl, { signal });
    } catch (error) {
      if (externalSignal?.aborted) {
        throw new Error('[imageDownloader] Image download aborted', {
          cause: error,
        });
      }
      if (timeoutSignal.aborted) {
        throw new Error('[imageDownloader] Image download deadline exceeded', {
          cause: error,
        });
      }
      throw error;
    }
    if (!REDIRECT_STATUSES.has(response.status)) {
      return response;
    }

    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) {
      throw new Error(
        `[imageDownloader] Redirect response ${response.status} had no location`
      );
    }
    if (redirectCount === MAX_REDIRECTS) {
      throw new Error(
        `[imageDownloader] Image exceeded the ${MAX_REDIRECTS}-redirect limit`
      );
    }

    currentUrl = new URL(location, currentUrl).toString();
  }

  throw new Error('[imageDownloader] Image redirect resolution failed');
}

/** A public picture as bytes, through the same guard, type and size rules. */
export async function fetchImageBytes(
  imageUrl: string,
  deadlineAt: number
): Promise<Buffer> {
  const response = await fetchImageResponse(imageUrl, deadlineAt);
  const type = (response.headers.get('content-type') ?? '')
    .split(';')[0]!
    .trim()
    .toLowerCase();
  if (
    !response.ok ||
    !response.body ||
    !IMAGE_CONTENT_TYPE_EXTENSIONS.has(type) ||
    Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES
  ) {
    await response.body?.cancel().catch(() => {});
    throw new Error(
      `[imageDownloader] Refused image (status ${response.status}, type ${type || 'none'})`
    );
  }
  const chunks: Buffer[] = [];
  let size = 0;
  // Leaving the loop early cancels the download.
  for await (const chunk of Readable.fromWeb(
    response.body as unknown as NodeReadableStream,
    { signal: AbortSignal.timeout(Math.max(0, deadlineAt - Date.now())) }
  )) {
    const bytes = chunk as Buffer;
    size += bytes.length;
    if (size > MAX_IMAGE_BYTES) {
      throw new Error('[imageDownloader] Image exceeds maximum size');
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

const MAX_IMAGE_STEM_LENGTH = 100;

function resolveImageFileName(imageUrl: string, contentType: string): string {
  const allowedExtensions = IMAGE_CONTENT_TYPE_EXTENSIONS.get(contentType);
  if (!allowedExtensions) {
    throw new Error(
      `[imageDownloader] Rejected image with disallowed content-type: ${contentType || '(none)'}`
    );
  }

  const sourceName = path.basename(new URL(imageUrl).pathname);
  const sourceExtension = path.extname(sourceName).toLowerCase();
  // Two images on one entity can share a basename while coming from different
  // URLs (…/a/image.jpg and …/b/image.jpg). Without the URL-derived suffix they
  // land on the same path, so the concurrent downloads in localizeImages
  // overwrite each other and both array slots point at one file.
  const urlHash = crypto
    .createHash('md5')
    .update(imageUrl)
    .digest('hex')
    .slice(0, 8);
  // Capped so the saved name, with both hashes and the extension, stays well
  // under the 255-byte file name limit.
  const sourceStem =
    path
      .basename(sourceName, path.extname(sourceName))
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, MAX_IMAGE_STEM_LENGTH) || 'image';

  if (sourceName && allowedExtensions.includes(sourceExtension)) {
    return `${sourceStem}_${urlHash}${sourceExtension}`;
  }

  return `${sourceStem}_${urlHash}${allowedExtensions[0]}`;
}

/**
 * Ensures the upload directory exists.
 */
async function ensureUploadsDir(domain: ImageDomain) {
  try {
    await fsp.mkdir(domainUploadsDir(domain), { recursive: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `[imageDownloader] Error ensuring uploads directory exists: ${message}`
    );
    throw error;
  }
}

/**
 * Downloads an image from a URL and saves it locally.
 * @param imageUrl - The URL of the image to download.
 * @param entityId - The ID of the owning entity, used for creating a subdirectory.
 * @param domain - Which uploads subdirectory the image belongs to.
 * @returns The web-accessible path to the downloaded image.
 */
interface DownloadImageOptions {
  /**
   * Opens the response itself instead of fetching `imageUrl` through the
   * public-only guard, for a picture that needs the provider's own address
   * policy and credentials (a self-hosted recipe provider). The content-type,
   * size and write rules below still apply.
   */
  openResponse?: (
    signal: AbortSignal | undefined,
    deadlineAt: number
  ) => Promise<Response>;
  /**
   * Read once the response is open: the absolute URL that names the saved
   * file when `imageUrl` is not one.
   */
  nameUrl?: () => string;
  deadlineAt?: number;
  maxBytes?: number;
  onBytes?: (bytes: number) => void;
  signal?: AbortSignal;
}

async function downloadImage(
  imageUrl: string,
  entityId: string,
  domain: ImageDomain = 'exercises',
  options: DownloadImageOptions = {}
): Promise<string> {
  const deadlineAt =
    options.deadlineAt ?? Date.now() + DEFAULT_IMAGE_DOWNLOAD_DEADLINE_MS;
  if (Date.now() >= deadlineAt) {
    throw new Error('[imageDownloader] Image download deadline exceeded');
  }
  const maxBytes = Math.min(
    MAX_IMAGE_BYTES,
    options.maxBytes ?? MAX_IMAGE_BYTES
  );
  if (maxBytes <= 0) {
    throw new Error('[imageDownloader] Image download byte budget exhausted');
  }
  // The id becomes a folder name; refuse anything that could leave the domain.
  if (!isSafePathSegment(entityId)) {
    throw new Error('[imageDownloader] Invalid entity id for an image folder');
  }
  await ensureUploadsDir(domain);

  // Until the pipeline reads the body, a failed check must release it here;
  // otherwise the upstream connection stays open until the deadline.
  let response: Response | undefined;
  let bodyOwnedByPipeline = false;
  try {
    response = options.openResponse
      ? await options.openResponse(options.signal, deadlineAt)
      : await fetchImageResponse(imageUrl, deadlineAt, options.signal);
    if (!response.ok) {
      throw new Error(
        `[imageDownloader] Upstream returned status ${response.status}`
      );
    }

    const contentType = (response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const imageFileName = resolveImageFileName(
      options.nameUrl?.() ?? imageUrl,
      contentType
    );
    const entityUploadDir = path.join(domainUploadsDir(domain), entityId);

    await fsp.mkdir(entityUploadDir, { recursive: true });

    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error(
        `[imageDownloader] Image exceeds maximum size of ${maxBytes} bytes`
      );
    }

    if (!response.body) {
      throw new Error('[imageDownloader] Response had no body');
    }

    let downloaded = 0;
    const contentHash = crypto.createHash('sha256');
    bodyOwnedByPipeline = true;
    const source = Readable.fromWeb(
      response.body as unknown as NodeReadableStream
    );

    async function* enforceSizeLimit(chunks: AsyncIterable<Buffer>) {
      for await (const chunk of chunks) {
        options.onBytes?.(chunk.length);
        if (options.signal?.aborted) {
          throw new Error('[imageDownloader] Image download aborted');
        }
        if (Date.now() >= deadlineAt) {
          throw new Error('[imageDownloader] Image download deadline exceeded');
        }
        downloaded += chunk.length;
        if (downloaded > maxBytes) {
          throw new Error(
            `[imageDownloader] Image exceeds maximum size of ${maxBytes} bytes`
          );
        }
        contentHash.update(chunk);
        yield chunk;
      }
    }

    const remainingMs = Math.max(0, deadlineAt - Date.now());
    const pipelineTimeoutSignal = AbortSignal.timeout(remainingMs);
    const pipelineSignal = options.signal
      ? AbortSignal.any([pipelineTimeoutSignal, options.signal])
      : pipelineTimeoutSignal;
    // Written to a file of its own and moved into place only once complete,
    // so a failed download never deletes a file another one finished. The
    // name is short and independent of the picture's (a long source name
    // plus a suffix could pass the file name limit), and starts with a dot,
    // so the public uploads mount never serves a half-written picture.
    const partialPath = path.join(
      entityUploadDir,
      `.${crypto.randomUUID()}.part`
    );
    let savedFileName = imageFileName;
    try {
      await pipeline(
        source,
        enforceSizeLimit,
        fs.createWriteStream(partialPath),
        { signal: pipelineSignal }
      );
      if (options.signal?.aborted) {
        throw new Error('[imageDownloader] Image download aborted');
      }
      if (Date.now() >= deadlineAt) {
        throw new Error('[imageDownloader] Image download deadline exceeded');
      }
      // The saved name also carries a hash of the bytes, so a file a diary
      // entry already points at never changes: the same picture saved again
      // lands on the same name with the same bytes, and a picture changed at
      // the source under the same address gets a file of its own.
      const extension = path.extname(imageFileName);
      savedFileName = `${path.basename(imageFileName, extension)}_${contentHash
        .digest('hex')
        .slice(0, 12)}${extension}`;
      const savedPath = path.join(entityUploadDir, savedFileName);
      try {
        await fsp.rename(partialPath, savedPath);
      } catch (renameError) {
        // Another download of the same bytes got there first (a platform that
        // will not replace a file in use): keep the copy already saved.
        const alreadySaved = await fsp
          .access(savedPath)
          .then(() => true)
          .catch(() => false);
        if (!alreadySaved) throw renameError;
        await fsp.unlink(partialPath).catch(() => {});
      }
    } catch (streamError) {
      await fsp.unlink(partialPath).catch(() => {});
      if (options.signal?.aborted) {
        throw new Error('[imageDownloader] Image download aborted', {
          cause: streamError,
        });
      }
      if (
        pipelineTimeoutSignal.aborted ||
        (streamError instanceof Error &&
          (streamError.name === 'AbortError' || Date.now() >= deadlineAt))
      ) {
        throw new Error('[imageDownloader] Image download deadline exceeded', {
          cause: streamError,
        });
      }
      throw streamError;
    }

    return `/uploads/${domain}/${entityId}/${savedFileName}`; // Return web-accessible path
  } catch (error) {
    if (response?.body && !bodyOwnedByPipeline) {
      await response.body.cancel().catch(() => {});
    }
    const message = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `[imageDownloader] Error downloading image ${imageUrl}: ${message}`
    );
    throw error;
  }
}
export { downloadImage };
export type { ImageDomain };
export default {
  downloadImage,
};
