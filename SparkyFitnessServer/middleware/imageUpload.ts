// @ts-expect-error TS(7016): No declaration file for module 'multer'.
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { promises as fsp } from 'fs';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { log } from '../config/logging.js';
import { getSystemClient } from '../db/poolManager.js';
import { lockImageSnapshotSource } from '../models/diaryImageSnapshotLock.js';
import type { ImageDomain } from '../utils/imageDownloader.js';
import { UPLOAD_STAGING_DIR, isSafePathSegment } from '../utils/uploadsPath.js';
import { ValidationError } from '../utils/errors.js';
import { getImageExtension } from './checkInPhotoUpload.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const baseUploadsDir = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY)
  : path.join(__dirname, '../uploads');

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_IMAGE_COUNT = 10;
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

/**
 * Uploads land in a per-request staging directory because the owning entity's
 * UUID does not exist yet on create. `finalizeUploadedImages` moves them to
 * `<uploads>/<domain>/<entityId>/` once the row has been written.
 */
function stagingDirFor(uploadId: string): string {
  return path.join(baseUploadsDir, UPLOAD_STAGING_DIR, uploadId);
}

function entityDirFor(domain: ImageDomain, entityId: string): string {
  // Update routes pass `req.params.id` here before the row is looked up, and
  // Express decodes %2F into '/', so an id must be one plain name or the files
  // would be moved outside the uploads folder.
  if (!isSafePathSegment(entityId)) {
    throw new ValidationError('Invalid id.');
  }
  return path.join(baseUploadsDir, domain, entityId);
}

/** The fields multer hands to a fileFilter / diskStorage callback. */
interface IncomingFile {
  originalname: string;
  mimetype: string;
}

/** multer's node-style callback, narrowed to how this module calls it. */
type MulterCallback<T> = (error: Error | null, value?: T) => void;

/** Carries the per-request staging directory key across multer callbacks. */
interface UploadRequest {
  imageUploadId?: string;
}

function imageFileFilter(
  _req: UploadRequest,
  file: IncomingFile,
  cb: MulterCallback<boolean>
) {
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    cb(new Error(`Unsupported image type: ${file.mimetype}`));
    return;
  }
  cb(null, true);
}

const storage = multer.diskStorage({
  destination: (
    req: UploadRequest,
    _file: IncomingFile,
    cb: MulterCallback<string>
  ) => {
    if (!req.imageUploadId) {
      req.imageUploadId = randomUUID();
    }
    const uploadPath = stagingDirFor(req.imageUploadId);
    fs.mkdirSync(uploadPath, { recursive: true });
    cb(null, uploadPath);
  },
  filename: (
    _req: UploadRequest,
    file: IncomingFile,
    cb: MulterCallback<string>
  ) => {
    // Strip any directory component a client may have smuggled in the name.
    const safeName = path.basename(file.originalname).replace(/[^\w.-]/g, '_');
    // A random prefix rather than a timestamp: two files with the same name in
    // one request can land in the same millisecond and overwrite each other.
    cb(null, `${randomUUID()}-${safeName}`);
  },
});

const imageUpload = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGE_COUNT },
});

/**
 * Checks one uploaded file in `dir` by its first bytes and renames it to the
 * extension those bytes prove (JPEG, PNG, GIF, WebP), updating `file` in
 * place. Throws a ValidationError for anything that is not one of them, or a
 * file that is not directly inside `dir`.
 */
async function verifyUploadedImageFile(
  dir: string,
  file: StagedFile
): Promise<void> {
  const baseDir = path.resolve(dir);
  const safeFilename = path.basename(file.filename);
  const resolvedPath = path.resolve(baseDir, safeFilename);
  if (
    !resolvedPath.startsWith(baseDir + path.sep) ||
    !isSafePathSegment(safeFilename)
  ) {
    throw new ValidationError('Invalid uploaded file path.');
  }
  let handle;
  const header = Buffer.alloc(16);
  let bytesRead: number;
  try {
    handle = await fsp.open(resolvedPath, 'r');
    const res = await handle.read(header, 0, 16, 0);
    bytesRead = res.bytesRead;
  } catch {
    throw new ValidationError('Could not read uploaded image file.');
  } finally {
    await handle?.close();
  }
  const detectedExt = getImageExtension(header.subarray(0, bytesRead));
  if (!detectedExt) {
    throw new ValidationError(
      'Invalid image content: file signature does not match an allowed format (JPEG, PNG, GIF, WebP).'
    );
  }
  // Normalize file extension to canonical format from verified magic bytes
  const currentExt = path.extname(safeFilename).slice(1).toLowerCase();
  if (
    currentExt !== detectedExt &&
    !(detectedExt === 'jpg' && currentExt === 'jpeg')
  ) {
    const base = path.basename(safeFilename, path.extname(safeFilename));
    const newFilename = `${base}.${detectedExt}`;
    if (!isSafePathSegment(newFilename)) {
      throw new ValidationError('Invalid destination file name.');
    }
    const newPath = path.resolve(baseDir, newFilename);
    if (!newPath.startsWith(baseDir + path.sep)) {
      throw new ValidationError('Invalid destination path.');
    }
    await fsp.rename(resolvedPath, newPath);
    file.filename = newFilename;
    file.path = newPath;
  }
}

