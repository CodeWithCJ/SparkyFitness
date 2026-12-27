import type { RequestHandler } from 'express';

/**
 * Refuses requests made with an API key, whatever its scope, on routes that
 * manage the account itself. Mount after `authenticate`, which sets
 * `req.viaApiKey`.
 */
export function requireInteractiveSession(message: string): RequestHandler {
  return (req, res, next) => {
    if (req.viaApiKey) {
      res.status(403).json({ error: message });
      return;
    }
    next();
  };
}
