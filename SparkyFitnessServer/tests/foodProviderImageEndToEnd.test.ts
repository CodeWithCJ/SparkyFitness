import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';

/**
 * Recipe pictures of a self-hosted provider end to end (#4031), over real
 * sockets on 127.0.0.1: a small Tandoor stand-in serves the search, the recipe
 * and its picture (only with the provider's bearer token), and the real search
 * mapping, picture route, provider fetch, network policy and save-time
 * download run against it. Only the database lookups (provider row, admin
 * role, the admin private-network toggle) and the session are stubbed.
 */

const m = vi.hoisted(() => ({
  getDetails: vi.fn(),
  isAdmin: vi.fn(),
  privateFoodProvidersAllowed: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = ACTOR;
    req.authenticatedUserId = ACTOR;
    next();
  },
}));
vi.mock('../services/externalProviderService.js', () => ({
  default: { getExternalDataProviderDetails: m.getDetails },
  getExternalDataProviderDetails: m.getDetails,
}));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdmin: vi.fn(async () => m.isAdmin()),
  resolveIsAdminByUserId: m.isAdmin,
}));
vi.mock('../models/globalSettingsRepository.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../models/globalSettingsRepository.js')
    >();
  return {
    ...actual,
    isPrivateNetworkAiAllowed: vi.fn(async () => false),
    isPrivateNetworkFoodProvidersAllowed: m.privateFoodProvidersAllowed,
  };
});

const ACTOR = 'actor-user';
const PROVIDER = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'tandoor-secret-token';
const RECIPE_ID = 42;
const PIC_SRC = '/media/recipes/pic.png';
// A real 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

// imageDownloader reads the uploads directory when it loads.
const uploadsDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'sparky-provider-images-')
);
vi.stubEnv('SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY', uploadsDir);
vi.stubEnv('ALLOW_PRIVATE_NETWORK_FOOD_PROVIDERS', '');

const { buildFoodProviderImagePath } = await import('@workspace/shared');
const { signProviderImageSrc } =
  await import('../utils/foodProviderImageSignature.js');
const { searchTandoorFoods } =
  await import('../services/foodIntegrationService.js');
const { default: imageRoutes } =
  await import('../routes/v2/foodProviderImageRoutes.js');
const { localizeImages } = await import('../utils/imageLocalizer.js');

// A picture larger than its gzip form, as a compressing proxy would send it.
const BIG_PNG = Buffer.concat([PNG, Buffer.alloc(20_000, 0)]);
const BIG_PNG_GZIP = zlib.gzipSync(BIG_PNG);
const GZIP_SRC = '/media/recipes/gzip.png';
const acceptEncodings: Array<string | undefined> = [];

interface SeenRequest {
  url: string;
  authorization: string | undefined;
}

function listen(server: http.Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve(String(port));
    });
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

const providerSeen: SeenRequest[] = [];
const otherSeen: SeenRequest[] = [];
let providerOrigin = '';

/** The path the server hands out: signed for the provider's current origin. */
function routePath(providerId: string, src: string) {
  return buildFoodProviderImagePath(
    providerId,
    src,
    signProviderImageSrc(providerId, providerOrigin, src)
  );
}
let otherPort = '';

const otherServer = http.createServer((req, res) => {
  otherSeen.push({
    url: req.url ?? '',
    authorization: req.headers.authorization,
  });
  res.writeHead(200, { 'content-type': 'image/png' });
  res.end(PNG);
});

const providerServer = http.createServer((req, res) => {
  providerSeen.push({
    url: req.url ?? '',
    authorization: req.headers.authorization,
  });
  const url = new URL(req.url ?? '/', providerOrigin);
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const authorized = req.headers.authorization === `Bearer ${TOKEN}`;

  if (url.pathname === '/api/recipe/') {
    if (!authorized) return json(401, { detail: 'no token' });
    return json(200, {
      count: 1,
      next: null,
      results: [{ id: RECIPE_ID, name: 'Picture pie' }],
    });
  }
  if (url.pathname === `/api/recipe/${RECIPE_ID}/`) {
    if (!authorized) return json(401, { detail: 'no token' });
    return json(200, {
      id: RECIPE_ID,
      name: 'Picture pie',
      image: `${providerOrigin}${PIC_SRC}`,
      servings: 2,
      nutrition: { calories: 400, proteins: 20, carbohydrates: 40, fats: 10 },
    });
  }
  if (url.pathname === '/api/property-type/') {
    return json(200, { results: [] });
  }
  if (url.pathname === PIC_SRC) {
    if (!authorized) return json(401, { detail: 'no token' });
    res.writeHead(200, {
      'content-type': 'image/png',
      'content-length': String(PNG.length),
    });
    return res.end(PNG);
  }
  if (url.pathname === GZIP_SRC) {
    acceptEncodings.push(req.headers['accept-encoding']);
    res.writeHead(200, {
      'content-type': 'image/png',
      'content-encoding': 'gzip',
      'content-length': String(BIG_PNG_GZIP.length),
    });
    return res.end(BIG_PNG_GZIP);
  }
  if (url.pathname === '/media/recipes/elsewhere.png') {
    res.writeHead(302, { location: `http://localhost:${otherPort}/x.png` });
    return res.end();
  }
  if (url.pathname === '/media/recipes/login.png') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end('<html><body>Please sign in</body></html>');
  }
  json(404, { detail: 'not found' });
});

