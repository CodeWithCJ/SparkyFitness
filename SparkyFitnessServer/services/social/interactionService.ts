/** Comments, likes and saved posts. */
import { SocialError } from './socialError.js';
import type {
  SocialComment,
  SocialCommentBody,
  SocialPage,
} from '@workspace/shared';
import type { DatabaseClient } from '../../db/clientScope.js';
import * as socialRepository from '../../models/socialRepository.js';
import {
  assertAllowedText,
  asUser,
  asWriter,
  rateLimit,
  requireViewer,
  toPerson,
} from './common.js';
import { notifyMentioned } from './postService.js';
import { notFound } from './socialError.js';

interface CommentRow {
  id: string;
  post_id: string;
  parent_id: string | null;
  user_id: string;
  body: string;
  created_at: Date;
  edited_at: Date | null;
  hidden_at: Date | null;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  like_count: number;
  liked: boolean;
}

/** A thread this long shows its first comments; nobody pages through more. */
const MAX_COMMENTS = 500;

async function readComments(
  db: DatabaseClient,
  userId: string,
  postId: string,
  commentId?: string
): Promise<SocialComment[]> {
  const { rows } = await db.query<CommentRow>(
    `SELECT c.*, sp.handle, sp.display_name,
            public.social_avatar_url(c.user_id) AS avatar_url,
            (SELECT COUNT(*)::int FROM public.social_likes l
              WHERE l.comment_id = c.id) AS like_count,
            EXISTS (SELECT 1 FROM public.social_likes l
              WHERE l.comment_id = c.id AND l.user_id = $1) AS liked
       FROM public.social_comments c
       JOIN public.social_profiles sp ON sp.user_id = c.user_id
      WHERE c.post_id = $2 AND ($3::uuid IS NULL OR c.id = $3)
      ORDER BY c.created_at, c.id
      LIMIT ${MAX_COMMENTS}`,
    [userId, postId, commentId ?? null]
  );
  return rows.map((row) => ({
    id: row.id,
    post_id: row.post_id,
    parent_id: row.parent_id,
    author: toPerson(row),
    body: row.body,
    created_at: row.created_at.toISOString(),
    edited_at: row.edited_at?.toISOString() ?? null,
    like_count: row.like_count,
    liked: row.liked,
    is_yours: row.user_id === userId,
    hidden: row.hidden_at !== null,
  }));
}

/** The post's author, or 404 when the reader may not see the post. */
async function postAuthor(db: DatabaseClient, postId: string): Promise<string> {
  const { rows } = await db.query<{ user_id: string }>(
    'SELECT user_id FROM public.social_posts WHERE id = $1',
    [postId]
  );
  if (!rows[0]) throw notFound('Post');
  return rows[0].user_id;
}

export function listComments(
  userId: string,
  postId: string
): Promise<SocialPage<SocialComment>> {
  return asUser(userId, async (db) => {
    await requireViewer(db, userId);
    await postAuthor(db, postId);
    return {
      items: await readComments(db, userId, postId),
      next_cursor: null,
    };
  });
}

export async function addComment(
  userId: string,
  postId: string,
  input: SocialCommentBody
): Promise<SocialComment> {
  await assertAllowedText(input.body);
  await rateLimit('comment', userId);
  return asWriter(userId, async (db) => {
    const viewer = await requireViewer(db, userId);
    const authorId = await postAuthor(db, postId);
    // Only family sees a child's profile, so anyone else could not read the
    // comment on their own post.
    if (viewer.is_child && authorId !== userId) {
      const grant = await db.query(
        `SELECT 1 FROM public.family_access
          WHERE owner_user_id = $1 AND family_user_id = $2 AND is_active
            AND (access_end_date IS NULL OR access_end_date > now())
            AND (is_parent_link
                 OR access_permissions ->> 'can_view_social' = 'true')`,
        [userId, authorId]
      );
      if (grant.rows.length === 0) {
        throw new SocialError(
          403,
          'SOCIAL_CHILD_AUDIENCE',
          'Child accounts can comment on family posts only'
        );
      }
    }
    // The thread reads at most this many, so a later one would never show.
    // One comment at a time per post, so two cannot take the last place.
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('social_thread:' || $1, 0))",
      [postId]
    );
    // A repeat of a comment already stored is still answered.
    const thread = await db.query<{ total: number; repeat: boolean }>(
      `SELECT public.social_comment_total($1) AS total,
              EXISTS (SELECT 1 FROM public.social_comments
                       WHERE post_id = $1 AND user_id = $2
                         AND client_id = $3) AS repeat`,
      [postId, userId, input.client_id ?? null]
    );
    const { total = 0, repeat = false } = thread.rows[0] ?? {};
    if (total >= MAX_COMMENTS && !repeat) {
      throw new SocialError(
        409,
        'SOCIAL_THREAD_FULL',
        'This post has reached its comment limit'
      );
    }
    let parent: { id: string; user_id: string } | undefined;
    if (input.parent_id) {
      // One level of replies: answering a reply joins its thread.
      const found = await db.query<{ id: string; user_id: string }>(
        `SELECT COALESCE(c.parent_id, c.id) AS id, c.user_id
           FROM public.social_comments c WHERE c.id = $1 AND c.post_id = $2`,
        [input.parent_id, postId]
      );
      parent = found.rows[0];
      if (!parent) throw notFound('Comment');
    }
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO public.social_comments (post_id, user_id, parent_id, client_id, body)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, client_id) WHERE client_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [postId, userId, parent?.id ?? null, input.client_id ?? null, input.body]
    );
    let commentId = inserted.rows[0]?.id;
    if (commentId) {
      const told = new Set<string>([userId]);
      const tell = async (target: string, type: string) => {
        if (told.has(target)) return;
        told.add(target);
        await socialRepository.notify(db, {
          userId: target,
          actorId: userId,
          type,
          postId,
          commentId,
        });
      };
      if (parent) await tell(parent.user_id, 'reply');
      await tell(authorId, 'comment');
      await notifyMentioned(db, userId, input.body, { postId, commentId });
    } else {
      const repeated = await db.query<{ id: string }>(
        `SELECT id FROM public.social_comments
          WHERE user_id = $1 AND client_id = $2 AND post_id = $3`,
        [userId, input.client_id, postId]
      );
      commentId = repeated.rows[0]?.id;
    }
    if (!commentId) throw notFound('Comment');
    const [comment] = await readComments(db, userId, postId, commentId);
    if (!comment) throw notFound('Comment');
    return comment;
  });
}

