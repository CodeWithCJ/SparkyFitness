/**
 * Post photos are held in memory and decoded twice, so only a few uploads are
 * read at once, and one per person. An upload is checked before its body is
 * received. A JSON post that copies a diary picture is processed the same way
 * and takes a place too.
 */
import type { NextFunction, Request, Response } from 'express';

export const MAX_SOCIAL_UPLOADS = 3;

const running = new Set<string>();
const held = new WeakMap<Request, () => boolean>();

function copiesDiaryPicture(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  const { attachments } = body as { attachments?: unknown };
  return (
    Array.isArray(attachments) &&
    attachments.some((item) => {
      const card = item as { kind?: unknown; show_photo?: unknown } | null;
      // Food and meal cards copy the picture unless told not to.
      return (
        (card?.kind === 'food' || card?.kind === 'meal') &&
        card.show_photo !== false
      );
    })
  );
}

export function admitSocialUpload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.is('multipart/form-data') && !copiesDiaryPicture(req.body)) {
    return next();
  }
  // The client can leave while authentication is still running. Its `close`
  // has then already fired, and a place taken now would never be given back.
  if (res.closed) return;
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
    if (released) return false;
    processing = true;
    return true;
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
 * Keeps the place until the returned function is called, even if the client
 * goes away while the pictures are still being processed. Null means the place
 * was already given back, so the pictures must not be processed.
 */
export function holdSocialUpload(
  req: Request,
  res: Response
): (() => void) | null {
  const hold = held.get(req);
  if (hold && !hold()) return null;
  const release: unknown = res.locals.releaseSocialUpload;
  return typeof release === 'function' ? () => void release() : () => {};
}
