import type {
  ErrorRequestHandler,
  Request,
  RequestHandler,
  Response,
} from 'express';
import path from 'node:path';
import sharp from 'sharp';
// @ts-expect-error TS(7016): No declaration file for module 'multer'.
import multer from 'multer';
import rateLimitWindowRepository from '../models/rateLimitWindowRepository.js';
import { getImageExtension } from './checkInPhotoUpload.js';

const MAX_SIDE = 512;
const MAX_GIF_FRAMES = 60;
const MAX_GIF_PIXELS = 16_000_000;
const MAX_PHOTO_PIXELS = 50_000_000;

// Keep the original out of the public uploads directory. Only the re-encoded
// image ever reaches disk.
const receiveAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
}).single('avatar');

let processingAvatar = false;

function busy(res: Response) {
  res.set('Retry-After', '1');
  res
    .status(503)
    .json({ error: 'Avatar processing is busy. Please try again.' });
}

export const uploadAvatar: RequestHandler = async (req, res, next) => {
  // Count attempts before buffering, across replicas and profile switches.
  const hit = await rateLimitWindowRepository.hit(
    `avatar-upload|${req.authenticatedUserId}`,
    60_000
  );
  if (hit.count > 5) {
    res.set('Retry-After', String(Math.ceil(hit.resetInMs / 1000)));
    res
      .status(429)
      .json({ error: 'Too many avatar uploads. Please try again later.' });
    return;
  }
  if (processingAvatar) return busy(res);

  receiveAvatar(req, res, (error?: Error & { code?: string }) => {
    if (error) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Avatar exceeds the 5 MB limit.' });
      } else if (
        error instanceof multer.MulterError ||
        /^(Multipart:|Malformed (part header|content type)|Unexpected end of (form|file))/.test(
          error.message
        )
      ) {
        res.status(400).json({ error: 'Send one image in the avatar field.' });
      } else {
        next(error);
      }
      return;
    }
    next();
  });
};

interface AvatarFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

// Sharp reports decoder failures as plain Errors. Only known input errors
// are client mistakes. Keep unrecognized failures visible to the error handler.
function isInvalidImage(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    /^Input buffer (has corrupt header|contains unsupported image format)/.test(
      error.message
    ) ||
    /^Input image exceeds (pixel|channel) limit/.test(error.message) ||
    /^VipsJpeg: (premature end|corrupt JPEG data|invalid JPEG|bogus)/i.test(
      error.message
    ) ||
    /^vipspng: (libpng read error|.*CRC error|.*truncated)/i.test(
      error.message
    ) ||
    /^gifload_buffer: (unexpected end|invalid|corrupt)/i.test(error.message)
  );
}

async function encodeAvatar(file: AvatarFile) {
  const ext = getImageExtension(file.buffer);
  if (ext !== 'jpg' && ext !== 'png' && ext !== 'gif') return null;

  const suffix = path.extname(file.originalname).toLowerCase();
  const format = ext === 'jpg' ? 'jpeg' : ext;
  if (
    (suffix !== `.${ext}` && suffix !== `.${format}`) ||
    (file.mimetype !== `image/${format}` && file.mimetype !== `image/${ext}`)
  ) {
    return null;
  }

  try {
    // Animated input stacks the frames vertically, so the pixel limit applies
    // to their combined area. Also bound the work for many small frames.
    const image = sharp(file.buffer, {
      animated: ext === 'gif',
      limitInputPixels: ext === 'gif' ? MAX_GIF_PIXELS : MAX_PHOTO_PIXELS,
    });
    if (
      ext === 'gif' &&
      ((await image.metadata()).pages ?? 1) > MAX_GIF_FRAMES
    ) {
      return null;
    }
    const buffer = await image
      .autoOrient()
      .resize({
        width: MAX_SIDE,
        height: MAX_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .toFormat(format)
      .timeout({ seconds: 10 })
      .toBuffer();
    return { ext, buffer };
  } catch (error) {
    if (isInvalidImage(error)) return null;
    throw error;
  }
}

// Several uploads can finish buffering together. Acquire the single process
// slot here so a slow sender cannot hold it, and never queue image buffers.
export async function processAvatar(req: Request, res: Response) {
  const { file } = req as Request & { file?: AvatarFile };
  if (processingAvatar) {
    busy(res);
    return null;
  }
  processingAvatar = true;
  try {
    const avatar = file && (await encodeAvatar(file));
    if (!avatar) {
      res
        .status(400)
        .json({ error: 'Missing, invalid or oversized avatar image.' });
      return null;
    }
    return avatar;
  } finally {
    processingAvatar = false;
  }
}

// Express forwards unexpected failures from this route to the central handler.
// It logs the cause at ERROR level and uses the outer message for the client.
export const avatarUploadError: ErrorRequestHandler = (
  error,
  _req,
  _res,
  next
) => {
  next(new Error('Unable to process the avatar.', { cause: error }));
};
