import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016
import request from 'supertest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestApp, uploadsRoot } from './helpers/createTestApp.js';

const app = createTestApp();
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function seed(relativePath: string) {
  const absolute = path.join(uploadsRoot, relativePath);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, PNG);
}

beforeAll(async () => {
  await seed('Pregnancy/user-1/preg-1/w12-1700000000000.png');
  await seed('pregnancy/user-1/preg-1/w12-1700000000000.png');
  await seed('check-in/user-1/2026-01-01/front.png');
  // Exercise images also have a fallback route. Only the static mounts serve avatars.
  await seed('avatars/user-1.png');
});

describe('public uploads static mounts', () => {
  it.each([
    '/uploads/pregnancy/user-1/preg-1/w12-1700000000000.png',
    '/api/uploads/pregnancy/user-1/preg-1/w12-1700000000000.png',
  ])('denies unauthenticated pregnancy bump photos via %s', async (url) => {
    const res = await request(app).get(url);
    expect(res.status).toBe(404);
  });

  it.each([
    '/uploads/check-in/user-1/2026-01-01/front.png',
    '/api/uploads/check-in/user-1/2026-01-01/front.png',
  ])('denies unauthenticated check-in photos via %s', async (url) => {
    const res = await request(app).get(url);
    expect(res.status).toBe(404);
  });

  it.each([
    '/uploads/symptoms/user-1/photo.png',
    '/api/uploads/symptoms/user-1/photo.png',
    '/uploads/journal/user-1/photo.png',
    '/api/uploads/journal/user-1/photo.png',
  ])(
    'denies unauthenticated symptom and journal pictures via %s',
    async (url) => {
      await seed(decodeURIComponent(url).replace(/^\/(api\/)?uploads\//, ''));
      const res = await request(app).get(url);
      expect(res.status).toBe(404);
    }
  );

  it.each([
    '/uploads/journal./user-1/photo.png',
    '/api/uploads/journal./user-1/photo.png',
    '/uploads/journal%20/user-1/photo.png',
    '/api/uploads/journal%20/user-1/photo.png',
  ])(
    'denies trailing-dot and trailing-space journal paths via %s',
    async (url) => {
      await seed('journal/user-1/photo.png');
      await seed(decodeURIComponent(url).replace(/^\/(api\/)?uploads\//, ''));
      const res = await request(app).get(url);
      expect(res.status).toBe(404);
    }
  );

  it('denies a case-variant path (Express routing is case-insensitive)', async () => {
    const res = await request(app).get(
      '/uploads/Pregnancy/user-1/preg-1/w12-1700000000000.png'
    );
    expect(res.status).toBe(404);
  });

  // These URLs do not begin with a protected prefix, but serve-static decodes
  // and normalizes them into one. The guard must therefore test the resolved
  // path, not the literal URL.
  it.each([
    '/uploads/exercises/..%2fpregnancy/user-1/preg-1/w12-1700000000000.png',
    '/api/uploads/exercises/..%2fpregnancy/user-1/preg-1/w12-1700000000000.png',
    '/uploads/exercises/..%2fcheck-in/user-1/2026-01-01/front.png',
    '/api/uploads/exercises/..%2fcheck-in/user-1/2026-01-01/front.png',
  ])(
    'denies an encoded traversal into a sensitive subtree via %s',
    async (url) => {
      const res = await request(app).get(url);
      expect(res.status).toBe(404);
    }
  );

  // A restore stages the archive's uploads, and keeps the previous ones,
  // under _staging, so every sensitive subtree has a copy there.
  it.each([
    '/uploads/_staging/pre-restore-20261101_033336/pregnancy-ab12cd34/user-1/w12.png',
    '/api/uploads/_staging/restore-0123456789ab/check-in/user-1/front.png',
    '/uploads/exercises/..%2f_staging/request-1/part.png',
  ])('denies restore and request staging via %s', async (url) => {
    await seed(
      decodeURIComponent(url)
        .replace(/^\/(api\/)?uploads\//, '')
        .replace('exercises/../', '')
    );
    const res = await request(app).get(url);
    expect(res.status).toBe(404);
  });

  it.each(['/uploads', '/api/uploads'])(
    'still serves genuinely public uploads under %s',
    async (prefix) => {
      const res = await request(app).get(prefix + '/avatars/user-1.png');
      expect(res.body).toEqual(PNG);
      expect(res.status).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    }
  );
});
