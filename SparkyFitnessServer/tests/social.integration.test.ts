/**
 * Social against a real database: who can see and do what. Runs when the
 * database in ../.env is reachable (like rlsPermissionMatrix), and only adds
 * and removes its own users.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createSocialPostBodySchema,
  type CreateSocialPostBody,
} from '@workspace/shared';
import { endPool, getClient, getSystemClient } from '../db/poolManager.js';
import * as interactions from '../services/social/interactionService.js';
import * as people from '../services/social/peopleService.js';
import * as posts from '../services/social/postService.js';
import { UPLOADS_BASE_DIR } from '../utils/uploadsPath.js';

async function databaseReachable(): Promise<boolean> {
  if (
    !process.env.SPARKY_FITNESS_APP_DB_USER ||
    !process.env.SPARKY_FITNESS_DB_HOST
  ) {
    return false;
  }
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await databaseReachable();

describe.skipIf(!RUN)('Social', () => {
  const [author, follower, pending, family, stranger, blocked] = Array.from(
    { length: 6 },
    () => randomUUID()
  ) as [string, string, string, string, string, string];
  const everyone = [author, follower, pending, family, stranger, blocked];
  const handle = (id: string) => `t_${id.slice(0, 8)}`;
  const ids: Record<string, string> = {};

  const system = async (sql: string, values: unknown[] = []) => {
    const client = await getSystemClient();
    try {
      return await client.query(sql, values);
    } finally {
      client.release();
    }
  };

  const post = (body: Record<string, unknown>, files: Buffer[] = []) =>
    posts.createPost(
      author,
      createSocialPostBodySchema.parse(body) as CreateSocialPostBody,
      files
    );

  const visibleTo = async (viewer: string) => {
    const page = await posts.listFeed(viewer, 'author', undefined, author);
    return page.items.map((item) => item.body).sort();
  };

  beforeAll(async () => {
    for (const id of everyone) {
      await system(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `social-${id}@example.test`]
      );
      await people.saveProfile(
        id,
        { handle: handle(id), display_name: handle(id) },
        { join: true }
      );
    }
    await system(
      `INSERT INTO public.family_access
         (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
       VALUES ($1, $2, $3, '{"can_view_social": true}'::jsonb, true, 'active')`,
      [author, family, `social-${family}@example.test`]
    );
    await people.follow(follower, author);
    await people.acceptFollow(author, follower);
    await people.follow(pending, author);
    await people.follow(blocked, author);
    await people.acceptFollow(author, blocked);
    for (const audience of ['public', 'followers', 'family', 'private']) {
      const { post: created } = await post({ audience, body: audience });
      ids[audience] = created.id;
    }
    await people.block(author, blocked, 'block');
  }, 30000);

  afterAll(async () => {
    for (const id of everyone) await people.leaveSocial(id);
    await system('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      everyone,
    ]);
    await endPool();
  });

  it('shows each audience to exactly the right people', async () => {
    expect(await visibleTo(author)).toEqual([
      'family',
      'followers',
      'private',
      'public',
    ]);
    expect(await visibleTo(follower)).toEqual(['followers', 'public']);
    expect(await visibleTo(pending)).toEqual(['public']);
    expect(await visibleTo(family)).toEqual(['family', 'public']);
    expect(await visibleTo(stranger)).toEqual(['public']);
    expect(await visibleTo(blocked)).toEqual([]);
  });

  it('ignores a family permission that is not true', async () => {
    await system(
      `INSERT INTO public.family_access
         (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
       VALUES ($1, $2, $3, '{"can_view_social": "oops"}'::jsonb, true, 'active')`,
      [stranger, follower, `social-${follower}@example.test`]
    );
    const { post: created } = await posts.createPost(
      stranger,
      createSocialPostBodySchema.parse({ audience: 'family', body: 'mine' }),
      []
    );
    const page = await posts.listFeed(follower, 'author', undefined, stranger);
    expect(page.items).toHaveLength(0);
    await posts.deletePost(stranger, created.id);
  });

  it('gives a family grant no access to anything but those posts', async () => {
    const client = await getClient(family, family);
    try {
      const { rows } = await client.query(
        `SELECT public.has_diary_read_access($1) AS diary,
                public.has_profile_read_access($1) AS profile`,
        [author]
      );
      expect(rows[0]).toEqual({ diary: false, profile: false });
    } finally {
      client.release();
    }
  });

  it('refuses likes and comments on a post the person cannot see', async () => {
    await expect(
      interactions.setPostLike(stranger, ids.followers!, true)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      interactions.addComment(blocked, ids.public!, { body: 'hi' })
    ).rejects.toMatchObject({ status: 404 });
  });

  it('counts one like and one notification however often it is sent', async () => {
    await interactions.setPostLike(follower, ids.public!, true);
    await interactions.setPostLike(follower, ids.public!, true);
    expect((await posts.getPost(author, ids.public!)).like_count).toBe(1);
    const notes = await people.listNotifications(author, undefined);
    expect(notes.items.filter((n) => n.type === 'post_like')).toHaveLength(1);
  });

  it('keeps replies one level deep and lets the post author delete', async () => {
    const top = await interactions.addComment(follower, ids.public!, {
      body: 'nice',
    });
    const reply = await interactions.addComment(stranger, ids.public!, {
      body: 'agreed',
      parent_id: top.id,
    });
    const deeper = await interactions.addComment(author, ids.public!, {
      body: 'thanks',
      parent_id: reply.id,
    });
    expect(deeper.parent_id).toBe(top.id);
    await expect(
      interactions.deleteComment(stranger, top.id)
    ).rejects.toMatchObject({ status: 404 });
    await interactions.deleteComment(author, top.id);
    const left = await interactions.listComments(author, ids.public!);
    expect(left.items).toEqual([]);
  });

  it('only re-shares Everyone posts, and hides an original from outsiders', async () => {
    await expect(
      posts.createPost(
        follower,
        createSocialPostBodySchema.parse({
          audience: 'public',
          repost_of: ids.followers,
        }),
        []
      )
    ).rejects.toMatchObject({ code: 'SOCIAL_CANNOT_REPOST' });
    const { post: own } = await post({
      audience: 'public',
      body: 'again',
      repost_of: ids.followers,
    });
    expect((await posts.getPost(follower, own.id)).original?.body).toBe(
      'followers'
    );
    expect((await posts.getPost(stranger, own.id)).original).toBeNull();
    await posts.deletePost(author, own.id);
  });

  it('does not post twice for one client_id', async () => {
    const client_id = randomUUID();
    const first = await post({ audience: 'private', body: 'once', client_id });
    const again = await post({ audience: 'private', body: 'once', client_id });
    expect(again.created).toBe(false);
    expect(again.post.id).toBe(first.post.id);
    await posts.deletePost(author, first.post.id);
  });

  it("refuses to attach someone else's diary entry", async () => {
    const entry = await system(
      `INSERT INTO public.food_entries
         (user_id, meal_type_id, food_name, quantity, unit, serving_size, calories, protein, entry_date)
       VALUES ($1, (SELECT id FROM public.meal_types WHERE user_id IS NULL LIMIT 1),
               'Oats', 80, 'g', 40, 150, 5, '2026-12-20') RETURNING id`,
      [author]
    );
    const request = {
      audience: 'public',
      attachments: [{ kind: 'food', food_entry_id: entry.rows[0].id }],
    };
    await expect(
      posts.createPost(follower, createSocialPostBodySchema.parse(request), [])
    ).rejects.toMatchObject({ status: 404 });

    const { post: shared } = await post(request);
    expect(shared.attachments[0]?.snapshot).toMatchObject({
      name: 'Oats',
      nutrition: { calories: 300, protein: 10 },
    });
    await people.saveProfile(
      stranger,
      {
        handle: handle(stranger),
        display_name: handle(stranger),
        hide_nutrition: true,
      },
      { join: false }
    );
    const seen = await posts.getPost(stranger, shared.id);
    expect(seen.attachments[0]?.snapshot).not.toHaveProperty('nutrition');
    await posts.deletePost(author, shared.id);
  });

  it('builds a workout card, trimming the route and hiding what is off', async () => {
    const entry = await system(
      `INSERT INTO public.exercise_entries
         (user_id, exercise_name, entry_date, duration_minutes, calories_burned, distance, avg_heart_rate)
       VALUES ($1, 'Run', '2026-12-20', 30, 300, 5, 150) RETURNING id`,
      [author]
    );
    const entryId = entry.rows[0].id as string;
    // About 2.2 km due north, a point every 22 m.
    const points = Array.from({ length: 101 }, (_, i) => ({
      t: new Date(2026, 11, 20, 8, 0, i).toISOString(),
      lat: 40 + i * 0.0002,
      lon: -75,
    }));
    await system(
      `INSERT INTO public.exercise_entry_gps_points (user_id, exercise_entry_id, entry_date, points)
       VALUES ($1, $2, '2026-12-20', $3::jsonb)`,
      [author, entryId, JSON.stringify(points)]
    );
    const { post: shared } = await post({
      audience: 'public',
      attachments: [
        { kind: 'workout', exercise_entry_id: entryId, show_route: true },
      ],
    });
    const snapshot = shared.attachments[0]!.snapshot;
    if (snapshot.kind !== 'workout') throw new Error('not a workout');
    expect(snapshot).toMatchObject({ distance_km: 5, duration_minutes: 30 });
    expect(snapshot).not.toHaveProperty('calories');
    expect(snapshot).not.toHaveProperty('avg_heart_rate');
    expect(snapshot.route![0]!.lat).toBeGreaterThan(40.0017);
    expect(snapshot.route!.at(-1)!.lat).toBeLessThan(40.0183);
    await posts.deletePost(author, shared.id);
  });

  it('re-encodes photos, strips metadata and guards the file', async () => {
    const original = await sharp({
      create: { width: 40, height: 30, channels: 3, background: '#336699' },
    })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'secret place' } })
      .toBuffer();
    const { post: created } = await post(
      { audience: 'followers', photo_alt_texts: ['a square'] },
      [original]
    );
    const photo = created.photos[0]!;
    expect(photo.alt_text).toBe('a square');
    const file = await posts.getPhotoFile(follower, photo.id, false);
    expect((await sharp(file!).metadata()).exif).toBeUndefined();
    expect(await posts.getPhotoFile(stranger, photo.id, false)).toBeNull();
    await posts.deletePost(author, created.id);
    expect(existsSync(file!)).toBe(false);
  });

  it("removes a diary card's copied picture with the card", async () => {
    const folder = `foods/social-test-${randomUUID()}`;
    const directory = path.join(UPLOADS_BASE_DIR, folder);
    await mkdir(directory, { recursive: true });
    try {
      await sharp({
        create: { width: 20, height: 20, channels: 3, background: '#993333' },
      })
        .png()
        .toFile(path.join(directory, 'a.png'));
      const entry = await system(
        `INSERT INTO public.food_entries
           (user_id, meal_type_id, food_name, quantity, unit, serving_size, entry_date, images)
         VALUES ($1, (SELECT id FROM public.meal_types WHERE user_id IS NULL LIMIT 1),
                 'Soup', 1, 'g', 1, '2026-12-20', $2::jsonb) RETURNING id`,
        [author, JSON.stringify([`/uploads/${folder}/a.png`])]
      );
      const { post: created } = await post({
        audience: 'public',
        attachments: [
          { kind: 'food', food_entry_id: entry.rows[0].id, show_photo: true },
        ],
      });
      const photoId = created.photos[0]!.id;
      const file = await posts.getPhotoFile(follower, photoId, false);
      // The card is all this post has, so it cannot be removed on its own.
      await expect(
        posts.updatePost(author, created.id, {
          remove_attachment_ids: [created.attachments[0]!.id],
        })
      ).rejects.toMatchObject({ status: 400 });
      expect(existsSync(file!)).toBe(true);
      const updated = await posts.updatePost(author, created.id, {
        body: 'Soup',
        remove_attachment_ids: [created.attachments[0]!.id],
      });
      expect(updated.photos).toHaveLength(0);
      expect(await posts.getPhotoFile(follower, photoId, false)).toBeNull();
      expect(existsSync(file!)).toBe(false);
      await posts.deletePost(author, created.id);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('lets only moderation hide a post, and keeps it hidden', async () => {
    await system(
      'UPDATE public.social_posts SET hidden_at = now() WHERE id = $1',
      [ids.public]
    );
    expect(await visibleTo(stranger)).toEqual([]);
    const client = await getClient(author, author);
    try {
      await expect(
        client.query(
          'UPDATE public.social_posts SET hidden_at = NULL WHERE id = $1',
          [ids.public]
        )
      ).rejects.toThrow(/moderation/);
    } finally {
      client.release();
    }
  });

  it('marks only the notifications it is given', async () => {
    const unread = async () =>
      (await people.listNotifications(author, undefined)).items.filter(
        (item) => !item.read
      );
    // Two of its own, so it does not rely on the tests before it.
    const { post: target } = await post({
      body: 'for notifications',
      audience: 'public',
    });
    await interactions.setPostLike(follower, target.id, true);
    await interactions.addComment(follower, target.id, { body: 'nice' });
    const before = await unread();
    expect(before.length).toBeGreaterThan(1);
    await people.markNotificationsRead(author, [before[0]!.id]);
    expect(await unread()).toHaveLength(before.length - 1);
  });

  it('removes everything when a person leaves, even while they post', async () => {
    const id = stranger;
    const writing = posts.createPost(
      id,
      createSocialPostBodySchema.parse({
        body: 'last words',
        audience: 'public',
      }) as CreateSocialPostBody,
      []
    );
    const [, left] = await Promise.allSettled([
      writing,
      people.leaveSocial(id),
    ]);
    expect(left.status).toBe('fulfilled');
    const remaining = await system(
      'SELECT 1 FROM public.social_posts WHERE user_id = $1',
      [id]
    );
    expect(remaining.rows).toHaveLength(0);
  });
});
