import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { isSafePathSegment, UPLOADS_BASE_DIR } from '../utils/uploadsPath.js';
import { localizeImages, toImageArray } from '../utils/imageLocalizer.js';
import { log } from '../config/logging.js';

/** Same cap the meal image upload uses. */
const MAX_SHARED_IMAGES = 10;

function isRemoteImage(image: string): boolean {
  return /^https?:\/\//i.test(image);
}

/**
 * The file name of a photo uploaded to this meal's own folder
 * (`/uploads/meals/<mealId>/<file>`), or null for anything else.
 */
function ownUploadFile(image: string, mealId: string): string | null {
  const parts = image.split('/');
  // ['', 'uploads', 'meals', mealId, file]
  if (
    parts.length !== 5 ||
    parts[0] !== '' ||
    parts[1] !== 'uploads' ||
    parts[2] !== 'meals' ||
    parts[3] !== mealId
  ) {
    return null;
  }
  const file = parts[4]!;
  return isSafePathSegment(mealId) && isSafePathSegment(file) ? file : null;
}

/**
 * The photos a share link hands over for one meal: the meal's own uploads and
 * remote URLs. Anything else in the list (another row's folder, a bare name)
 * is left out, since the copy could not keep it once its owner removes it.
 */
export function shareableMealImages(images: unknown, mealId: string): string[] {
  return toImageArray(images)
    .filter(
      (image) => isRemoteImage(image) || ownUploadFile(image, mealId) !== null
    )
    .slice(0, MAX_SHARED_IMAGES);
}

/** The meal id in an own-upload path from a snapshot, or null. */
function sourceMealIdOf(image: string): string | null {
  const parts = image.split('/');
  return parts.length === 5 && parts[1] === 'uploads' && parts[2] === 'meals'
    ? parts[3]!
    : null;
}

/**
 * Gives a copied meal its own photos: uploads are copied into the new meal's
 * folder (the sender may delete theirs later) and remote URLs are downloaded
 * the same way a new meal's are. A photo that can no longer be read is
 * skipped. Never throws: the copy already exists without photos.
 *
 * @returns the new meal's image list (possibly empty).
 */
export async function copySharedMealImages(
  images: readonly string[],
  newMealId: string
): Promise<string[]> {
  if (images.length === 0 || !isSafePathSegment(newMealId)) return [];
  const result: string[] = [];
  const targetDir = path.join(UPLOADS_BASE_DIR, 'meals', newMealId);
  for (const image of images.slice(0, MAX_SHARED_IMAGES)) {
    if (isRemoteImage(image)) {
      result.push(image);
      continue;
    }
    const sourceId = sourceMealIdOf(image);
    const file = sourceId ? ownUploadFile(image, sourceId) : null;
    if (!sourceId || !file) continue;
    try {
      await fsp.mkdir(targetDir, { recursive: true });
      await fsp.copyFile(
        path.join(UPLOADS_BASE_DIR, 'meals', sourceId, file),
        path.join(targetDir, file)
      );
      result.push(`/uploads/meals/${newMealId}/${file}`);
    } catch (error) {
      log(
        'warn',
        `[meal-share] Could not copy a photo into meal ${newMealId}; skipping it`,
        error
      );
    }
  }
  try {
    return (await localizeImages(result, newMealId, 'meals')) ?? result;
  } catch (error) {
    log('warn', '[meal-share] Could not download a shared photo', error);
    return result;
  }
}
