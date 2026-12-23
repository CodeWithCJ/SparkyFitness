import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'multer'
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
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
 * The real mounts, found in the syntax tree of SparkyFitnessServer.ts: only
 * top-level `app.use(...)` statements count, so a mount that is removed or
 * disabled with a line comment, a block comment or by wrapping it in anything
 * else is not found. The BLS limit the test app uses is read from that
 * statement, so a missing mount fails every test here instead of leaving a
 * private copy of it in place.
 */
interface Mounts {
  scopedLimit: string | null;
  scopedAt: number;
  handlerAt: number;
  globalAt: number;
}

function findMounts(source: string): Mounts {
  const file = ts.createSourceFile(
    'SparkyFitnessServer.ts',
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const mounts: Mounts = {
    scopedLimit: null,
    scopedAt: -1,
    handlerAt: -1,
    globalAt: -1,
  };
  const isCall = (node: ts.Node | undefined, name: string) =>
    !!node &&
    ts.isCallExpression(node) &&
    node.expression.getText(file) === name;
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement)) continue;
    if (!isCall(statement.expression, 'app.use')) continue;
    const args = (statement.expression as ts.CallExpression).arguments;
    const at = statement.getStart(file);
    const [first, second] = args;
    if (first && ts.isStringLiteral(first) && first.text === BLS_PATH) {
      if (
        second &&
        ts.isIdentifier(second) &&
        second.text === 'blsImportJsonTooLarge'
      ) {
        mounts.handlerAt = at;
      } else if (isCall(second, 'express.json')) {
        const options = (second as ts.CallExpression).arguments[0];
        const limit =
          options && ts.isObjectLiteralExpression(options)
            ? options.properties.find(
                (property): property is ts.PropertyAssignment =>
                  ts.isPropertyAssignment(property) &&
                  property.name.getText(file) === 'limit'
              )
            : undefined;
        if (limit && ts.isStringLiteral(limit.initializer)) {
          mounts.scopedLimit = limit.initializer.text;
          mounts.scopedAt = at;
        }
      }
    } else if (args.length === 1 && isCall(first, 'express.json')) {
      // The global parser: `app.use(express.json({ limit: ... '50mb' }))`.
      if (first.getText(file).includes("'50mb'")) mounts.globalAt = at;
    }
  }
  return mounts;
}

/** Why a server source does not have the mounts in the right order, or null. */
function mountProblem(source: string): string | null {
  const { scopedLimit, scopedAt, handlerAt, globalAt } = findMounts(source);
  if (scopedAt < 0 || scopedLimit === null)
    return 'the scoped parser is missing';
  if (handlerAt < 0) return 'the oversized-body handler is missing';
  if (globalAt < 0) return 'the global parser is missing';
  if (!(scopedAt < handlerAt && handlerAt < globalAt)) {
    return 'the mounts are not parser, handler, global parser in that order';
  }
  return null;
}

function buildApp() {
  const problem = mountProblem(serverSource);
  if (problem) throw new Error(`SparkyFitnessServer.ts: ${problem}`);
  const app = express();
  app.use(
    BLS_PATH,
    express.json({ limit: findMounts(serverSource).scopedLimit! })
  );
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
    expect(mountProblem(serverSource)).toBeNull();
    expect(findMounts(serverSource).scopedLimit).toBe('64kb');
  });

  describe('a disabled or misplaced mount is not accepted', () => {
    const HANDLER =
      "app.use('/api/foods/bls/bulk-import', blsImportJsonTooLarge);";
    const SCOPED =
      "app.use('/api/foods/bls/bulk-import', express.json({ limit: '64kb' }));";

    it.each([
      ['a line comment', (line: string) => `// ${line}`],
      ['a block comment at column zero', (line: string) => `/*\n${line}\n*/`],
      ['a block comment on one line', (line: string) => `/* ${line} */`],
      ['a JSDoc comment', (line: string) => `/**\n * ${line}\n */`],
    ])('rejects the handler mount inside %s', (_name, disable) => {
      expect(serverSource).toContain(HANDLER);
      const mutated = serverSource.replace(HANDLER, disable(HANDLER));
      expect(mountProblem(mutated)).toBe(
        'the oversized-body handler is missing'
      );
    });

    it('rejects the scoped parser inside a block comment', () => {
      expect(serverSource).toContain(SCOPED);
      const mutated = serverSource.replace(SCOPED, `/*\n${SCOPED}\n*/`);
      expect(mountProblem(mutated)).toBe('the scoped parser is missing');
    });

    it('rejects a mount that is not a top-level statement', () => {
      const mutated = serverSource.replace(
        HANDLER,
        `if (false) { ${HANDLER} }`
      );
      expect(mountProblem(mutated)).toBe(
        'the oversized-body handler is missing'
      );
    });

    it('rejects the handler mounted after the global parser', () => {
      const moved = serverSource
        .replace(HANDLER, '')
        .replace(
          "app.use(express.json({ limit: isDemoMode() ? '1mb' : '50mb' }));",
          (global) => `${global}\n${HANDLER}`
        );
      expect(mountProblem(moved)).toBe(
        'the mounts are not parser, handler, global parser in that order'
      );
    });
  });
});
