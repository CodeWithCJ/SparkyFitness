/** Social's guards that need no database. */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { trimRouteEnds, SOCIAL_ROUTE_MAX_POINTS } from '@workspace/shared';
import { decodeCursor, encodeCursor } from '../services/social/common.js';
import { readDiaryPicture } from '../services/social/photoService.js';
import { UPLOADS_BASE_DIR } from '../utils/uploadsPath.js';

const private_ = path.join(UPLOADS_BASE_DIR, 'social-guard-private.txt');
const picture = path.join(UPLOADS_BASE_DIR, 'foods', 'social-guard.txt');

beforeAll(async () => {
  await fsp.mkdir(path.dirname(picture), { recursive: true });
  await fsp.writeFile(private_, 'private');
  await fsp.writeFile(picture, 'food');
});
afterAll(async () => {
  await fsp.rm(private_, { force: true });
  await fsp.rm(picture, { force: true });
});

describe('readDiaryPicture', () => {
  it('reads a picture in the food folder', async () => {
    expect(
      String(await readDiaryPicture(['/uploads/foods/social-guard.txt']))
    ).toBe('food');
  });

  it.each([
    '/uploads/foods/../social-guard-private.txt',
    '/uploads/meals/..\\social-guard-private.txt',
    '/uploads/check-in/a.jpg',
    'https://example.test/a.jpg',
  ])('refuses %s', async (stored) => {
    expect(await readDiaryPicture([stored])).toBeNull();
  });
});

describe('trimRouteEnds', () => {
  // About 56 metres per step along the equator.
  const at = (step: number) => ({ lat: 0, lon: step * 0.0005 });

  it('never joins the two sides of a return through the start', () => {
    const out = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const back = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
    const west = [-1, -2, -3, -4, -5, -6, -7, -8];
    const finish = [-8, -8, -8, -8, -8, -8].map((lon, i) => ({
      lat: (i + 1) * 0.0005,
      lon: lon * 0.0005,
    }));
    const route = trimRouteEnds([
      ...[...out, ...back, ...west].map(at),
      ...finish,
    ]);
    expect(route.length).toBeGreaterThan(1);
    expect(new Set(route.map((p) => Math.sign(p.lon))).size).toBe(1);
  });

  it('stays within the point limit and keeps both ends', () => {
    const route = trimRouteEnds(
      Array.from({ length: 408 }, (_, i) => at(i)),
      200
    );
    expect(route).toHaveLength(SOCIAL_ROUTE_MAX_POINTS);
    expect(route[0]).toEqual(at(4));
    expect(route.at(-1)).toEqual(at(403));
  });
});

describe('decodeCursor', () => {
  const id = '11111111-2222-3333-4444-555555555555';

  it('keeps the timestamp as written', () => {
    const time = '2026-02-03 04:05:06.123456+00';
    expect(decodeCursor(encodeCursor(time, id))).toEqual({ time, id });
  });

  it.each([
    ['2026-99-99 00:00:00+00', id],
    ['2026-02-30 00:00:00+00', id],
    ['2026-02-03 25:00:00+00', id],
    ['2026-02-03 04:05:06+00', '11111111-------------------------222'],
  ])('refuses %s %s', (time, key) => {
    expect(() => decodeCursor(encodeCursor(time, key))).toThrow(
      'Invalid cursor'
    );
  });
});
