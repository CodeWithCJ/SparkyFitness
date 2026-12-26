/**
 * Social against a real database: who can see and do what. Runs when the
 * database in ../.env is reachable (like rlsPermissionMatrix), and only adds
 * and removes its own users.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createSocialPostBodySchema,
  updateSocialPostBodySchema,
  type CreateSocialPostBody,
  type UpdateSocialPostInput,
} from '@workspace/shared';
import { endPool, getClient, getSystemClient } from '../db/poolManager.js';
import rateLimitWindowRepository from '../models/rateLimitWindowRepository.js';
import { PARENT_PERMISSIONS } from '../services/childAccountService.js';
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

  const edit = (
    id: string,
    changes: UpdateSocialPostInput,
    files: Buffer[] = []
  ) =>
    posts.updatePost(
      author,
      id,
      updateSocialPostBodySchema.parse(changes),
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

  it("lists what the reader liked and commented on, and nobody else's", async () => {
    const list = async (
      viewer: string,
      scope: 'liked' | 'commented',
      of?: string
    ) =>
      (await posts.listFeed(viewer, scope, undefined, of)).items.map(
        (item) => item.id
      );
    const { post: created } = await post({ audience: 'public', body: 'lists' });
    await interactions.setPostLike(stranger, created.id, true);
    const first = await interactions.addComment(stranger, created.id, {
      body: 'one',
    });
    await interactions.addComment(stranger, created.id, { body: 'two' });

    expect(await list(stranger, 'liked')).toEqual([created.id]);
    expect(await list(stranger, 'commented')).toEqual([created.id]);
    // Someone else's id does not open their list.
    expect(await list(family, 'liked', stranger)).toEqual([]);
    expect(await list(family, 'commented', stranger)).toEqual([]);

    // A like on a comment is not a like on the post.
    await interactions.setCommentLike(family, first.id, true);
    expect(await list(family, 'liked')).toEqual([]);

    await interactions.setPostLike(stranger, created.id, false);
    expect(await list(stranger, 'liked')).toEqual([]);

    // A post the reader may no longer see leaves the list.
    await edit(created.id, { audience: 'private' });
    expect(await list(stranger, 'commented')).toEqual([]);
    await posts.deletePost(author, created.id);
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

  it('applies blocked words to what a diary card shows', async () => {
    const entry = await system(
      `INSERT INTO public.exercise_entries
         (user_id, exercise_name, entry_date, duration_minutes, calories_burned, notes)
       VALUES ($1, 'Run', '2026-12-20', 30, 300, 'a zzbadword note') RETURNING id`,
      [author]
    );
    const card = (show_notes: boolean) => ({
      kind: 'workout' as const,
      exercise_entry_id: entry.rows[0].id as string,
      show_notes,
    });
    const before = await system(
      'SELECT social_blocked_words FROM public.global_settings WHERE id = 1'
    );
    await system(
      `UPDATE public.global_settings SET social_blocked_words = 'zzbadword'
        WHERE id = 1`
    );
    try {
      await expect(
        post({ audience: 'private', attachments: [card(true)] })
      ).rejects.toMatchObject({ code: 'SOCIAL_BLOCKED_WORD' });
      // Words the card does not show are not published, so not checked.
      const { post: created } = await post({
        audience: 'private',
        attachments: [card(false)],
      });
      await expect(
        edit(created.id, { attachments: [card(true)] })
      ).rejects.toMatchObject({ code: 'SOCIAL_BLOCKED_WORD' });
      await posts.deletePost(author, created.id);
    } finally {
      await system(
        'UPDATE public.global_settings SET social_blocked_words = $1 WHERE id = 1',
        [before.rows[0].social_blocked_words]
      );
    }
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
        edit(created.id, {
          remove_attachment_ids: [created.attachments[0]!.id],
        })
      ).rejects.toMatchObject({ status: 400 });
      expect(existsSync(file!)).toBe(true);
      const { post: updated } = await edit(created.id, {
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

  it('still posts when the diary picture cannot be copied, and says so', async () => {
    const entry = randomUUID();
    await system(
      `INSERT INTO public.food_entries
         (id, user_id, meal_type_id, food_name, quantity, unit, serving_size, entry_date, images)
       VALUES ($1, $2, (SELECT id FROM public.meal_types WHERE user_id IS NULL LIMIT 1),
               'Toast', 1, 'g', 1, '2026-03-01', $3::jsonb)`,
      [entry, author, JSON.stringify(['https://localhost/toast.jpg'])]
    );
    const card = { kind: 'food', food_entry_id: entry };
    const missing = await post({ audience: 'private', attachments: [card] });
    expect(missing.pictureMissing).toBe(true);
    expect(missing.post.photos).toEqual([]);
    const without = await post({
      audience: 'private',
      attachments: [{ ...card, show_photo: false }],
    });
    expect(without.pictureMissing).toBe(false);
  });

  it('adds, describes and removes photos and cards in an edit', async () => {
    const picture = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#339933' },
    })
      .png()
      .toBuffer();
    const { post: created } = await post(
      { audience: 'public', body: 'run', photo_alt_texts: ['first'] },
      [picture]
    );
    const [first] = created.photos;
    const firstFile = await posts.getPhotoFile(author, first!.id, false);
    const change = {
      expected_edited_at: null,
      photo_alt_texts: ['second'],
      attachments: [{ kind: 'day' as const, date: '2026-03-01' }],
    };
    const { post: added } = await edit(created.id, change, [picture]);
    expect(added.photos.map((photo) => photo.alt_text)).toEqual([
      'first',
      'second',
    ]);
    expect(added.attachments).toHaveLength(1);
    // Sent again after a lost answer: refused, and nothing is added twice.
    await expect(edit(created.id, change, [picture])).rejects.toMatchObject({
      code: 'SOCIAL_POST_CHANGED',
    });
    const folder = path.dirname(firstFile!);
    expect(await readdir(folder)).toHaveLength(4);

    const { post: changed } = await edit(created.id, {
      expected_edited_at: new Date(added.edited_at!).toISOString(),
      remove_photo_ids: [first!.id],
      photo_alt_changes: [{ id: added.photos[1]!.id, alt_text: 'better' }],
      remove_attachment_ids: [added.attachments[0]!.id],
    });
    expect(changed.photos.map((photo) => photo.alt_text)).toEqual(['better']);
    expect(changed.attachments).toEqual([]);
    expect(existsSync(firstFile!)).toBe(false);

    await expect(
      edit(
        created.id,
        {},
        Array.from({ length: 10 }, () => picture)
      )
    ).rejects.toMatchObject({ code: 'SOCIAL_TOO_MANY' });
    expect(await readdir(folder)).toHaveLength(2);
    // Someone else's post, and a photo of another post, are out of reach.
    await expect(
      posts.updatePost(
        stranger,
        created.id,
        updateSocialPostBodySchema.parse({ body: 'mine' }),
        [picture]
      )
    ).rejects.toMatchObject({ status: 404 });
    await posts.deletePost(author, created.id);
  });

  it('tells people mentioned in an edit, once', async () => {
    const mentions = async (userId: string, id: string) =>
      (await people.listNotifications(userId, undefined)).items.filter(
        (item) => item.type === 'mention' && item.post_id === id
      ).length;
    const stored = `@${handle(stranger).replace('_', '\\_')}`;
    const { post: created } = await post({ audience: 'public', body: 'run' });
    await edit(created.id, { body: `run ${stored}` });
    await edit(created.id, { body: `ran ${stored}` });
    expect(await mentions(stranger, created.id)).toBe(1);

    const comment = await interactions.addComment(follower, created.id, {
      body: 'nice',
    });
    await interactions.updateComment(
      follower,
      comment.id,
      `nice @${handle(family)} @${handle(author)}`
    );
    expect(await mentions(family, created.id)).toBe(1);
    // The author already heard about this comment.
    expect(await mentions(author, created.id)).toBe(0);
    await posts.deletePost(author, created.id);
  });

  it('limits edits, so they cannot be used to flood people', async () => {
    const comment = await interactions.addComment(pending, ids.public!, {
      body: 'hi',
    });
    for (let sent = 0; sent < 120; sent++) {
      await rateLimitWindowRepository.hit(`social-edit|${pending}`, 3_600_000);
    }
    await expect(
      interactions.updateComment(pending, comment.id, `@${handle(stranger)}`)
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      posts.updatePost(
        pending,
        ids.public!,
        updateSocialPostBodySchema.parse({ body: 'x' })
      )
    ).rejects.toMatchObject({ status: 429 });
    await interactions.deleteComment(pending, comment.id);
  });

  it('keeps a child account to family, and shows that to a parent', async () => {
    const child = stranger;
    const parent = pending;
    await system(
      `INSERT INTO public.child_accounts (child_user_id, ends_at, dob_editable_until)
       VALUES ($1, now() + interval '1 year', now())`,
      [child]
    );
    await system(
      `INSERT INTO public.child_account_parents
         (child_user_id, parent_user_id, parent_email, status)
       VALUES ($1, $2, $3, 'active')`,
      [child, parent, `social-${parent}@example.test`]
    );
    await system(
      `INSERT INTO public.family_access
         (owner_user_id, family_user_id, family_email, access_permissions,
          is_active, status, is_parent_link)
       VALUES ($1, $2, $3, $4, true, 'active', true)`,
      [child, parent, `social-${parent}@example.test`, PARENT_PERMISSIONS]
    );
    const write = (audience: string) =>
      posts.createPost(
        child,
        createSocialPostBodySchema.parse({
          audience,
          body: audience,
        }) as CreateSocialPostBody,
        []
      );
    await expect(write('public')).rejects.toMatchObject({ status: 403 });
    await write('family');
    // A link made by a server older than Social has no key for it.
    await system(
      `UPDATE public.family_access
          SET access_permissions = access_permissions - 'can_view_social'
        WHERE owner_user_id = $1`,
      [child]
    );
    const seen = async (viewer: string) =>
      (await posts.listFeed(viewer, 'author', undefined, child)).items.map(
        (item) => item.body
      );
    expect(await seen(parent)).toEqual(['family']);
    expect(await seen(follower)).toEqual([]);

    // The link the other way is for the food and exercise libraries, not the
    // parent's posts.
    await system(
      `INSERT INTO public.family_access
         (owner_user_id, family_user_id, family_email, access_permissions,
          is_active, status, is_parent_link)
       VALUES ($1, $2, $3, '{}'::jsonb, true, 'active', true)`,
      [parent, child, `social-${child}@example.test`]
    );
    const { post: parents } = await posts.createPost(
      parent,
      createSocialPostBodySchema.parse({
        audience: 'family',
        body: 'parent only',
      }) as CreateSocialPostBody,
      []
    );
    expect(
      (await posts.listFeed(child, 'author', undefined, parent)).items
    ).toEqual([]);
    await posts.deletePost(parent, parents.id);

    // The author cannot open the child's profile, so the like is not counted
    // as unread: the list leaves it out and nothing could mark it read.
    const unread = async () =>
      (await people.getStatus(author)).unread_notifications;
    const before = await unread();
    await interactions.setPostLike(child, ids.public!, true);
    expect(await unread()).toBe(before);
    await interactions.setPostLike(child, ids.public!, false);

    await system('DELETE FROM public.child_accounts WHERE child_user_id = $1', [
      child,
    ]);
  });

  it('does not let a mute get past a block', async () => {
    await people.block(family, follower, 'mute');
    expect(await people.getProfile(family, handle(follower))).toBeTruthy();
    await people.block(follower, family, 'block');
    await expect(
      people.getProfile(family, handle(follower))
    ).rejects.toMatchObject({ status: 404 });
    await people.unblock(follower, family, 'block');
    await people.unblock(family, follower, 'mute');
  });

  it('keeps everything written on a reported post', async () => {
    const tail = 'the last words';
    const { post: reported } = await post({
      audience: 'public',
      body: `${'a '.repeat(400)}${tail}`,
      place: { name: 'A named place' },
    });
    await system(
      `INSERT INTO public.social_post_attachments (post_id, kind, snapshot)
       VALUES ($1, 'workout', $2)`,
      [
        reported.id,
        {
          version: 1,
          kind: 'workout',
          name: 'Morning run',
          notes: 'words in the notes',
          exercises: [{ name: 'Running' }],
        },
      ]
    );
    await system(
      `INSERT INTO public.social_post_attachments (post_id, position, kind, snapshot)
       VALUES ($1, 1, 'meal', $2)`,
      [
        reported.id,
        {
          version: 1,
          kind: 'meal',
          date: '2026-12-20',
          name: 'Lunch',
          items: [{ name: 'Rice', quantity: 1, unit: 'heaped ladle' }],
        },
      ]
    );
    await people.report(follower, { post_id: reported.id, reason: 'other' });
    const { rows } = await system(
      'SELECT content_excerpt FROM public.social_reports WHERE post_id = $1',
      [reported.id]
    );
    for (const words of [
      tail,
      'A named place',
      'Morning run',
      'Running',
      'words in the notes',
      'heaped ladle',
    ]) {
      expect(rows[0].content_excerpt).toContain(words);
    }
    await posts.deletePost(author, reported.id);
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
