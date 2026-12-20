import { promises as fsp } from 'node:fs';
import { parseFoodProviderImagePath } from '@workspace/shared';
import { log } from '../config/logging.js';
import {
  downloadImage,
  MAX_IMAGE_BYTES,
  type ImageDomain,
} from './imageDownloader.js';
import { resolveUploadPathWithinRoot } from './uploadsPath.js';

/**
 * Normalizes a raw images value (jsonb column, request body, provider payload)
 * into a string array, dropping anything that isn't a usable path/URL.
 */
function toImageArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (entry): entry is string => typeof entry === 'string' && entry.length > 0
  );
}

function isRemoteImage(image: string): boolean {
  return /^https?:\/\//i.test(image);
}

/**
 * A picture the localizer downloads: a remote URL, or a picture of a
 * self-hosted recipe provider served through `/api/v2/food-provider-images`
 * (#4031). The import limits count both.
 */
function isDownloadableImage(image: string): boolean {
  return isRemoteImage(image) || parseFoodProviderImagePath(image) !== null;
}

/**
 * Resolves the images to persist for a food/meal payload.
 *
 * Provider adapters surface a single `image_url`, while the stored column is an
 * array. An explicit `images` array always wins.
 *
 * Some providers serve more than one size of the same photo. Those set
 * `image_url` to the small variant used for search-result thumbnails, and
 * `image_source_url` to the full-size original. We archive the original, so
 * `image_source_url` is preferred here even though the UI hotlinks the smaller
 * one before import.
 */
function resolveImageInput(payload: {
  images?: unknown;
  image_url?: unknown;
  image_source_url?: unknown;
}): string[] {
  const images = toImageArray(payload?.images);
  if (images.length > 0) {
    return images;
  }
  const single = payload?.image_source_url ?? payload?.image_url;
  return typeof single === 'string' && single.length > 0 ? [single] : [];
}

/**
 * How many remote images a single entity may pull down, and how many of those
 * downloads may be in flight at once.
 *
 * Uploads are already capped by multer, but a JSON payload can carry an
 * arbitrary number of remote URLs, so the download path needs its own bound:
 * without it one import could open hundreds of simultaneous connections.
 */
const MAX_REMOTE_DOWNLOADS = 10;
const DOWNLOAD_CONCURRENCY = 4;
const DEFAULT_LOCALIZE_DEADLINE_MS = 30_000;
const DEFAULT_LOCALIZE_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Replaces externally-hosted image URLs with locally downloaded copies so the
 * image survives the provider rotating or expiring its CDN link.
 *
 * Failures are non-fatal: a rejected download (SSRF guard, disallowed
 * content-type, size cap) leaves the original remote URL in place rather than
 * failing the surrounding create/update. Remote URLs beyond the download cap
 * are likewise left as-is rather than dropped.
 *
 * @returns the localized array, or null when nothing needed changing.
 */
interface LocalizeImagesBudget {
  remainingBytes: number;
  /** Settles when the download holding a reservation has refunded it. */
  inFlight?: Set<Promise<void>>;
}

interface LocalizeImagesOptions {
  /**
   * The person the entity belongs to. Provider pictures are fetched with the
   * signed-in person's own provider access (`signedInUserIdOr`), falling back
   * to this id outside a request. Without it, provider pictures are left as
   * they are.
   */
  userId?: string;
  deadlineAt?: number;
  budget?: LocalizeImagesBudget;
}

/**
 * For a picture served through the provider image route, the downloader
 * options that open it through the provider's own fetch path (its base URL,
 * credentials and network policy) instead of the public-only guard. Empty for
 * an ordinary remote URL.
 */
async function providerImageOptions(
  image: string,
  userId: string | undefined
): Promise<{
  openResponse?: (
    signal: AbortSignal | undefined,
    deadlineAt: number
  ) => Promise<Response>;
  nameUrl?: () => string;
}> {
  const ref = parseFoodProviderImagePath(image);
  if (!ref || userId === undefined) return {};
  // Loaded on demand: the provider service reaches back into the models that
  // call this localizer, so a top-level import would be a cycle.
  const [{ openProviderImage }, { signedInUserIdOr }] = await Promise.all([
    import('../services/foodProviderImageService.js'),
    import('../db/poolManager.js'),
  ]);
  const actorUserId = signedInUserIdOr(userId);
  let sourceUrl: string | undefined;
  return {
    openResponse: async (signal, deadlineAt) => {
      const opened = await openProviderImage(
        actorUserId,
        ref.providerId,
        ref.src,
        ref.sig,
        {
          signal,
          deadlineAt,
        }
      );
      sourceUrl = opened.sourceUrl;
      return opened.response;
    },
    nameUrl: () => sourceUrl ?? image,
  };
}

