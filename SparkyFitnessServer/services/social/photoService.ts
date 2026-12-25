/**
 * Post photos. Each upload is checked by its bytes and re-encoded, which drops
 * location and every other piece of metadata, and lands in
 * `<uploads>/social/<postId>/`. That folder is never served statically.
 */
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { getImageExtension } from '../../middleware/checkInPhotoUpload.js';
import { log } from '../../config/logging.js';
import * as socialRepository from '../../models/socialRepository.js';
import { restoreInProgress } from '../restoreLock.js';
import {
  isSafePathSegment,
  resolveUploadPath,
  resolveUploadPathWithinRoot,
} from '../../utils/uploadsPath.js';
import { SocialError } from './socialError.js';

const FULL_SIDE = 2048;
const THUMBNAIL_SIDE = 720;
const MAX_PIXELS = 50_000_000;
/** For both sizes of one picture together. */
const PROCESSING_SECONDS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StoredPhoto {
  fileName: string;
  thumbnailName: string;
  width: number;
  height: number;
}

function postDir(postId: string): string {
  const dir = isSafePathSegment(postId)
    ? resolveUploadPathWithinRoot(`uploads/social/${postId}`)
    : null;
  if (!dir) throw new SocialError(400, 'SOCIAL_INVALID_ID', 'Invalid post id');
  return dir;
}

export function photoPath(postId: string, fileName: string): string | null {
  if (!isSafePathSegment(fileName)) return null;
  return path.join(postDir(postId), fileName);
}

export async function storePhoto(
  postId: string,
  source: Buffer
): Promise<StoredPhoto> {
  const invalid = () =>
    new SocialError(
      400,
      'SOCIAL_INVALID_PHOTO',
      'That file is not a JPEG, PNG, GIF or WebP picture'
    );
  if (!getImageExtension(source.subarray(0, 16))) throw invalid();

  const dir = postDir(postId);
  await fsp.mkdir(dir, { recursive: true });
  const id = randomUUID();
  const fileName = `${id}.webp`;
  const thumbnailName = `${id}-small.webp`;
  const deadline = Date.now() + PROCESSING_SECONDS * 1000;
  // sharp takes whole seconds, and reads 0 as no limit at all.
  const secondsLeft = () =>
    Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
  const resize = (side: number) =>
    sharp(source, { limitInputPixels: MAX_PIXELS })
      // Applies the camera's orientation before the tag that says so is dropped.
      .rotate()
      .resize(side, side, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .timeout({ seconds: secondsLeft() });
  try {
    const full = await resize(FULL_SIDE).toFile(path.join(dir, fileName));
    await resize(THUMBNAIL_SIDE).toFile(path.join(dir, thumbnailName));
    return {
      fileName,
      thumbnailName,
      width: full.width,
      height: full.height,
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('timeout')) {
      throw new SocialError(
        503,
        'SOCIAL_PHOTO_TIMEOUT',
        'The picture took too long to process. Try again in a moment.'
      );
    }
    throw invalid();
  }
}

/** A diary picture kept on this server, or null (remote, missing, outside). */
export async function readDiaryPicture(
  images: unknown
): Promise<Buffer | null> {
  const first: unknown = Array.isArray(images) ? images[0] : null;
  if (typeof first !== 'string') return null;
  const folder = /^\/uploads\/(foods|meals)\//.exec(first)?.[1];
  if (!folder) return null;
  // The path must still be inside that folder once `..` segments are applied,
  // so a stored value cannot reach another person's private uploads.
  const absolute = resolveUploadPath(first.slice(1));
  const root = resolveUploadPath(`uploads/${folder}`);
  if (!absolute.startsWith(root + path.sep)) return null;
  return fsp.readFile(absolute).catch(() => null);
}

/**
 * Never throws: the rows are already gone when this runs, so a folder that
 * could not be removed is left for the nightly sweep (`sweepOrphanPhotos`).
 */
export async function removePostPhotos(postIds: string[]): Promise<void> {
  for (const postId of postIds) {
    try {
      await fsp.rm(postDir(postId), { recursive: true, force: true });
    } catch (error) {
      log('warn', 'Could not remove the photos of a Social post:', error);
    }
  }
}

/** Single files of a post that stays. Never throws, as above. */
export async function removePhotoFiles(
  postId: string,
  fileNames: string[]
): Promise<void> {
  for (const fileName of fileNames) {
    try {
      const file = photoPath(postId, fileName);
      if (file) await fsp.rm(file, { force: true });
    } catch (error) {
      log('warn', 'Could not remove a photo of a Social post:', error);
    }
  }
}

/** A folder younger than this may belong to a post still being saved. */
const ORPHAN_AGE_MS = 60 * 60 * 1000;

/** Removes photo folders whose post no longer exists. */
export async function sweepOrphanPhotos(now = Date.now()): Promise<number> {
  const root = resolveUploadPath('uploads/social');
  const names = await fsp.readdir(root).catch(() => [] as string[]);
  const old: string[] = [];
  for (const name of names) {
    if (!UUID.test(name)) continue;
    const stat = await fsp.stat(path.join(root, name)).catch(() => null);
    if (stat && now - stat.mtimeMs > ORPHAN_AGE_MS) old.push(name);
  }
  if (old.length === 0) return 0;
  const existing = await socialRepository.listExistingPostIds(old);
  const orphans = old.filter((name) => !existing.has(name));
  // A restore can bring a post and its folder back after the check above.
  if (await restoreInProgress()) return 0;
  await removePostPhotos(orphans);
  return orphans.length;
}
