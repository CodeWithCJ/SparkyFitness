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
import {
  isSafePathSegment,
  resolveUploadPathWithinRoot,
} from '../../utils/uploadsPath.js';
import { SocialError } from './socialError.js';

const FULL_SIDE = 2048;
const THUMBNAIL_SIDE = 720;
const MAX_PIXELS = 50_000_000;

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
  const resize = (side: number) =>
    sharp(source, { limitInputPixels: MAX_PIXELS })
      // Applies the camera's orientation before the tag that says so is dropped.
      .rotate()
      .resize(side, side, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 });
  try {
    const full = await resize(FULL_SIDE).toFile(path.join(dir, fileName));
    await resize(THUMBNAIL_SIDE).toFile(path.join(dir, thumbnailName));
    return {
      fileName,
      thumbnailName,
      width: full.width,
      height: full.height,
    };
  } catch {
    throw invalid();
  }
}

/** A diary picture kept on this server, or null (remote, missing, outside). */
export async function readDiaryPicture(
  images: unknown
): Promise<Buffer | null> {
  const first: unknown = Array.isArray(images) ? images[0] : null;
  if (typeof first !== 'string' || !/^\/uploads\/(foods|meals)\//.test(first)) {
    return null;
  }
  const absolute = resolveUploadPathWithinRoot(first.slice(1));
  if (!absolute) return null;
  return fsp.readFile(absolute).catch(() => null);
}

export async function removePostPhotos(postIds: string[]): Promise<void> {
  for (const postId of postIds) {
    await fsp.rm(postDir(postId), { recursive: true, force: true });
  }
}