async function validateAndSanitizeStagedFiles(req: unknown): Promise<void> {
  const stagingDir = stagingDirFor((req as UploadRequest)?.imageUploadId || '');
  for (const file of stagedFilesFrom(req)) {
    await verifyUploadedImageFile(stagingDir, file);
  }
}

/**
 * Wraps a multer middleware so the per-request staging directory is always
 * removed, including when multer itself rejects the upload (size limit,
 * disallowed type). In that case the route handler never runs, so its own
 * cleanup would not fire; multer removes the partial files but leaves the
 * directory behind.
 *
 * Cleanup is also scheduled on response finish, so a handler that forgets to
 * call `cleanupStagedImages` still does not leak.
 */
function withStagingCleanup(
  middleware: (
    req: unknown,
    res: unknown,
    next: (err?: unknown) => void
  ) => void
) {
  return (
    req: unknown,
    res: { on?: (event: string, cb: () => void) => void },
    next: (err?: unknown) => void
  ) => {
    res.on?.('finish', () => {
      void cleanupStagedImages(req);
    });
    middleware(req, res, async (err?: unknown) => {
      if (err) {
        void cleanupStagedImages(req).finally(() => next(err));
        return;
      }
      try {
        await validateAndSanitizeStagedFiles(req);
        next();
      } catch (validationErr) {
        void cleanupStagedImages(req).finally(() => next(validationErr));
      }
    });
  };
}

/** Accepts up to 10 images under the `images` field (foods, meals). */
const uploadImages = withStagingCleanup(
  imageUpload.array('images', MAX_IMAGE_COUNT)
);

/** Accepts a single image under the `image` field. */
const uploadSingleImage = withStagingCleanup(imageUpload.single('image'));

/** A multer disk-storage file, narrowed to the fields this module uses. */
export interface StagedFile {
  originalname: string;
  filename: string;
  path: string;
}

function isStagedFile(value: unknown): value is StagedFile {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as StagedFile).filename === 'string' &&
    typeof (value as StagedFile).path === 'string'
  );
}

/**
 * Reads multer's parsed uploads off a request. `req.files`/`req.file` are not
 * on Express's Request type, and augmenting it globally would conflict with the
 * memory-storage uploads elsewhere in this package, so narrow locally instead.
 */
function stagedFilesFrom(req: unknown): StagedFile[] {
  const { files, file } = (req ?? {}) as { files?: unknown; file?: unknown };
  const candidates = Array.isArray(files)
    ? files
    : files
      ? Object.values(files as Record<string, unknown>).flat()
      : file
        ? [file]
        : [];
  return candidates.filter(isStagedFile);
}

/**
 * Reads a payload that may arrive either as JSON or as multipart form-data.
 *
 * Under multipart every field is a string, so any field the caller names in
 * `jsonFields` is parsed back into a real value. A client may also send the
 * whole payload as a single JSON field (named by `wrapperField`) alongside the
 * binary parts, which is what the exercise upload UI does.
 */
function parseMultipartBody(
  req: unknown,
  jsonFields: readonly string[] = ['images'],
  wrapperField = 'data',
  strictFields: readonly string[] = []
): Record<string, unknown> {
  const { body } = (req ?? {}) as { body?: Record<string, unknown> };
  const raw = body ?? {};

  let source: Record<string, unknown> = raw;
  const wrapper = raw[wrapperField];
  if (typeof wrapper === 'string') {
    try {
      const parsed: unknown = JSON.parse(wrapper);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        source = parsed as Record<string, unknown>;
      }
    } catch {
      // Not JSON — fall through and treat the body as already-parsed fields.
    }
  }

  const result: Record<string, unknown> = { ...source };
  for (const field of jsonFields) {
    const value = result[field];
    if (typeof value !== 'string') {
      continue;
    }
    try {
      result[field] = JSON.parse(value);
    } catch {
      // A malformed JSON field is treated as absent rather than failing the
      // whole request; validation downstream decides what to do about it.
      // A strict field keeps its raw text, so validation rejects it instead
      // of reading it as omitted.
      if (!strictFields.includes(field)) delete result[field];
    }
  }

  return result;
}

/**
 * Moves staged uploads into the entity's own directory and returns their
 * web-accessible paths. Safe to call with no files (returns an empty array).
 */