async function localizeImages(
  images: unknown,
  entityId: string,
  domain: ImageDomain,
  options: LocalizeImagesOptions = {}
): Promise<string[] | null> {
  const source = toImageArray(images);
  // A provider picture needs someone whose provider access fetches it.
  const canFetch = (image: string) =>
    isRemoteImage(image) ||
    (options.userId !== undefined &&
      parseFoodProviderImagePath(image) !== null);
  if (source.length === 0 || !source.some(canFetch)) {
    return null;
  }

  let changed = false;
  const localized = [...source];

  // Indexes needing a download, capped so one payload can't fan out forever.
  const targets = source
    .map((image, index) => ({ image, index }))
    .filter(({ image }) => canFetch(image))
    .slice(0, MAX_REMOTE_DOWNLOADS);

  if (targets.length < source.filter(canFetch).length) {
    log(
      'warn',
      `[imageLocalizer] ${domain}/${entityId} exceeded ${MAX_REMOTE_DOWNLOADS} remote images; the rest keep their original URLs`
    );
  }

  const deadlineAt =
    options.deadlineAt ?? Date.now() + DEFAULT_LOCALIZE_DEADLINE_MS;
  const budget = options.budget ?? {
    remainingBytes: DEFAULT_LOCALIZE_MAX_BYTES,
  };
  if (!budget.inFlight) budget.inFlight = new Set();
  const inFlight = budget.inFlight;

  for (let i = 0; i < targets.length; i += DOWNLOAD_CONCURRENCY) {
    if (Date.now() >= deadlineAt) {
      log(
        'warn',
        `[imageLocalizer] ${domain}/${entityId} image deadline reached; remaining URLs kept as-is`
      );
      break;
    }
    // Another concurrent localizeImages call may be holding the remaining
    // budget. Wait for its failed/partial download to refund before deciding
    // the pool is exhausted.
    while (budget.remainingBytes <= 0) {
      if (Date.now() >= deadlineAt || inFlight.size === 0) {
        break;
      }
      await Promise.race(Array.from(inFlight));
    }
    if (Date.now() >= deadlineAt) {
      log(
        'warn',
        `[imageLocalizer] ${domain}/${entityId} image deadline reached; remaining URLs kept as-is`
      );
      break;
    }
    if (budget.remainingBytes <= 0) {
      log(
        'warn',
        `[imageLocalizer] ${domain}/${entityId} image byte budget exhausted; remaining URLs kept as-is`
      );
      break;
    }
    const batch = targets.slice(i, i + DOWNLOAD_CONCURRENCY);
    await Promise.all(
      batch.map(async ({ image, index }) => {
        for (;;) {
          if (Date.now() >= deadlineAt) {
            return;
          }
          if (budget.remainingBytes <= 0) {
            if (inFlight.size === 0) return;
            await Promise.race(Array.from(inFlight));
            continue;
          }
          const reservation = Math.min(budget.remainingBytes, MAX_IMAGE_BYTES);
          budget.remainingBytes -= reservation;
          let settle: (() => void) | undefined;
          const slot = new Promise<void>((resolve) => {
            settle = resolve;
          });
          inFlight.add(slot);
          let consumed = 0;
          try {
            localized[index] = await downloadImage(image, entityId, domain, {
              deadlineAt,
              maxBytes: reservation,
              onBytes: (bytes) => {
                consumed += bytes;
              },
              ...(await providerImageOptions(image, options.userId)),
            });
            changed = true;
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            log(
              'warn',
              `[imageLocalizer] Keeping remote URL for ${domain}/${entityId}; download failed: ${message}`
            );
          } finally {
            budget.remainingBytes += reservation - consumed;
            inFlight.delete(slot);
            settle?.();
          }
          return;
        }
      })
    );
  }
  return changed ? localized : null;
}

/**
 * True when every picture `localizeImages` saved for this write-back (an
 * `/uploads/` path the original value did not hold) is still on disk. Checked
 * by the write-back under the food's or meal's exclusive picture lock: removing
 * a dropped picture takes the same lock, and a save of the same bytes lands on
 * the same file name, so a file that cleanup removed in between must not be
 * handed to the food or its diary rows.
 */
async function savedCopiesPresent(
  originalImages: unknown,
  localizedImages: string[]
): Promise<boolean> {
  const original = new Set(toImageArray(originalImages));
  for (const image of localizedImages) {
    if (original.has(image) || !image.startsWith('/uploads/')) continue;
    const absolute = resolveUploadPathWithinRoot(image);
    if (!absolute) return false;
    const present = await fsp
      .access(absolute)
      .then(() => true)
      .catch(() => false);
    if (!present) return false;
  }
  return true;
}

export {
  savedCopiesPresent,
  localizeImages,
  toImageArray,
  isRemoteImage,
  isDownloadableImage,
  resolveImageInput,
};
