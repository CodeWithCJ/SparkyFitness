import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import express, { type RequestHandler } from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
// @ts-expect-error TS(7016): No declaration file for module 'supertest'.
import request from 'supertest';
import { log } from '../config/logging.js';
import { fakeRateLimitWindowRepository } from './helpers/rateLimitWindowFake.js';
import authService from '../services/authService.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../models/rateLimitWindowRepository.js', async () => ({
  default: (await import('./helpers/rateLimitWindowFake.js'))
    .fakeRateLimitWindowRepository,
}));
vi.mock('../services/authService.js', () => ({
  default: { updateUserProfile: vi.fn() },
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: ((req, _res, next) => {
    req.authenticatedUserId = req.get('x-test-actor') ?? 'owner';
    req.userId = req.get('x-test-profile') ?? req.authenticatedUserId;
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
  fakeRateLimitWindowRepository.reset();
  await fs.rm(avatars, { recursive: true, force: true });
  await fs.mkdir(avatars);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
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
    if (ext === 'gif') {
      expect(metadata.pages).toBe(2);
      expect(metadata.delay).toEqual([200, 200]);
    } else {
      expect([metadata.width, metadata.height]).toEqual([2, 1]);
    }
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
    ['truncated JPEG data', jpeg.subarray(0, -5), 'photo.jpg', 'image/jpeg'],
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

  it('orients a photo and fits the long side within 512 pixels', async () => {
    const photo = await sharp({
      create: { width: 1024, height: 640, channels: 3, background: 'blue' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const res = await upload(photo, 'photo.jpg', 'image/jpeg').expect(200);
    const metadata = await sharp(
      path.join(avatars, path.basename(res.body.avatar_url))
    ).metadata();
    expect([metadata.width, metadata.height]).toEqual([320, 512]);
    expect(metadata.orientation).toBeUndefined();
  });

  it('rejects GIFs with too many frames before encoding', async () => {
    const pixels = Buffer.alloc(61 * 3, Buffer.from([255, 0, 0, 0, 255, 0]));
    const animation = await sharp(pixels, {
      raw: { width: 1, height: 61, channels: 3, pageHeight: 1 },
    })
      .gif({ delay: Array(61).fill(100) })
      .toBuffer();
    expect((await sharp(animation).metadata()).pages).toBe(61);
    const encode = vi.spyOn(sharp.prototype, 'toBuffer');
    await upload(animation, 'photo.gif', 'image/gif').expect(400);
    expect(encode).not.toHaveBeenCalled();
    expect(authService.updateUserProfile).not.toHaveBeenCalled();
    expect(await fs.readdir(avatars)).toEqual([]);
  });

  it('rejects an aggregate GIF pixel limit error without publishing a file', async () => {
    vi.spyOn(sharp.prototype, 'metadata').mockRejectedValueOnce(
      new Error('Input image exceeds pixel limit')
    );
    await upload(gif, 'photo.gif', 'image/gif').expect(400);
    expect(authService.updateUserProfile).not.toHaveBeenCalled();
    expect(await fs.readdir(avatars)).toEqual([]);
  });

  it('counts attempts per signed-in account across profiles and resets after a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 5; i++) {
      await upload(png, 'bad.jpg', 'image/jpeg').expect(400);
    }
    vi.advanceTimersByTime(20_500);
    await upload(png, 'photo.png', 'image/png')
      .set('x-test-profile', 'other')
      .expect(429)
      .expect('Retry-After', '40');
    expect(await fs.readdir(avatars)).toEqual([]);
    expect(authService.updateUserProfile).not.toHaveBeenCalled();
    await upload(png, 'photo.png', 'image/png')
      .set('x-test-actor', 'other')
      .expect(200);
    vi.advanceTimersByTime(39_500);
    await upload(png, 'photo.png', 'image/png').expect(200);
  });

  it('stops before processing when the rate limit cannot be checked', async () => {
    vi.spyOn(fakeRateLimitWindowRepository, 'hit').mockRejectedValueOnce(
      new Error('Counter failed')
    );
    const encode = vi.spyOn(sharp.prototype, 'toBuffer');
    const res = await upload(png, 'photo.png', 'image/png').expect(500);
    expect(res.body).toEqual({ error: 'Unable to process the avatar.' });
    expect(encode).not.toHaveBeenCalled();
    expect(authService.updateUserProfile).not.toHaveBeenCalled();
  });

  it('keeps malformed multipart requests as input errors', async () => {
    await request(app)
      .post(endpoint)
      .set('Content-Type', 'multipart/form-data')
      .send('invalid')
      .expect(400);
    await request(app)
      .post(endpoint)
      .attach('unexpected', png, 'photo.png')
      .expect(400);
    expect(authService.updateUserProfile).not.toHaveBeenCalled();
    expect(await fs.readdir(avatars)).toEqual([]);
  });

  it('refuses other accounts while Sharp is running and releases capacity afterwards', async () => {
    let release!: () => void;
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const metadata = await sharp(gif, { animated: true }).metadata();
    const read = vi
      .spyOn(sharp.prototype, 'metadata')
      .mockImplementationOnce(async () => {
        await resume;
        return metadata;
      });
    const first = upload(gif, 'photo.gif', 'image/gif').expect(200).then();
    try {
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      await upload(png, 'photo.png', 'image/png')
        .set('x-test-actor', 'other')
        .expect(503)
        .expect('Retry-After', '1');
      expect(authService.updateUserProfile).not.toHaveBeenCalled();
      expect(await fs.readdir(avatars)).toEqual([]);
    } finally {
      release();
      await first;
    }
    await upload(png, 'photo.png', 'image/png').expect(200);
  });

  it.each([
    'timeout: 58% complete',
    'unable to allocate memory',
    'unexpected encoder failure',
  ])(
    'logs and sanitizes a processing error (%s) and releases capacity',
    async (message) => {
      vi.spyOn(sharp.prototype, 'toBuffer').mockRejectedValueOnce(
        new Error(message)
      );
      const res = await upload(png, 'photo.png', 'image/png').expect(500);
      expect(res.body).toEqual({ error: 'Unable to process the avatar.' });
      expect(log).toHaveBeenCalledWith(
        'error',
        expect.stringContaining(message),
        expect.any(String)
      );
      expect(authService.updateUserProfile).not.toHaveBeenCalled();
      expect(await fs.readdir(avatars)).toEqual([]);
      await upload(png, 'photo.png', 'image/png').expect(200);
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
    const res = await upload(png, 'photo.png', 'image/png').expect(500);
    expect(res.body).toEqual({ error: 'Unable to process the avatar.' });
    expect(log).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('Update failed'),
      expect.any(String)
    );
    expect(await fs.readdir(avatars)).toEqual([]);
  });
});
