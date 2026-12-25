/**
 * Post photos are held in memory and decoded twice, so only a few uploads are
 * read at once, and one per person. Checked before the body is received.
 */
import type { NextFunction, Request, Response } from 'express';

export const MAX_SOCIAL_UPLOADS = 3;

const running = new Set<string>();
const held = new WeakMap<Request, () => void>();

export function admitSocialUpload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.is('multipart/form-data')) return next();
  const userId = req.userId;
  if (running.size >= MAX_SOCIAL_UPLOADS || running.has(userId)) {
    res.status(429).json({
      error: 'Other pictures are still uploading. Try again in a moment.',
      code: 'SOCIAL_RATE_LIMITED',
    });
    return;
  }
  running.add(userId);
  let processing = false;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    running.delete(userId);
  };
  held.set(req, () => {
    processing = true;
  });
  // A request that never reaches its handler (a refused body, a dropped
  // connection) gives its place back here.
  res.once('close', () => {
    if (!processing) release();
  });
  res.locals.releaseSocialUpload = release;
  next();
}

/**
 * Keeps the place until `release` is called, even if the client goes away while
 * the pictures are still being processed.
 */
export function holdSocialUpload(req: Request, res: Response): () => void {
  held.get(req)?.();
  const release: unknown = res.locals.releaseSocialUpload;
  return typeof release === 'function' ? () => void release() : () => {};
}
