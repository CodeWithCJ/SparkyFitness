import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';

const m = vi.hoisted(() => ({ open: vi.fn() }));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'switched-profile';
    req.authenticatedUserId = 'signed-in-user';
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

const { ProviderImageError } =
  await import('../services/foodProviderImageService.js');
const { default: routes } =
  await import('../routes/v2/foodProviderImageRoutes.js');

const PROVIDER = '11111111-1111-4111-8111-111111111111';
// Checked by the service (mocked here); the route only passes it on.
const SIG = 'A'.repeat(43);
const app = express();
app.use('/v2/food-provider-images', routes);

function opened(body: Buffer, contentLength: number | null = body.length) {
  return {
    response: new Response(new Uint8Array(body)),
    contentType: 'image/png',
    contentLength,
    sourceUrl: 'https://mealie.lan/a.png',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /v2/food-provider-images/:providerId', () => {
  it('streams the picture with safe headers as the signed-in person', async () => {
    const bytes = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
    m.open.mockResolvedValue(opened(bytes));
    const res = await request(app)
      .get(`/v2/food-provider-images/${PROVIDER}`)
      .query({ src: '/media/a.png?v=1', sig: SIG })
      .buffer(true)
      .parse(
        (
          r: NodeJS.ReadableStream,
          cb: (e: Error | null, b: Buffer) => void
        ) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        }
      );
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body)).toEqual(Buffer.from(bytes));
    expect(res.headers['content-type']).toBe('image/png');
    // The upstream length is never forwarded; Node chunks the answer.
    expect(res.headers['content-length']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('private, max-age=86400');
    // A cached copy is only reused for the same credentials.
    expect(res.headers['vary']).toBe('Cookie, Authorization, X-API-Key');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'");
    expect(m.open).toHaveBeenCalledWith(
      'signed-in-user',
      PROVIDER,
      '/media/a.png?v=1',
      SIG,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it('answers 400 for a bad src or provider id without calling the service', async () => {
    for (const src of ['//evil.test/a.png', 'a.png', '/a#frag']) {
      const res = await request(app)
        .get(`/v2/food-provider-images/${PROVIDER}`)
        .query({ src, sig: SIG });
      expect(res.status).toBe(400);
    }
    expect(
      (await request(app).get(`/v2/food-provider-images/${PROVIDER}`)).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .get('/v2/food-provider-images/not-a-uuid')
          .query({ src: '/a.png', sig: SIG })
      ).status
    ).toBe(400);
    expect(m.open).not.toHaveBeenCalled();
  });

  it('answers 400 for a missing or malformed signature without calling the service', async () => {
    for (const query of [
      { src: '/a.png' },
      { src: '/a.png', sig: 'short' },
      { src: '/a.png', sig: `${'A'.repeat(42)}=` },
    ]) {
      const res = await request(app)
        .get(`/v2/food-provider-images/${PROVIDER}`)
        .query(query);
      expect(res.status).toBe(400);
    }
    expect(m.open).not.toHaveBeenCalled();
  });

  it.each([
    [403, 'invalid_signature'],
    [404, 'provider_not_found'],
    [502, 'upstream_status'],
    [502, 'not_an_image'],
    [504, 'timeout'],
  ])('maps a %s %s failure to a JSON error code', async (status, code) => {
    m.open.mockRejectedValue(
      new ProviderImageError(status as 404, code as 'timeout')
    );
    const res = await request(app)
      .get(`/v2/food-provider-images/${PROVIDER}`)
      .query({ src: '/a.png', sig: SIG });
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: code });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers 502 upstream_status for an empty body', async () => {
    m.open.mockResolvedValue({
      response: new Response(new Uint8Array(0)),
      contentType: 'image/png',
      contentLength: 0,
      sourceUrl: 'https://mealie.lan/a.png',
    });
    const res = await request(app)
      .get(`/v2/food-provider-images/${PROVIDER}`)
      .query({ src: '/a.png', sig: SIG });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'upstream_status' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toBeUndefined();
  });

  it('answers a JSON error without picture headers when the body fails before the first byte', async () => {
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('socket closed by 10.0.0.5'));
      },
    });
    m.open.mockResolvedValue({
      response: new Response(failing),
      contentType: 'image/png',
      contentLength: 1234,
      sourceUrl: 'https://mealie.lan/a.png',
    });
    const res = await request(app)
      .get(`/v2/food-provider-images/${PROVIDER}`)
      .query({ src: '/a.png', sig: SIG });
    expect(res.status).toBe(502);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['content-length']).not.toBe('1234');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toBeUndefined();
    expect(res.body).toEqual({ error: 'upstream_unreachable' });
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
  });

  it('answers 502 upstream_unreachable for an unexpected failure', async () => {
    m.open.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5'));
    const res = await request(app)
      .get(`/v2/food-provider-images/${PROVIDER}`)
      .query({ src: '/a.png', sig: SIG });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'upstream_unreachable' });
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
  });
});