function binary(
  r: NodeJS.ReadableStream,
  cb: (e: Error | null, b: Buffer) => void
) {
  const chunks: Buffer[] = [];
  r.on('data', (c: Buffer) => chunks.push(c));
  r.on('end', () => cb(null, Buffer.concat(chunks)));
}

const app = express();
app.use('/api/v2/food-provider-images', imageRoutes);

beforeAll(async () => {
  providerOrigin = `http://127.0.0.1:${await listen(providerServer)}`;
  otherPort = await listen(otherServer);
});

afterAll(async () => {
  await Promise.all([close(providerServer), close(otherServer)]);
  fs.rmSync(uploadsDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.clearAllMocks();
  providerSeen.length = 0;
  otherSeen.length = 0;
  acceptEncodings.length = 0;
  m.getDetails.mockImplementation(async (userId: string, id: string) =>
    userId === ACTOR && id === PROVIDER
      ? {
          id: PROVIDER,
          provider_type: 'tandoor',
          is_active: true,
          base_url: providerOrigin,
          app_key: TOKEN,
        }
      : null
  );
  m.isAdmin.mockResolvedValue(true);
  m.privateFoodProvidersAllowed.mockResolvedValue(false);
});

describe('recipe pictures of a self-hosted provider, end to end', () => {
  it('search results carry the server route for a picture on the provider host', async () => {
    const result = await searchTandoorFoods(
      'pie',
      providerOrigin,
      TOKEN,
      ACTOR,
      PROVIDER
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0].image_url).toBe(routePath(PROVIDER, PIC_SRC));
    expect(result.items[0].image_url).not.toContain('127.0.0.1');
    // The search itself never fetched the picture.
    expect(providerSeen.some((r) => r.url.startsWith('/media/'))).toBe(false);
  });

  it('streams the picture through the route with the provider token', async () => {
    const res = await request(app)
      .get(routePath(PROVIDER, PIC_SRC))
      .buffer(true)
      .parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toMatch(/^private/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'");
    expect(Buffer.compare(Buffer.from(res.body), PNG)).toBe(0);
    const pictureRequests = providerSeen.filter((r) => r.url === PIC_SRC);
    expect(pictureRequests).toEqual([
      { url: PIC_SRC, authorization: `Bearer ${TOKEN}` },
    ]);
    expect(m.getDetails).toHaveBeenCalledWith(ACTOR, PROVIDER);
  });

  it('never forwards the upstream length of a compressed picture', async () => {
    expect(BIG_PNG_GZIP.length).toBeLessThan(BIG_PNG.length);
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const server = http.createServer(app);
    const port = await listen(server);
    const get = (target: string) =>
      new Promise<{
        status: number;
        headers: http.IncomingHttpHeaders;
        body: Buffer;
      }>((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port: Number(port), path: target, agent })
          .on('response', (r) =>
            binary(r, (_e, body) =>
              resolve({
                status: r.statusCode ?? 0,
                headers: r.headers,
                body,
              })
            )
          )
          .on('error', reject);
      });
    try {
      const first = await get(routePath(PROVIDER, GZIP_SRC));
      expect(first.status).toBe(200);
      expect(Buffer.compare(first.body, BIG_PNG)).toBe(0);
      expect(first.headers['content-length']).not.toBe(
        String(BIG_PNG_GZIP.length)
      );
      expect(first.headers['content-length']).toBeUndefined();
      expect(acceptEncodings).toEqual(['identity']);
      // The same socket answers the next request with its own response.
      const second = await get(routePath(PROVIDER, PIC_SRC));
      expect(second.status).toBe(200);
      expect(second.headers['content-type']).toBe('image/png');
      expect(Buffer.compare(second.body, PNG)).toBe(0);
    } finally {
      agent.destroy();
      await close(server);
    }
  });

  it('answers 502 when the provider refuses the saved key', async () => {
    m.getDetails.mockResolvedValue({
      id: PROVIDER,
      provider_type: 'tandoor',
      is_active: true,
      base_url: providerOrigin,
      app_key: 'stale-token',
    });
    const res = await request(app).get(routePath(PROVIDER, PIC_SRC));
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'upstream_status' });
    expect(providerSeen).toEqual([
      { url: PIC_SRC, authorization: 'Bearer stale-token' },
    ]);
  });

  it('refuses a redirect to another origin without contacting it', async () => {
    const res = await request(app).get(
      routePath(PROVIDER, '/media/recipes/elsewhere.png')
    );
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'redirect_off_host' });
    expect(otherSeen).toEqual([]);
    expect(
      providerSeen.filter((r) => r.url === '/media/recipes/elsewhere.png')
    ).toHaveLength(1);
  });

  it('answers a JSON error, not a picture, when the provider sends HTML', async () => {
    const res = await request(app).get(
      routePath(PROVIDER, '/media/recipes/login.png')
    );
    expect(res.status).toBe(502);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['content-type']).not.toMatch(/^image\//);
    expect(res.headers['cache-control'] ?? '').not.toMatch(/private, max-age/);
    expect(res.headers['content-security-policy']).toBeUndefined();
    expect(res.body).toEqual({ error: 'not_an_image' });
    expect(JSON.stringify(res.body)).not.toContain('sign in');
  });

  it('answers 404 for a provider the person cannot use, without a fetch', async () => {
    const res = await request(app).get(
      routePath('33333333-3333-4333-8333-333333333333', PIC_SRC)
    );
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'provider_not_found' });
    expect(providerSeen).toEqual([]);
  });

  it('downloads the picture into uploads through the same fetch when saving', async () => {
    const entityId = crypto.randomUUID();
    const localized = await localizeImages(
      [routePath(PROVIDER, PIC_SRC)],
      entityId,
      'foods',
      { userId: ACTOR }
    );
    expect(localized).toHaveLength(1);
    const saved = localized![0];
    const prefix = `/uploads/foods/${entityId}/`;
    expect(saved.startsWith(prefix)).toBe(true);
    expect(saved.slice(prefix.length)).toMatch(
      /^pic_[0-9a-f]{8}_[0-9a-f]{12}\.png$/
    );
    const onDisk = path.join(
      uploadsDir,
      'foods',
      entityId,
      path.basename(saved)
    );
    expect(Buffer.compare(fs.readFileSync(onDisk), PNG)).toBe(0);
    expect(providerSeen.filter((r) => r.url === PIC_SRC)).toEqual([
      { url: PIC_SRC, authorization: `Bearer ${TOKEN}` },
    ]);
  });

  it('refuses a path the server did not hand out, without contacting the provider', async () => {
    // Someone who may use the provider picks another file on its host.
    const forged = buildFoodProviderImagePath(
      PROVIDER,
      '/media/files/private.png',
      signProviderImageSrc(PROVIDER, providerOrigin, PIC_SRC)
    );
    const res = await request(app).get(forged);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'invalid_signature' });
    expect(providerSeen).toEqual([]);

    // Saving a food with that path copies nothing into uploads either.
    const entityId = crypto.randomUUID();
    const localized = await localizeImages([forged], entityId, 'foods', {
      userId: ACTOR,
    });
    expect(localized).toBeNull();
    expect(providerSeen).toEqual([]);
    expect(fs.readdirSync(path.join(uploadsDir, 'foods'))).not.toContain(
      entityId
    );
  });

  describe('for a non-admin while private food providers are not allowed', () => {
    beforeEach(() => {
      m.isAdmin.mockResolvedValue(false);
      m.privateFoodProvidersAllowed.mockResolvedValue(false);
    });

    it('refuses the route without contacting the provider', async () => {
      const res = await request(app).get(routePath(PROVIDER, PIC_SRC));
      expect(res.status).toBe(502);
      expect(res.body).toEqual({ error: 'blocked' });
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(providerSeen).toEqual([]);
      expect(m.privateFoodProvidersAllowed).toHaveBeenCalled();
    });

    it('keeps the route path when saving instead of downloading', async () => {
      const proxyPath = routePath(PROVIDER, PIC_SRC);
      const entityId = crypto.randomUUID();
      const localized = await localizeImages([proxyPath], entityId, 'foods', {
        userId: ACTOR,
      });
      expect(localized).toBeNull();
      expect(providerSeen).toEqual([]);
      expect(fs.readdirSync(path.join(uploadsDir, 'foods'))).not.toContain(
        entityId
      );
    });

    it('serves the picture once the admin allows private food providers', async () => {
      m.privateFoodProvidersAllowed.mockResolvedValue(true);
      const res = await request(app)
        .get(routePath(PROVIDER, PIC_SRC))
        .buffer(true)
        .parse(binary);
      expect(res.status).toBe(200);
      expect(Buffer.compare(Buffer.from(res.body), PNG)).toBe(0);
    });
  });
});