export async function updateComment(
  userId: string,
  commentId: string,
  body: string
): Promise<SocialComment> {
  await assertAllowedText(body);
  await rateLimit('edit', userId);
  return asWriter(userId, async (db) => {
    await requireViewer(db, userId);
    const updated = await db.query<{ post_id: string }>(
      `UPDATE public.social_comments SET body = $3, edited_at = now()
        WHERE id = $1 AND user_id = $2 RETURNING post_id`,
      [commentId, userId, body]
    );
    const postId = updated.rows[0]?.post_id;
    if (!postId) throw notFound('Comment');
    await notifyMentioned(db, userId, body, { postId, commentId });
    const [comment] = await readComments(db, userId, postId, commentId);
    if (!comment) throw notFound('Comment');
    return comment;
  });
}

/** By its writer, or by the author of the post it is on (RLS decides). */
export async function deleteComment(
  userId: string,
  commentId: string
): Promise<void> {
  const deleted = await asUser(userId, (db) =>
    db.query('DELETE FROM public.social_comments WHERE id = $1 RETURNING id', [
      commentId,
    ])
  );
  if (deleted.rows.length === 0) throw notFound('Comment');
}

export function setPostLike(
  userId: string,
  postId: string,
  liked: boolean
): Promise<void> {
  return asWriter(userId, async (db) => {
    await requireViewer(db, userId);
    if (!liked) {
      await db.query(
        `DELETE FROM public.social_likes
          WHERE post_id = $1 AND user_id = $2 AND comment_id IS NULL`,
        [postId, userId]
      );
      await db.query(
        `DELETE FROM public.social_notifications
          WHERE actor_id = $1 AND post_id = $2 AND type = 'post_like'`,
        [userId, postId]
      );
      return;
    }
    const authorId = await postAuthor(db, postId);
    const inserted = await db.query(
      `INSERT INTO public.social_likes (user_id, post_id) VALUES ($1, $2)
       ON CONFLICT (post_id, user_id) WHERE comment_id IS NULL DO NOTHING
       RETURNING id`,
      [userId, postId]
    );
    if (inserted.rows.length > 0) {
      await socialRepository.notify(db, {
        userId: authorId,
        actorId: userId,
        type: 'post_like',
        postId,
      });
    }
  });
}

export function setCommentLike(
  userId: string,
  commentId: string,
  liked: boolean
): Promise<void> {
  return asWriter(userId, async (db) => {
    await requireViewer(db, userId);
    if (!liked) {
      await db.query(
        'DELETE FROM public.social_likes WHERE comment_id = $1 AND user_id = $2',
        [commentId, userId]
      );
      await db.query(
        `DELETE FROM public.social_notifications
          WHERE actor_id = $1 AND comment_id = $2 AND type = 'comment_like'`,
        [userId, commentId]
      );
      return;
    }
    const found = await db.query<{ post_id: string; user_id: string }>(
      'SELECT post_id, user_id FROM public.social_comments WHERE id = $1',
      [commentId]
    );
    const comment = found.rows[0];
    if (!comment) throw notFound('Comment');
    const inserted = await db.query(
      `INSERT INTO public.social_likes (user_id, post_id, comment_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (comment_id, user_id) WHERE comment_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [userId, comment.post_id, commentId]
    );
    if (inserted.rows.length > 0) {
      await socialRepository.notify(db, {
        userId: comment.user_id,
        actorId: userId,
        type: 'comment_like',
        postId: comment.post_id,
        commentId,
      });
    }
  });
}

export function setSaved(
  userId: string,
  postId: string,
  saved: boolean
): Promise<void> {
  return asWriter(userId, async (db) => {
    await requireViewer(db, userId);
    if (saved) {
      await postAuthor(db, postId);
      await db.query(
        `INSERT INTO public.social_saves (user_id, post_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [userId, postId]
      );
    } else {
      await db.query(
        'DELETE FROM public.social_saves WHERE user_id = $1 AND post_id = $2',
        [userId, postId]
      );
    }
  });
}
