import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const m = vi.hoisted(() => ({ open: vi.fn() }));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'u';
    req.authenticatedUserId = 'u';
    next();
  },
}));
vi.mock('../services/foodProviderImageService.js', () => {
  class ProviderImageError extends Error {
    constructor(
      public status: number,
      public code: string
    ) {
      super(code);
    }
  }
  return { openProviderImage: m.open, ProviderImageError };
});

const { default: routes } =
  await import('../routes/v2/foodProviderImageRoutes.js');
const { MAX_IMAGE_BYTES } = await import('../utils/imageDownloader.js');

const PROVIDER = '11111111-1111-4111-8111-111111111111';
const app = express();
app.use('/i', routes);

async function serve() {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

type Outcome = {
  status?: number;
  headers?: http.IncomingHttpHeaders;
  bytes: number;
  body: string;
  ended: boolean;
  errored: string | null;
};

function get(port: number): Promise<Outcome> {
  return new Promise((resolve) => {
    const out: Outcome = { bytes: 0, body: '', ended: false, errored: null };
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: `/i/${PROVIDER}?src=${encodeURIComponent('/a.png')}&sig=${'A'.repeat(43)}`,
      },
      (r) => {
        out.status = r.statusCode;
        out.headers = r.headers;
        r.on('data', (c: Buffer) => {
          out.bytes += c.length;
          if (out.body.length < 200) out.body += c.toString('latin1');
        });
        r.on('end', () => {
          out.ended = true;
          resolve(out);
        });
        r.on('error', (e) => {
          out.errored = e.message;
          resolve(out);
        });
        r.on('aborted', () => {
          out.errored = out.errored ?? 'aborted';
        });
      }
    );
    req.on('error', (e) => {
      out.errored = e.message;
      resolve(out);
    });
    req.on('close', () => setTimeout(() => resolve(out), 50));
  });
}

beforeEach(() => vi.clearAllMocks());

// Streaming behaviour of the provider picture route over a real socket: what
// supertest cannot show (a cut connection, a cancelled upstream body).
describe('food provider picture route streaming', () => {
  it('cuts the socket on a mid-stream error', async () => {
    let n = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        n++;
        if (n === 1) c.enqueue(new Uint8Array(1000).fill(1));
        else {
          await new Promise((r) => setTimeout(r, 100));
          c.error(new Error('boom'));
        }
      },
    });
    m.open.mockResolvedValue({
      response: new Response(body),
      contentType: 'image/png',
      contentLength: null,
      sourceUrl: 'x',
    });
    const s = await serve();
    try {
      const out = await get(s.port);
      expect(out.status).toBe(200);
      expect(out.ended).toBe(false);
      expect(out.errored).not.toBeNull();
    } finally {
      await s.close();
    }
  });

  it('enforces the size cap while streaming (no declared length)', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(7);
    let sentChunks = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sentChunks++;
        if (sentChunks > 50) c.close();
        else c.enqueue(chunk);
      },
    });
    m.open.mockResolvedValue({
      response: new Response(body),
      contentType: 'image/png',
      contentLength: null,
      sourceUrl: 'x',
    });
    const s = await serve();
    try {
      const out = await get(s.port);
      expect(out.status).toBe(200);
      expect(out.ended).toBe(false);
      expect(out.bytes).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
      // stopped pulling well before 50 MB
      expect(sentChunks).toBeLessThan(20);
    } finally {
      await s.close();
    }
  });

  it('answers JSON 502 too_large when the first chunk is already over the cap', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(MAX_IMAGE_BYTES + 10).fill(3));
        c.close();
      },
    });
    m.open.mockResolvedValue({
      response: new Response(body),
      contentType: 'image/png',
      contentLength: null,
      sourceUrl: 'x',
    });
    const s = await serve();
    try {
      const out = await get(s.port);
      expect(out.status).toBe(502);
      expect(out.headers?.['content-type']).toMatch(/application\/json/);
      expect(out.headers?.['cache-control']).toBe('no-store');
      expect(JSON.parse(out.body)).toEqual({ error: 'too_large' });
    } finally {
      await s.close();
    }
  });

  it('answers JSON 504 timeout when the deadline runs out before the first byte', async () => {
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        c.error(new DOMException('The operation timed out.', 'TimeoutError'));
      },
    });
    m.open.mockResolvedValue({
      response: new Response(body),
      contentType: 'image/png',
      contentLength: null,
      sourceUrl: 'x',
    });
    const s = await serve();
    try {
      const out = await get(s.port);
      expect(out.status).toBe(504);
      expect(out.headers?.['content-type']).toMatch(/application\/json/);
      expect(JSON.parse(out.body)).toEqual({ error: 'timeout' });
    } finally {
      await s.close();
    }
  });

  it('client disconnect aborts the upstream signal and cancels the body', async () => {
    let seenSignal: AbortSignal | undefined;
    let cancelled = false;
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        pulls++;
        await new Promise((r) => setTimeout(r, 20));
        c.enqueue(new Uint8Array(64 * 1024).fill(2));
      },
      cancel() {
        cancelled = true;
      },
    });
    m.open.mockImplementation(
      async (
        _u: string,
        _p: string,
        _s: string,
        _sig: string,
        opts: { signal: AbortSignal }
      ) => {
        seenSignal = opts.signal;
        return {
          response: new Response(body),
          contentType: 'image/png',
          contentLength: null,
          sourceUrl: 'x',
        };
      }
    );
    const s = await serve();
    try {
      await new Promise<void>((resolve) => {
        const req = http.get(
          {
            host: '127.0.0.1',
            port: s.port,
            path: `/i/${PROVIDER}?src=${encodeURIComponent('/a.png')}&sig=${'A'.repeat(43)}`,
          },
          (r) => {
            r.once('data', () => {
              req.destroy();
              setTimeout(resolve, 300);
            });
          }
        );
        req.on('error', () => {});
      });
      expect(seenSignal?.aborted).toBe(true);
      expect(cancelled).toBe(true);
      const pullsAfter = pulls;
      await new Promise((r) => setTimeout(r, 200));
      expect(pulls).toBe(pullsAfter);
    } finally {
      await s.close();
    }
  });

  it('client disconnect while the provider is still being opened aborts it', async () => {
    let seenSignal: AbortSignal | undefined;
    m.open.mockImplementation(
      (
        _u: string,
        _p: string,
        _s: string,
        _sig: string,
        opts: { signal: AbortSignal }
      ) => {
        seenSignal = opts.signal;
        return new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () =>
            reject(new Error('aborted'))
          );
        });
      }
    );
    const s = await serve();
    try {
      await new Promise<void>((resolve) => {
        const req = http.get({
          host: '127.0.0.1',
          port: s.port,
          path: `/i/${PROVIDER}?src=${encodeURIComponent('/a.png')}&sig=${'A'.repeat(43)}`,
        });
        req.on('error', () => {});
        setTimeout(() => {
          req.destroy();
          setTimeout(resolve, 200);
        }, 100);
      });
      expect(seenSignal?.aborted).toBe(true);
    } finally {
      await s.close();
    }
  });
});
