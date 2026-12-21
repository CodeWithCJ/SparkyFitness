import express, { type Request, type Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import {
  foodProviderImageParamsSchema,
  foodProviderImageQuerySchema,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { authenticate } from '../../middleware/authMiddleware.js';
import {
  openProviderImage,
  ProviderImageError,
} from '../../services/foodProviderImageService.js';
import { describeError } from '../../utils/errors.js';
import { MAX_IMAGE_BYTES } from '../../utils/imageDownloader.js';

const router = express.Router();
router.use(authenticate);

/**
 * @swagger
 * /v2/food-provider-images/{providerId}:
 *   get:
 *     summary: Stream a recipe picture from a self-hosted food provider
 *     description: Fetches the picture at `src` (a path on the provider's own host) with the provider's base URL and credentials and streams it back without storing it. Works for Mealie, Tandoor and Norish providers the signed-in person can use, and only for paths the server signed when it put them in a search result, food detail or recipe import (`sig`). Only png, jpeg, gif and webp up to 10 MB are served.
 *     tags: [Foods & Nutrition]
 *     security: [{cookieAuth: []}]
 *     parameters:
 *       - {in: path, name: providerId, required: true, schema: {type: string, format: uuid}}
 *       - {in: query, name: src, required: true, schema: {type: string}, description: Path and query of the picture on the provider's host, starting with one slash}
 *       - {in: query, name: sig, required: true, schema: {type: string}, description: The server's signature of the path, copied unchanged from the path the server returned}
 *     responses:
 *       200: {description: The picture bytes, content: {image/*: {schema: {type: string, format: binary}}}}
 *       400: {description: Invalid provider id, src or sig}
 *       403: {description: The signature does not match this provider's path and current address}
 *       404: {description: No such provider for this account}
 *       502: {description: The provider could not be reached or did not return a supported picture}
 *       504: {description: The provider took too long}
 */
router.get('/:providerId', async (req: Request, res: Response) => {
  const params = foodProviderImageParamsSchema.safeParse(req.params);
  const query = foodProviderImageQuerySchema.safeParse(req.query);
  if (!params.success || !query.success) {
    return res.status(400).json({ error: 'invalid_request' });
  }
  // The signed-in person's own provider access, never the switched profile's.
  const actorUserId = req.authenticatedUserId;
  if (!actorUserId) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const abort = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) abort.abort();
  };
  res.on('close', onClose);

  let upstream: Readable | null = null;
  try {
    const opened = await openProviderImage(
      actorUserId,
      params.data.providerId,
      query.data.src,
      query.data.sig,
      { signal: abort.signal }
    );
    if (!opened.response.body) {
      throw new ProviderImageError(502, 'upstream_status');
    }
    upstream = Readable.fromWeb(
      opened.response.body as unknown as NodeReadableStream
    );
    // Read the first chunk before any picture header goes out, so a provider
    // that fails right away still gets a JSON error answer.
    const chunks = upstream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
    let first: IteratorResult<Buffer>;
    try {
      first = await chunks.next();
    } catch (error) {
      if (abort.signal.aborted) throw new ProviderImageError(504, 'aborted');
      // The service's deadline (AbortSignal.timeout) ran out before a byte came.
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ProviderImageError(504, 'timeout');
      }
      throw error;
    }
    if (first.done) throw new ProviderImageError(502, 'upstream_status');
    const firstChunk = first.value;
    if (firstChunk.length > MAX_IMAGE_BYTES) {
      throw new ProviderImageError(502, 'too_large');
    }

    res.status(200);
    res.setHeader('Content-Type', opened.contentType);
    // The upstream Content-Length is never forwarded: fetch decodes a gzip or
    // br body, so the declared size is the compressed one and would cut the
    // picture short (or desync the keep-alive socket). Node chunks the answer.
    // The browser may keep the picture for a day, but only for the same
    // credentials: a shared browser where someone else signs in, or a
    // different key, asks the server again, which checks provider access.
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.vary('Cookie');
    res.vary('Authorization');
    res.vary('X-API-Key');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");

    let sent = firstChunk.length;
    async function* capSize() {
      yield firstChunk;
      for (
        let next = await chunks.next();
        !next.done;
        next = await chunks.next()
      ) {
        sent += next.value.length;
        if (sent > MAX_IMAGE_BYTES) {
          throw new Error('Picture exceeds the size limit');
        }
        yield next.value;
      }
    }
    await pipeline(capSize, res, { signal: abort.signal });
  } catch (error) {
    upstream?.destroy();
    if (res.headersSent) {
      // Mid-stream failure: the status is already out, so cut the connection.
      res.destroy();
      return;
    }
    // An error answer must not go out typed as a picture, but keeps the
    // global no-store of the API.
    res.removeHeader('Content-Type');
    res.removeHeader('Content-Security-Policy');
    res.setHeader('Cache-Control', 'no-store');
    if (error instanceof ProviderImageError) {
      return res.status(error.status).json({ error: error.code });
    }
    log(
      'warn',
      `[foodProviderImage] Unexpected failure: ${describeError(error)}`
    );
    return res.status(502).json({ error: 'upstream_unreachable' });
  } finally {
    res.off('close', onClose);
  }
});

export default router;
