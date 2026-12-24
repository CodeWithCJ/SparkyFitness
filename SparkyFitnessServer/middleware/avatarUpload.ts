import type { RequestHandler } from 'express';
import path from 'node:path';
import sharp from 'sharp';
// @ts-expect-error TS(7016): No declaration file for module 'multer'.
import multer from 'multer';
import { getImageExtension } from './checkInPhotoUpload.js';

// Keep the original out of the public uploads directory. Only the re-encoded
// image ever reaches disk.
const receiveAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
}).single('avatar');

export const uploadAvatar: RequestHandler = (req, res, next) => {
  receiveAvatar(req, res, (error?: Error & { code?: string }) => {
    if (error) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Avatar exceeds the 5 MB limit.' });
      } else {
        res.status(400).json({ error: 'Send one image in the avatar field.' });
      }
      return;
    }
    next();
  });
};

export interface AvatarFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

export async function encodeAvatar(file: AvatarFile) {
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
    // Limit the decoded size too, counting every frame of an animated GIF.
    // Orient photos before dropping metadata so portrait images stay upright.
    const buffer = await sharp(file.buffer, {
      animated: ext === 'gif',
      limitInputPixels: 50_000_000,
    })
      .autoOrient()
      .toFormat(format)
      .timeout({ seconds: 10 })
      .toBuffer();
    return { ext, buffer };
  } catch {
    return null;
  }
}
