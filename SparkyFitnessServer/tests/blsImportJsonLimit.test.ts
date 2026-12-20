import { describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The BLS import route is the one /api/ path the proxy lets take a large body
 * (docker/nginx.conf), and the server's global JSON parser reads up to 50 MB
 * before any route authenticates. The route's only JSON body is `{ url }`, so
 * SparkyFitnessServer.ts mounts a 64 KiB parser for that path ahead of the
 * global one. That file cannot be imported (it opens a database connection and
 * a listener at module scope), so the two mounts are rebuilt here, and a
 * source-order assertion below checks the real file still has them.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BLS_PATH = '/api/foods/bls/bulk-import';

function buildApp() {
  const app = express();
  app.use(BLS_PATH, express.json({ limit: '64kb' }));
  app.use(express.json({ limit: '50mb' }));
  app.post('/api/*splat', (req, res) => {
    res.json({ received: JSON.stringify(req.body ?? null).length });
  });
  app.use(
    (
      err: { status?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      res.status(err.status ?? 500).json({ error: 'refused' });
    }
  );
  return app;
}

const big = (bytes: number) => ({ padding: 'x'.repeat(bytes) });

describe('BLS import route JSON limit', () => {
  it('refuses a large JSON body before anything else can read it', async () => {
    const res = await request(buildApp())
      .post(BLS_PATH)
      .send(big(5 * 1024 * 1024));
    expect(res.statusCode).toBe(413);
  });

  it('still takes the small JSON body the route uses', async () => {
    const res = await request(buildApp())
      .post(BLS_PATH)
      .send({ url: 'https://example.com/bls.zip', language: 'de' });
    expect(res.statusCode).toBe(200);
    // Parsed once, by the path parser: the handler sees the object.
    expect(res.body.received).toBeGreaterThan(10);
  });

  it('leaves multipart uploads alone', async () => {
    const res = await request(buildApp())
      .post(BLS_PATH)
      .attach('file', Buffer.from('zip-bytes'), 'bls.zip');
    expect(res.statusCode).toBe(200);
  });

  it('does not change the global limit for any other route', async () => {
    const res = await request(buildApp())
      .post('/api/food-entries')
      .send(big(5 * 1024 * 1024));
    expect(res.statusCode).toBe(200);
  });

  it('is mounted before the global parser in SparkyFitnessServer.ts', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'SparkyFitnessServer.ts'),
      'utf8'
    );
    const scoped = source.indexOf(
      "app.use('/api/foods/bls/bulk-import', express.json({ limit: '64kb' }));"
    );
    const global = source.indexOf(
      "app.use(express.json({ limit: isDemoMode() ? '1mb' : '50mb' }));"
    );
    expect(scoped).toBeGreaterThan(-1);
    expect(global).toBeGreaterThan(-1);
    expect(scoped).toBeLessThan(global);
  });
});