async function finalizeUploadedImages(
  files: unknown,
  domain: ImageDomain,
  entityId: string
): Promise<string[]> {
  const uploaded = Array.isArray(files)
    ? files.filter(isStagedFile)
    : isStagedFile(files)
      ? [files]
      : [];
  if (uploaded.length === 0) {
    return [];
  }

  const resolvedBaseDir = path.resolve(baseUploadsDir);
  const targetDir = entityDirFor(domain, entityId);
  const resolvedTargetDir = path.resolve(targetDir);
  if (!resolvedTargetDir.startsWith(resolvedBaseDir + path.sep)) {
    throw new ValidationError('Invalid upload target directory.');
  }
  await fsp.mkdir(resolvedTargetDir, { recursive: true });

  const webPaths: string[] = [];
  for (const file of uploaded) {
    if (!isSafePathSegment(file.filename)) {
      throw new ValidationError('Invalid upload filename.');
    }
    const target = path.resolve(resolvedTargetDir, file.filename);
    if (!target.startsWith(resolvedTargetDir + path.sep)) {
      throw new ValidationError('Invalid upload file path.');
    }
    try {
      await fsp.rename(file.path, target);
    } catch {
      // rename() fails across filesystems/mounts; fall back to copy + unlink.
      await fsp.copyFile(file.path, target);
      await fsp.unlink(file.path).catch(() => {});
    }
    webPaths.push(`/uploads/${domain}/${entityId}/${file.filename}`);
  }

  return webPaths;
}

/**
 * Placeholder a client sends in the `images` array to reserve the position of a
 * file it is uploading in the same request, e.g. `__new__0` for the first file.
 * Without this, uploads could only ever be appended and the user's chosen order
 * would be lost.
 */
const NEW_IMAGE_PLACEHOLDER = /^__new__(\d+)$/;

/**
 * Parses the `images` multipart field: the client's desired final order, where
 * `__new__<n>` placeholders mark the position of the n-th uploaded file.
 * Anything unparseable is treated as absent.
 */
