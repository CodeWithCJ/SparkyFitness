/**
 * Social storage. Everything a person does runs through `withClient` /
 * `withTransaction` as that person, so RLS (db/rls_policies.sql) decides what
 * they can see and write. Only settings, moderation and account-wide cleanup
 * use the owner pool.
 */
import { getSystemClient } from '../db/poolManager.js';
import type { DatabaseClient } from '../db/clientScope.js';

export interface PostRow {
  id: string;
  user_id: string;
  client_id: string | null;
  audience: string;
  body: string;
  place_name: string | null;
  place_latitude: number | null;
  place_longitude: number | null;
  is_repost: boolean;
  repost_of: string | null;
  edited_at: Date | null;
  hidden_at: Date | null;
  created_at: Date;
  /** Full-precision creation time, for the next page's cursor. */
  cursor_time: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  like_count: number;
  comment_count: number;
  repost_count: number;
  liked: boolean;
  saved: boolean;
}

export interface PhotoRow {
  id: string;
  post_id: string;
  attachment_id: string | null;
  width: number;
  height: number;
  alt_text: string | null;
}

export interface AttachmentRow {
  id: string;
  post_id: string;
  snapshot: unknown;
}

/** `$1` is always the signed-in person. */
const POST_SELECT = `
  SELECT p.*, p.created_at::text AS cursor_time,
         sp.handle, sp.display_name,
         public.social_avatar_url(p.user_id) AS avatar_url,
         (SELECT COUNT(*)::int FROM public.social_likes l
           WHERE l.post_id = p.id AND l.comment_id IS NULL) AS like_count,
         (SELECT COUNT(*)::int FROM public.social_comments c
           WHERE c.post_id = p.id) AS comment_count,
         (SELECT COUNT(*)::int FROM public.social_posts r
           WHERE r.repost_of = p.id) AS repost_count,
         EXISTS (SELECT 1 FROM public.social_likes l
           WHERE l.post_id = p.id AND l.comment_id IS NULL AND l.user_id = $1) AS liked,
         EXISTS (SELECT 1 FROM public.social_saves s
           WHERE s.post_id = p.id AND s.user_id = $1) AS saved
    FROM public.social_posts p
    JOIN public.social_profiles sp ON sp.user_id = p.user_id`;

export const FEED_SCOPES = [
  'following',
  'everyone',
  'saved',
  'liked',
  'commented',
  'author',
] as const;
export type FeedScope = (typeof FEED_SCOPES)[number];

export interface FeedQuery {
  viewerId: string;
  scope: FeedScope;
  authorId?: string;
  before?: { time: string; id: string };
  limit: number;
}

export async function listPosts(
  db: DatabaseClient,
  { viewerId, scope, authorId, before, limit }: FeedQuery
): Promise<PostRow[]> {
  const values: unknown[] = [viewerId];
  const param = (value: unknown) => `$${values.push(value)}`;
  const where: string[] = [];

  if (scope === 'following') {
    // Your own, people you follow, and people who share with you as family.
    where.push(`(p.user_id = $1
      OR EXISTS (SELECT 1 FROM public.social_follows f
                  WHERE f.follower_id = $1 AND f.followee_id = p.user_id
                    AND f.status = 'accepted')
      OR (p.audience = 'family' AND public.social_has_family_grant(p.user_id)))`);
  } else if (scope === 'everyone') {
    const onlyPublic = 'public';
    where.push(`p.audience = '${onlyPublic}'`);
  } else if (scope === 'saved') {
    where.push(`EXISTS (SELECT 1 FROM public.social_saves s
                  WHERE s.post_id = p.id AND s.user_id = $1)`);
  } else if (scope === 'liked') {
    where.push(`EXISTS (SELECT 1 FROM public.social_likes l
                  WHERE l.post_id = p.id AND l.comment_id IS NULL
                    AND l.user_id = $1)`);
  } else if (scope === 'commented') {
    where.push(`EXISTS (SELECT 1 FROM public.social_comments c
                  WHERE c.post_id = p.id AND c.user_id = $1)`);
  } else {
    where.push(`p.user_id = ${param(authorId)}`);
  }
  if (scope === 'following' || scope === 'everyone') {
    where.push(`NOT EXISTS (SELECT 1 FROM public.social_blocks b
      WHERE b.user_id = $1 AND b.target_id = p.user_id AND b.kind = 'mute')`);
  }
  if (before) {
    where.push(
      `(p.created_at, p.id) < (${param(before.time)}::timestamptz, ${param(before.id)}::uuid)`
    );
  }

  const { rows } = await db.query<PostRow>(
    `${POST_SELECT}
      WHERE ${where.join(' AND ')}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ${param(limit)}`,
    values
  );
  return rows;
}

export async function getPostsByIds(
  db: DatabaseClient,
  viewerId: string,
  ids: string[]
): Promise<PostRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<PostRow>(
    `${POST_SELECT} WHERE p.id = ANY($2::uuid[])`,
    [viewerId, ids]
  );
  return rows;
}

