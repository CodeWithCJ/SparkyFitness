import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'multer'
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blsImportJsonTooLarge } from '../middleware/blsImportRequestLimit.js';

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
const serverSource = fs.readFileSync(
  path.join(__dirname, '..', 'SparkyFitnessServer.ts'),
  'utf8'
);

/**
 * The real mounts, as executable lines of SparkyFitnessServer.ts (a line
 * starting with `//` or sitting in a comment does not match). The BLS limit
 * the test app uses is read from that line, so a mount that is removed or
 * commented out fails every test here instead of leaving a private copy of it
 * in place.
 */
const SCOPED_MOUNT =
  /^app\.use\('\/api\/foods\/bls\/bulk-import', express\.json\(\{ limit: '([^']+)' \}\)\);$/m;
const ERROR_MOUNT =
  /^app\.use\('\/api\/foods\/bls\/bulk-import', blsImportJsonTooLarge\);$/m;
const GLOBAL_MOUNT =
  /^app\.use\(express\.json\(\{ limit: isDemoMode\(\) \? '1mb' : '50mb' \}\)\);$/m;

function buildApp() {
  const scopedLimit = SCOPED_MOUNT.exec(serverSource)?.[1];
  if (!scopedLimit) throw new Error('The scoped BLS JSON mount is not in use');
  const app = express();
  app.use(BLS_PATH, express.json({ limit: scopedLimit }));
  if (!ERROR_MOUNT.test(serverSource)) {
    throw new Error('The BLS oversized-body handler is not in use');
  }
  app.use(BLS_PATH, blsImportJsonTooLarge);
  app.use(express.json({ limit: '50mb' }));
  // The real route reads the upload with multer; the stub does too, so the
  // test sees whether the file reaches the handler intact.
  const upload = multer({ storage: multer.memoryStorage() });
  type UploadedRequest = express.Request & {
    file?: { size: number; originalname: string };
  };
  app.post(BLS_PATH, upload.single('file'), (req: UploadedRequest, res) => {
    res.json({
      received: JSON.stringify(req.body ?? null).length,
      fileBytes: req.file?.size ?? 0,
      fileName: req.file?.originalname ?? null,
    });
  });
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

  it('answers an oversized body with a message about this route, not the image-size one', async () => {
    const res = await request(buildApp())
      .post(BLS_PATH)
      .send(big(5 * 1024 * 1024));
    expect(res.statusCode).toBe(413);
    expect(res.body.code).toBe('BLS_IMPORT_REQUEST_TOO_LARGE');
    expect(res.body.error).toMatch(/download link/);
    expect(res.body.error).toMatch(/ZIP/);
    expect(res.body.error).not.toMatch(/image/i);
  });

  it('hands any other error on to the shared handler', () => {
    const next = vi.fn();
    const res = { status: vi.fn(), json: vi.fn() };
    const failure = Object.assign(new Error('bad json'), { status: 400 });

    blsImportJsonTooLarge(
      failure,
      {} as express.Request,
      res as unknown as express.Response,
      next
    );

    expect(next).toHaveBeenCalledWith(failure);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('still takes the small JSON body the route uses', async () => {
    const res = await request(buildApp())
      .post(BLS_PATH)
      .send({ url: 'https://example.com/bls.zip', language: 'de' });
    expect(res.statusCode).toBe(200);
    // Parsed once, by the path parser: the handler sees the object.
    expect(res.body.received).toBeGreaterThan(10);
  });

  it('leaves multipart uploads alone: the file reaches the handler intact', async () => {
    const zip = Buffer.alloc(2 * 1024 * 1024, 7); // far above the JSON cap
    const res = await request(buildApp())
      .post(BLS_PATH)
      .attach('file', zip, 'bls.zip');
    expect(res.statusCode).toBe(200);
    expect(res.body.fileName).toBe('bls.zip');
    expect(res.body.fileBytes).toBe(zip.length);
  });

  it('does not change the global limit for any other route', async () => {
    const res = await request(buildApp())
      .post('/api/food-entries')
      .send(big(5 * 1024 * 1024));
    expect(res.statusCode).toBe(200);
  });

  it('is mounted, as executable code, before the global parser in SparkyFitnessServer.ts', () => {
    const scoped = SCOPED_MOUNT.exec(serverSource);
    const handler = ERROR_MOUNT.exec(serverSource);
    const global = GLOBAL_MOUNT.exec(serverSource);
    expect(scoped).not.toBeNull();
    expect(handler).not.toBeNull();
    expect(global).not.toBeNull();
    expect(scoped![1]).toBe('64kb');
    // parser, then its error handler, then the global parser
    expect(scoped!.index).toBeLessThan(handler!.index);
    expect(handler!.index).toBeLessThan(global!.index);
  });
});