function parseImageOrder(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value !== 'string' || value.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * Resolves a client-supplied image order against the files that were actually
 * uploaded, substituting each `__new__<n>` placeholder with the n-th uploaded
 * path.
 *
 * Placeholders with no matching upload are dropped rather than persisted, and
 * uploads the order never referenced are appended, so a client that sends files
 * without an explicit order still gets them all.
 */
function applyImageOrder(
  orderedImages: unknown,
  uploadedPaths: string[]
): string[] {
  const order = Array.isArray(orderedImages)
    ? orderedImages.filter((v): v is string => typeof v === 'string')
    : [];

  const used = new Set<number>();
  const resolved: string[] = [];

  for (const entry of order) {
    const match = NEW_IMAGE_PLACEHOLDER.exec(entry);
    if (!match) {
      resolved.push(entry);
      continue;
    }
    const uploadIndex = Number(match[1]);
    const uploaded = uploadedPaths[uploadIndex];
    if (uploaded !== undefined) {
      resolved.push(uploaded);
      used.add(uploadIndex);
    }
  }

  uploadedPaths.forEach((path, index) => {
    if (!used.has(index)) {
      resolved.push(path);
    }
  });

  // Multer caps how many files a request may upload, but the kept-paths half of
  // the order is just client-supplied JSON. Without a cap here a caller could
  // persist an unbounded array into the jsonb column.
  if (resolved.length > MAX_IMAGE_COUNT) {
    log(
      'warn',
      `[imageUpload] Truncating image order from ${resolved.length} to ${MAX_IMAGE_COUNT}`
    );
    return resolved.slice(0, MAX_IMAGE_COUNT);
  }

  return resolved;
}

/** Removes a request's staging directory. Never throws. */
async function cleanupStagedImages(req: unknown): Promise<void> {
  const uploadId = (req as UploadRequest | null | undefined)?.imageUploadId;
  if (!uploadId) {
    return;
  }
  try {
    await fsp.rm(stagingDirFor(uploadId), {
      recursive: true,
      force: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log('warn', `[imageUpload] Failed to clean staging dir: ${message}`);
  }
}

/**
 * Deletes local upload files that are present in `previous` but not in `next`.
 * Remote URLs and paths outside the uploads root are ignored.
 */
/** The row whose own image folder (`<uploads>/<domain>/<entityId>/`) may be cleaned. */
interface ImageOwner {
  domain: ImageDomain;
  entityId: string;
}

// A diary row or food that still displays the path. Diary entries snapshot
// their parent's photo at log time, so a path dropped from a food can still be
// the picture a past meal shows, and a food can also list a diary photo path
// after an update. The file outlives both references.
const DIARY_REFERENCE_SQL = `SELECT 1
     FROM food_entries
    WHERE images @> $1::jsonb
    UNION ALL
   SELECT 1
     FROM food_entry_meals
    WHERE images @> $1::jsonb
    UNION ALL
   SELECT 1
     FROM foods
    WHERE images @> $1::jsonb`;

// The owning food or saved meal itself, which may hold the file again by the
// time the check runs (see removeImageIfUnused).
const OWNER_REFERENCE_SQL: Partial<Record<ImageDomain, string>> = {
  foods: 'SELECT 1 FROM foods WHERE id = $2::uuid AND images @> $1::jsonb',
  meals: 'SELECT 1 FROM meals WHERE id = $2::uuid AND images @> $1::jsonb',
};

const OWNER_PICTURE_LOCK: Partial<Record<ImageDomain, 'food' | 'meal'>> = {
  foods: 'food',
  meals: 'meal',
};

/**
 * Unlinks one dropped file unless a row still shows it. A food's or saved
 * meal's own folder is checked and cleaned under the exclusive picture lock
 * the background save of a provider picture writes under
 * (models/diaryImageSnapshotLock.ts): that save can land the same bytes on
 * this very file name and hand it to the food and its diary rows, so the check
 * and the unlink must come wholly before or wholly after its commit, and the
 * check asks the food or meal itself too. The save checks the file still
 * exists under the same lock. A failed check keeps the file: losing a photo
 * history shows is worse than leaving an unreferenced one on disk.
 */
async function removeImageIfUnused(
  image: string,
  absolute: string,
  owner: ImageOwner
): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    const lockSource = OWNER_PICTURE_LOCK[owner.domain];
    if (lockSource) {
      await lockImageSnapshotSource(client, lockSource, owner.entityId);
    }
    const ownerSql = OWNER_REFERENCE_SQL[owner.domain];
    const reference = await client.query(
      ownerSql
        ? `${DIARY_REFERENCE_SQL} UNION ALL ${ownerSql} LIMIT 1`
        : `${DIARY_REFERENCE_SQL} LIMIT 1`,
      ownerSql
        ? [JSON.stringify([image]), owner.entityId]
        : [JSON.stringify([image])]
    );
    if (reference.rows.length === 0) {
      await fsp.unlink(absolute).catch(() => {});
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    log('warn', 'Could not check references for image; keeping it', error);
  } finally {
    client.release();
  }
}

/**
 * The file a stored image path names inside one of the owners' folders, or
 * null. Image lists are client JSON, so a path is only trusted when it has the
 * exact `/uploads/<domain>/<entityId>/<file>` form for a row being edited;
 * anything else (another row's folder, another user's check-in photo, a nested
 * or dotted path) is never deleted from here.
 */
function ownedImageFile(
  image: string,
  owners: ImageOwner[]
): { absolute: string; owner: ImageOwner } | null {
  const parts = image.split('/');
  // ['', 'uploads', domain, entityId, file]
  if (parts.length !== 5 || parts[0] !== '' || parts[1] !== 'uploads') {
    return null;
  }
  const [, , domain, entityId, file] = parts;
  if (!isSafePathSegment(entityId) || !isSafePathSegment(file)) {
    return null;
  }
  const owner = owners.find(
    (candidate) =>
      candidate.domain === domain && candidate.entityId === entityId
  );
  return owner
    ? { absolute: path.join(baseUploadsDir, domain!, entityId!, file!), owner }
    : null;
}

/**
 * Unlinks images that were in `previous` and are absent from `next`, but only
 * files inside the given owners' own folders and only when no diary row still
 * holds the path. Everything else in the lists is left alone.
 */
async function removeOrphanedImages(
  previous: unknown,
  next: unknown,
  owners: ImageOwner | ImageOwner[]
): Promise<void> {
  const before = Array.isArray(previous) ? previous : [];
  const after = new Set(Array.isArray(next) ? next : []);
  const ownerList = Array.isArray(owners) ? owners : [owners];

  for (const image of before) {
    if (typeof image !== 'string' || after.has(image)) {
      continue;
    }
    const owned = ownedImageFile(image, ownerList);
    if (!owned) {
      continue; // remote URL, or not this row's file: never ours to delete
    }
    await removeImageIfUnused(image, owned.absolute, owned.owner);
  }
}

/** Recursively removes an entity's entire image directory. Never throws. */
async function removeEntityImageDir(
  domain: ImageDomain,
  entityId: string
): Promise<void> {
  if (!isSafePathSegment(entityId)) {
    return;
  }
  await fsp
    .rm(entityDirFor(domain, entityId), { recursive: true, force: true })
    .catch(() => {});
}

export {
  uploadImages,
  applyImageOrder,
  parseImageOrder,
  stagedFilesFrom,
  parseMultipartBody,
  uploadSingleImage,
  finalizeUploadedImages,
  cleanupStagedImages,
  removeOrphanedImages,
  removeEntityImageDir,
  validateAndSanitizeStagedFiles,
  verifyUploadedImageFile,
  imageFileFilter,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_COUNT,
};
