/** Social's guards that need no database. */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  extractMentions,
  linkMentions,
  matchTypedEmoji,
  openTrigger,
  searchEmoji,
  SOCIAL_ROUTE_MAX_POINTS,
  trimRouteEnds,
} from '@workspace/shared';
import { decodeCursor, encodeCursor } from '../services/social/common.js';
import { readDiaryPicture } from '../services/social/photoService.js';
import { UPLOADS_BASE_DIR } from '../utils/uploadsPath.js';

const fetchImageBytes = vi.hoisted(() => vi.fn());
vi.mock('../utils/imageDownloader.js', () => ({ fetchImageBytes }));

const owner = { folder: 'food_entries', id: 'social-guard-entry' } as const;
const ownPicture = path.join(
  UPLOADS_BASE_DIR,
  owner.folder,
  owner.id,
  'own.txt'
);
const private_ = path.join(UPLOADS_BASE_DIR, 'social-guard-private.txt');
const picture = path.join(UPLOADS_BASE_DIR, 'foods', 'social-guard.txt');

beforeAll(async () => {
  await fsp.mkdir(path.dirname(picture), { recursive: true });
  await fsp.writeFile(private_, 'private');
  await fsp.writeFile(picture, 'food');
  await fsp.mkdir(path.dirname(ownPicture), { recursive: true });
  await fsp.writeFile(ownPicture, 'own');
});
afterAll(async () => {
  await fsp.rm(private_, { force: true });
  await fsp.rm(picture, { force: true });
  await fsp.rm(path.dirname(ownPicture), { recursive: true, force: true });
});

describe('readDiaryPicture', () => {
  it('reads a picture in the food folder', async () => {
    expect(
      String(await readDiaryPicture(['/uploads/foods/social-guard.txt'], owner))
    ).toBe('food');
  });

  it("reads the entry's own picture, and no other entry's", async () => {
    const stored = ['/uploads/food_entries/social-guard-entry/own.txt'];
    expect(String(await readDiaryPicture(stored, owner))).toBe('own');
    expect(
      await readDiaryPicture(stored, { ...owner, id: 'another' })
    ).toBeNull();
  });

  it('downloads a picture kept on another site', async () => {
    fetchImageBytes.mockResolvedValueOnce(Buffer.from('remote'));
    const stored = ['https://images.example.test/a.jpg'];
    expect(String(await readDiaryPicture(stored, owner))).toBe('remote');
    fetchImageBytes.mockRejectedValueOnce(new Error('gone'));
    expect(await readDiaryPicture(stored, owner)).toBeNull();
  });

  it.each([
    '/uploads/food_entries/social-guard-entry/../../social-guard-private.txt',
    '/uploads/foods/../social-guard-private.txt',
    '/uploads/meals/..\\social-guard-private.txt',
    '/uploads/check-in/a.jpg',
    'file:///etc/hosts',
  ])('refuses %s', async (stored) => {
    expect(await readDiaryPicture([stored], owner)).toBeNull();
  });
});

describe('mentions', () => {
  it('reads handles as typed and as the rich text editor stores them', () => {
    expect(
      extractMentions('hi @Alex, @run\\_club (@sam_1) @alex a@mail.com @ab')
    ).toEqual(['alex', 'run_club', 'sam_1']);
  });

  it('leaves code, links and web addresses alone', () => {
    const text =
      '`@code` [see @label](https://x.test) https://x.test/@path @real';
    expect(extractMentions(text)).toEqual(['real']);
    expect(linkMentions(text)).toBe(
      text.replace('@real', '[@real](/social/u/real)')
    );
  });

  it('links a handle with underscores without turning it italic', () => {
    expect(linkMentions('@_Foo_')).toBe('[@\\_Foo\\_](/social/u/_foo_)');
  });

  it('stays fast on hostile text', () => {
    const started = Date.now();
    for (const piece of ['[', '```a', '@\\_', '[a](', '`']) {
      linkMentions(piece.repeat(5000 / piece.length));
    }
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('emoji typing', () => {
  it.each([
    ['nice :)', '🙂', 5],
    [':D', '😄', 0],
    ['go :fire:', '🔥', 3],
    ['well :p ', '😛', 5],
  ])('reads %s', (before, emoji, start) => {
    expect(matchTypedEmoji(before)).toMatchObject({ emoji, start });
  });

  it.each(['http://', 'at 10:)', 'ratio 3:Day', ':nosuchname:', 'a:fire:'])(
    'leaves %s alone',
    (before) => expect(matchTypedEmoji(before)).toBeNull()
  );

  it('offers people after @ and emoji after a colon', () => {
    expect(openTrigger('with @al')).toEqual({
      kind: 'mention',
      query: 'al',
      start: 5,
    });
    expect(openTrigger('@')).toMatchObject({ kind: 'mention', query: '' });
    expect(openTrigger('so :fi')).toMatchObject({ kind: 'emoji', query: 'fi' });
    expect(openTrigger('me@mail')).toBeNull();
    expect(openTrigger('at 10:30')).toBeNull();
    expect(searchEmoji('fir', 5)[0]?.emoji).toBe('🔥');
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

describe('mention scanning', () => {
  it('still leaves links alone and stays quick on a run of brackets', () => {
    expect(linkMentions('[see @sam_lee](/x) @sam_lee')).toBe(
      '[see @sam_lee](/x) [@sam\\_lee](/social/u/sam_lee)'
    );
    const started = Date.now();
    extractMentions('\\['.repeat(2500));
    extractMentions('[]('.repeat(1600));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('mentions in code', () => {
  it('leaves tilde fences and indented code alone', () => {
    for (const code of ['~~~\n@alex\n~~~', 'hi\n\n    @alex', '    @alex']) {
      expect(extractMentions(code)).toEqual([]);
      expect(linkMentions(code)).toBe(code);
    }
    expect(extractMentions('hi @alex')).toEqual(['alex']);
  });
});
