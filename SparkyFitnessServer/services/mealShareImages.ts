import { constants, promises as fsp } from 'node:fs';
import path from 'node:path';
import { isSafePathSegment, UPLOADS_BASE_DIR } from '../utils/uploadsPath.js';
import { toImageArray } from '../utils/imageLocalizer.js';
import { log } from '../config/logging.js';

/** Same cap the meal image upload uses. */
const MAX_SHARED_IMAGES = 10;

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

/** The meal id of an own-upload path, or null for any other value. */
function uploadMealIdOf(image: string): string | null {
  const parts = image.split('/');
  return parts.length === 5 && parts[1] === 'uploads' && parts[2] === 'meals'
    ? (parts[3] ?? null)
    : null;
}

/**
 * Whether a value from a snapshot is a photo in a meal's own upload folder.
 * Remote URLs never pass: the person opening a link must not fetch a host the
 * sender chose.
 */
export function isSharedMealUpload(image: unknown): image is string {
  if (typeof image !== 'string') return false;
  const mealId = uploadMealIdOf(image);
  return mealId !== null && ownUploadFile(image, mealId) !== null;
}

/**
 * The photos a share link hands over for one meal: only the ones uploaded to
 * the meal's own folder on this server. Remote URLs, another row's folder and
 * bare names are left out.
 */
export function shareableMealImages(images: unknown, mealId: string): string[] {
  return toImageArray(images)
    .filter((image) => ownUploadFile(image, mealId) !== null)
    .slice(0, MAX_SHARED_IMAGES);
}

/**
 * Gives a copied meal its own photos: each upload is copied into the new
 * meal's folder (the sender may delete theirs later). Anything that is not an
 * upload of this server is skipped, as is a file that can no longer be read.
 * Never throws: the copy already exists without photos.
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
    if (!isSharedMealUpload(image)) continue;
    const sourceId = uploadMealIdOf(image)!;
    const file = ownUploadFile(image, sourceId)!;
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
  return result;
}

/** The local path of a meal upload, or null for any other value. */
function uploadFilePath(image: string): string | null {
  if (!isSharedMealUpload(image)) return null;
  const mealId = uploadMealIdOf(image)!;
  return path.join(
    UPLOADS_BASE_DIR,
    'meals',
    mealId,
    ownUploadFile(image, mealId)!
  );
}

/**
 * The first photo in the list that is a meal upload whose file is still on
 * disk and readable, for a preview: a photo the sender has since removed is skipped.
 */
export async function firstReadableSharedUpload(
  images: readonly string[]
): Promise<string | null> {
  for (const image of images) {
    const file = uploadFilePath(image);
    if (!file) continue;
    try {
      await fsp.access(file, constants.R_OK);
      return image;
    } catch {
      // Removed since the link was made: try the next one.
    }
  }
  return null;
}

/**
 * Removes photo files a copy wrote but could not attach (the recipient had
 * already changed or removed the meal), so none stays served unreferenced.
 * Never throws.
 */
export async function removeCopiedMealImages(
  images: readonly string[]
): Promise<void> {
  for (const image of images) {
    const file = uploadFilePath(image);
    if (!file) continue;
    await fsp.rm(file, { force: true }).catch((error: unknown) => {
      log('warn', '[meal-share] Could not remove an unused photo copy', error);
    });
  }
}
