import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express, { type RequestHandler } from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
// @ts-expect-error TS(7016): No declaration file for module 'supertest'.
import request from 'supertest';
import authService from '../services/authService.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../services/authService.js', () => ({
  default: { updateUserProfile: vi.fn() },
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: ((req, _res, next) => {
    Object.assign(req, { userId: 'owner' });
    next();
  }) satisfies RequestHandler,
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const uploads = await fs.mkdtemp(path.join(os.tmpdir(), 'sparky-avatars-'));
vi.stubEnv('SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY', uploads);
const { default: userProfileRoutes } =
  await import('../routes/auth/userProfileRoutes.js');
vi.unstubAllEnvs();

const app = express();
app.use('/api/identity', userProfileRoutes);
app.use(errorHandler);
const endpoint = '/api/identity/profiles/avatar';
const avatars = path.join(uploads, 'avatars');
const png = await sharp({
  create: { width: 2, height: 1, channels: 3, background: 'red' },
})
  .png()
  .toBuffer();
const jpeg = await sharp(png)
  .jpeg()
  .withExif({ IFD0: { Artist: 'Example' } })
  .toBuffer();
const gif = await sharp(Buffer.from([255, 0, 0, 0, 255, 0]), {
  raw: { width: 1, height: 2, channels: 3, pageHeight: 1 },
})
  .gif({ delay: [200, 200] })
  .toBuffer();

beforeEach(async () => {
  vi.clearAllMocks();
  await fs.rm(avatars, { recursive: true, force: true });
  await fs.mkdir(avatars);
});

afterAll(async () => {
  await fs.rm(uploads, { recursive: true, force: true });
});

function upload(buffer: Buffer, filename: string, contentType: string) {
  return request(app)
    .post(endpoint)
    .attach('avatar', buffer, { filename, contentType });
}

describe('profile avatar uploads', () => {
  it.each([
    ['photo.PNG', png, 'image/png', 'png'],
    ['photo.jpeg', jpeg, 'image/jpeg', 'jpg'],
    ['photo.jpg', jpeg, 'image/jpg', 'jpg'],
    ['photo.gif', gif, 'image/gif', 'gif'],
  ] as const)('stores and serves %s', async (name, bytes, mime, ext) => {
    const res = await upload(bytes, name, mime).expect(200);
    const url: string = res.body.avatar_url;
    expect(url).toMatch(/^\/uploads\/avatars\/[0-9a-f-]{36}\.(png|jpg|gif)$/);
    expect(path.extname(url)).toBe(`.${ext}`);
    expect(authService.updateUserProfile).toHaveBeenCalledWith('owner', {
      avatar_url: url,
    });
    const filename = path.basename(url);
    expect(await fs.readdir(avatars)).toEqual([filename]);
    const stored = await fs.readFile(path.join(avatars, filename));
    const metadata = await sharp(stored).metadata();
    const format = ext === 'jpg' ? 'jpeg' : ext;
    expect(metadata.format).toBe(format);
    expect(metadata.exif).toBeUndefined();
    if (ext === 'gif') expect(metadata.pages).toBe(2);
    await request(app)
      .get(`${endpoint}/${filename}`)
      .expect(200)
      .expect('Content-Type', `image/${format}`)
      .expect('X-Content-Type-Options', 'nosniff')
      .expect('Content-Disposition', 'attachment');
  });

  it.each([
    ['invalid extension', png, 'photo.pngx', 'image/png'],
    ['invalid media type', png, 'photo.png', 'image/pngx'],
    ['mismatched extension', png, 'photo.jpg', 'image/png'],
    ['mismatched media type', png, 'photo.png', 'image/jpeg'],
    ['mismatched content', png, 'photo.jpg', 'image/jpeg'],
    ['plain text', Buffer.from('not an image'), 'photo.png', 'image/png'],
    ['truncated image', png.subarray(0, 16), 'photo.png', 'image/png'],
  ] as const)(
    'rejects %s before changing the profile or publishing a file',
    async (_, bytes, name, mime) => {
      await upload(bytes, name, mime).expect(400);
      expect(authService.updateUserProfile).not.toHaveBeenCalled();
      expect(await fs.readdir(uploads, { recursive: true })).toEqual([
        'avatars',
      ]);
    }
  );

  it('accepts exactly 5 MB and publishes only the re-encoded pixels', async () => {
    const fullSize = Buffer.alloc(5 * 1024 * 1024);
    png.copy(fullSize);
    const res = await upload(fullSize, 'photo.png', 'image/png').expect(200);
    const stored = await fs.stat(
      path.join(avatars, path.basename(res.body.avatar_url))
    );
    expect(stored.size).toBeLessThan(fullSize.length);
  });

  it('rejects an oversized file without storing anything', async () => {
    await upload(
      Buffer.alloc(5 * 1024 * 1024 + 1),
      'photo.png',
      'image/png'
    ).expect(413);
    expect(authService.updateUserProfile).not.toHaveBeenCalled();
    expect(await fs.readdir(uploads, { recursive: true })).toEqual(['avatars']);
  });

  it('removes the new image if saving the profile fails', async () => {
    vi.mocked(authService.updateUserProfile).mockRejectedValueOnce(
      new Error('Update failed')
    );
    await upload(png, 'photo.png', 'image/png').expect(500);
    expect(await fs.readdir(avatars)).toEqual([]);
  });
});