export async function getPhotos(
  db: DatabaseClient,
  postIds: string[]
): Promise<PhotoRow[]> {
  const { rows } = await db.query<PhotoRow>(
    `SELECT id, post_id, attachment_id, width, height, alt_text
       FROM public.social_post_photos
      WHERE post_id = ANY($1::uuid[])
      ORDER BY post_id, position`,
    [postIds]
  );
  return rows;
}

export async function getAttachments(
  db: DatabaseClient,
  postIds: string[]
): Promise<AttachmentRow[]> {
  const { rows } = await db.query<AttachmentRow>(
    `SELECT id, post_id, snapshot
       FROM public.social_post_attachments
      WHERE post_id = ANY($1::uuid[])
      ORDER BY post_id, position`,
    [postIds]
  );
  return rows;
}

export interface NotificationInput {
  userId: string;
  actorId: string;
  type: string;
  postId?: string | null;
  commentId?: string | null;
}

/**
 * Tells one person about one action, replacing an earlier telling of the same
 * thing so a like, unlike, like does not pile up. Nothing for your own action
 * or across a block.
 */
export async function notify(
  db: DatabaseClient,
  { userId, actorId, type, postId = null, commentId = null }: NotificationInput
): Promise<void> {
  if (userId === actorId) return;
  const values = [userId, actorId, type, postId, commentId];
  await db.query(
    `DELETE FROM public.social_notifications
      WHERE user_id = $1 AND actor_id = $2 AND type = $3
        AND post_id IS NOT DISTINCT FROM $4::uuid
        AND comment_id IS NOT DISTINCT FROM $5::uuid`,
    values
  );
  await db.query(
    `INSERT INTO public.social_notifications (user_id, actor_id, type, post_id, comment_id)
     SELECT $1::uuid, $2::uuid, $3, $4::uuid, $5::uuid
      WHERE NOT public.social_is_blocked($1::uuid)`,
    values
  );
}

export interface SocialSettings {
  enable_social: boolean;
  blocked_words: string;
  report_contact: string;
}

export async function getSettings(): Promise<SocialSettings> {
  const client = await getSystemClient();
  try {
    const { rows } = await client.query(
      `SELECT enable_social, social_blocked_words, social_report_contact
         FROM public.global_settings WHERE id = 1`
    );
    return {
      // Fails closed: a missing row turns Social off.
      enable_social: rows[0]?.enable_social === true,
      blocked_words: rows[0]?.social_blocked_words ?? '',
      report_contact: rows[0]?.social_report_contact ?? '',
    };
  } finally {
    client.release();
  }
}

export async function saveSettings(settings: SocialSettings): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE public.global_settings
          SET enable_social = $1, social_blocked_words = $2, social_report_contact = $3
        WHERE id = 1`,
      [settings.enable_social, settings.blocked_words, settings.report_contact]
    );
  } finally {
    client.release();
  }
}

/** The ids of a person's posts, for removing their photo folders. */
/**
 * A per-person lock held to the end of the transaction. Writes take it shared;
 * leaving Social and deleting the account take it exclusive, so nothing new is
 * written while a person's data is being removed.
 */
export async function lockSocialUser(
  db: Pick<DatabaseClient, 'query'>,
  userId: string,
  mode: 'shared' | 'exclusive'
): Promise<void> {
  const lock =
    mode === 'shared'
      ? 'pg_advisory_xact_lock_shared'
      : 'pg_advisory_xact_lock';
  await db.query(`SELECT ${lock}(hashtextextended($1, 0))`, [
    `social:${userId}`,
  ]);
}

export async function listPostIdsOfUser(
  db: Pick<DatabaseClient, 'query'>,
  userId: string
): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM public.social_posts WHERE user_id = $1',
    [userId]
  );
  return rows.map((row) => row.id);
}

/** Which of these posts still exist, whoever owns them. */
export async function listExistingPostIds(
  postIds: string[]
): Promise<Set<string>> {
  const client = await getSystemClient();
  try {
    const { rows } = await client.query(
      'SELECT id FROM public.social_posts WHERE id = ANY($1::uuid[])',
      [postIds]
    );
    return new Set(rows.map((row: { id: string }) => row.id));
  } finally {
    client.release();
  }
}

/**
 * Everything a person has in Social, when they leave. Owner pool: their
 * comments and likes on posts they can no longer see must go too. Blocks stay,
 * so leaving and rejoining does not undo them.
 */
/** Returns the ids of the deleted posts, whose photo folders remain. */
export async function deleteSocialData(userId: string): Promise<string[]> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    await lockSocialUser(client, userId, 'exclusive');
    const postIds = await listPostIdsOfUser(client, userId);
    for (const sql of [
      'DELETE FROM public.social_posts WHERE user_id = $1',
      'DELETE FROM public.social_comments WHERE user_id = $1',
      'DELETE FROM public.social_likes WHERE user_id = $1',
      'DELETE FROM public.social_saves WHERE user_id = $1',
      'DELETE FROM public.social_follows WHERE follower_id = $1 OR followee_id = $1',
      'DELETE FROM public.social_notifications WHERE user_id = $1 OR actor_id = $1',
      'DELETE FROM public.social_profiles WHERE user_id = $1',
    ]) {
      await client.query(sql, [userId]);
    }
    await client.query('COMMIT');
    return postIds;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
