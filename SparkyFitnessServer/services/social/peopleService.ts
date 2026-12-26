/** Joining, profiles, follows, blocks, notifications and reports. */
import type {
  SocialAttachmentSnapshot,
  SocialFollowState,
  SocialNotification,
  SocialOwnProfile,
  SocialPage,
  SocialPerson,
  SocialProfile,
  SocialProfileBody,
  SocialReportBody,
  SocialStatus,
} from '@workspace/shared';
import type { DatabaseClient } from '../../db/clientScope.js';
import * as socialRepository from '../../models/socialRepository.js';
import { isUniqueViolationOn } from '../../utils/uniqueViolation.js';
import {
  assertAllowedText,
  asUser,
  asWriter,
  decodeCursor,
  encodeCursor,
  findViewer,
  rateLimit,
  requireViewer,
  toPerson,
} from './common.js';
import { removePostPhotos } from './photoService.js';
import { notFound, SocialError } from './socialError.js';

interface ProfileRow {
  user_id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  default_audience: SocialOwnProfile['default_audience'];
  open_follow: boolean;
  hide_nutrition: boolean;
  follower_count: number;
  following_count: number;
  post_count: number;
  following: SocialFollowState;
  follows_you: boolean;
}

async function readProfile(
  db: DatabaseClient,
  viewerId: string,
  where: { userId: string } | { handle: string }
): Promise<ProfileRow | null> {
  const byId = 'userId' in where;
  const { rows } = await db.query<ProfileRow>(
    `SELECT sp.user_id, sp.handle, sp.display_name, sp.bio,
            sp.default_audience, sp.open_follow, sp.hide_nutrition,
            public.social_avatar_url(sp.user_id) AS avatar_url,
            COALESCE(c.follower_count, 0) AS follower_count,
            COALESCE(c.following_count, 0) AS following_count,
            (SELECT COUNT(*)::int FROM public.social_posts p
              WHERE p.user_id = sp.user_id) AS post_count,
            COALESCE((SELECT f.status FROM public.social_follows f
              WHERE f.follower_id = $1 AND f.followee_id = sp.user_id), 'none') AS following,
            EXISTS (SELECT 1 FROM public.social_follows f
              WHERE f.follower_id = sp.user_id AND f.followee_id = $1
                AND f.status = 'accepted') AS follows_you
       FROM public.social_profiles sp
       LEFT JOIN LATERAL public.social_follow_counts(sp.user_id) c ON TRUE
      WHERE ${byId ? 'sp.user_id = $2::uuid' : 'sp.handle = $2'}`,
    [viewerId, byId ? where.userId : where.handle.toLowerCase()]
  );
  return rows[0] ?? null;
}

const publicProfile = (row: ProfileRow, viewerId: string): SocialProfile => ({
  ...toPerson(row),
  bio: row.bio,
  follower_count: row.follower_count,
  following_count: row.following_count,
  post_count: row.post_count,
  following: row.following,
  follows_you: row.follows_you,
  is_you: row.user_id === viewerId,
});

const ownProfile = (row: ProfileRow): SocialOwnProfile => ({
  ...publicProfile(row, row.user_id),
  default_audience: row.default_audience,
  open_follow: row.open_follow,
  hide_nutrition: row.hide_nutrition,
});

/** A notification counts only while its post is still visible to the reader. */
// The actor's profile can be hidden from the reader (a child who is not family):
// the list leaves such a row out, so the unread count must too.
const VISIBLE_NOTIFICATION = `(n.post_id IS NULL OR public.can_view_social_post(n.post_id))
  AND EXISTS (SELECT 1 FROM public.social_profiles a WHERE a.user_id = n.actor_id)
  AND NOT public.social_is_blocked(n.actor_id)
  AND NOT EXISTS (SELECT 1 FROM public.social_blocks b
    WHERE b.user_id = $1 AND b.target_id = n.actor_id AND b.kind = 'mute')`;

export async function getStatus(userId: string): Promise<SocialStatus> {
  const settings = await socialRepository.getSettings();
  const base: SocialStatus = {
    enabled: settings.enable_social,
    report_contact: settings.report_contact,
    profile: null,
    is_child: false,
    unread_notifications: 0,
    pending_requests: 0,
  };
  if (!settings.enable_social) return base;
  return asUser(userId, async (db) => {
    const child = await db.query<{ child: boolean }>(
      'SELECT public.social_is_child($1) AS child',
      [userId]
    );
    base.is_child = child.rows[0]?.child === true;
    const profile = await readProfile(db, userId, { userId });
    if (!profile) return base;
    const counts = await db.query<{ unread: number; requests: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM public.social_notifications n
           WHERE n.user_id = $1 AND n.read_at IS NULL AND ${VISIBLE_NOTIFICATION}) AS unread,
         (SELECT COUNT(*)::int FROM public.social_follows f
           WHERE f.followee_id = $1 AND f.status = 'pending') AS requests`,
      [userId]
    );
    return {
      ...base,
      profile: ownProfile(profile),
      unread_notifications: counts.rows[0]?.unread ?? 0,
      pending_requests: counts.rows[0]?.requests ?? 0,
    };
  });
}

const handleTaken = () =>
  new SocialError(409, 'SOCIAL_HANDLE_TAKEN', 'That handle is taken');

/** Joins Social, or updates the profile of someone who already has. */
export async function saveProfile(
  userId: string,
  input: SocialProfileBody,
  { join }: { join: boolean }
): Promise<SocialOwnProfile> {
  await assertAllowedText(
    input.handle.replace(/_/g, ' '),
    input.display_name,
    input.bio
  );
  const values = [
    userId,
    input.handle,
    input.display_name,
    input.bio ?? null,
    input.default_audience ?? null,
    input.open_follow ?? null,
    input.hide_nutrition ?? null,
  ];
  try {
    return await asUser(userId, async (db) => {
      if (join) {
        await db.query(
          `INSERT INTO public.social_profiles
             (user_id, handle, display_name, bio, default_audience, open_follow, hide_nutrition)
           VALUES ($1, $2, $3, $4,
             COALESCE($5, CASE WHEN public.social_is_child($1) THEN 'family' ELSE 'followers' END),
             COALESCE($6, FALSE), COALESCE($7, FALSE))
           ON CONFLICT (user_id) DO NOTHING`,
          values
        );
      }
      const updated = await db.query(
        `UPDATE public.social_profiles
            SET handle = $2, display_name = $3, bio = $4,
                default_audience = COALESCE($5, default_audience),
                open_follow = COALESCE($6, open_follow),
                hide_nutrition = COALESCE($7, hide_nutrition),
                updated_at = now()
          WHERE user_id = $1 RETURNING user_id`,
        values
      );
      if (updated.rows.length === 0) await requireViewer(db, userId);
      const profile = await readProfile(db, userId, { userId });
      if (!profile) throw notFound('Profile');
      return ownProfile(profile);
    });
  } catch (error) {
    if (isUniqueViolationOn(error, 'uq_social_profiles_handle')) {
      throw handleTaken();
    }
    throw error;
  }
}

export async function leaveSocial(userId: string): Promise<void> {
  await removePostPhotos(await socialRepository.deleteSocialData(userId));
}

export function getProfile(
  userId: string,
  handle: string
): Promise<SocialProfile> {
  return asUser(userId, async (db) => {
    await requireViewer(db, userId);
    const row = await readProfile(db, userId, { handle });
    if (!row) throw notFound('Person');
    return publicProfile(row, userId);
  });
}

type PersonRow = SocialPerson & {
  following: SocialFollowState;
};

const PERSON_COLUMNS = `sp.user_id, sp.handle, sp.display_name,
  public.social_avatar_url(sp.user_id) AS avatar_url,
  COALESCE((SELECT f.status FROM public.social_follows f
    WHERE f.follower_id = $1 AND f.followee_id = sp.user_id), 'none') AS following`;

export type PeopleList =
  'search' | 'followers' | 'following' | 'requests' | 'blocked' | 'muted';

const PEOPLE_FILTER: Record<PeopleList, string> = {
  search: `sp.user_id <> $1 AND NOT public.social_is_blocked(sp.user_id)
    AND (sp.handle ILIKE $2 OR sp.display_name ILIKE $2)`,
  followers: `EXISTS (SELECT 1 FROM public.social_follows f
    WHERE f.followee_id = $1 AND f.follower_id = sp.user_id AND f.status = 'accepted')`,
  following: `EXISTS (SELECT 1 FROM public.social_follows f
    WHERE f.follower_id = $1 AND f.followee_id = sp.user_id)`,
  requests: `EXISTS (SELECT 1 FROM public.social_follows f
    WHERE f.followee_id = $1 AND f.follower_id = sp.user_id AND f.status = 'pending')`,
  blocked: `EXISTS (SELECT 1 FROM public.social_blocks b
    WHERE b.user_id = $1 AND b.target_id = sp.user_id AND b.kind = 'block')`,
  muted: `EXISTS (SELECT 1 FROM public.social_blocks b
    WHERE b.user_id = $1 AND b.target_id = sp.user_id AND b.kind = 'mute')`,
};

export function listPeople(
  userId: string,
  list: PeopleList,
  search = ''
): Promise<PersonRow[]> {
  return asUser(userId, async (db) => {
    await requireViewer(db, userId);
    const term = search
      .trim()
      .replace(/^@/, '')
      .replace(/[\\%_]/g, '\\$&');
    const { rows } = await db.query<PersonRow>(
      `SELECT ${PERSON_COLUMNS} FROM public.social_profiles sp
        WHERE ${PEOPLE_FILTER[list]}
        ORDER BY lower(sp.display_name), sp.handle
        LIMIT ${list === 'search' ? 20 : 500}`,
      list === 'search' ? [userId, `%${term}%`] : [userId]
    );
    return rows;
  });
}

export async function follow(
  userId: string,
  targetId: string
): Promise<{ following: SocialFollowState }> {
  await rateLimit('follow', userId);
  return asWriter(
    userId,
    async (db) => {
      const viewer = await requireViewer(db, userId);
      const target = await readProfile(db, userId, { userId: targetId });
      if (!target || targetId === userId) throw notFound('Person');
      const child = await db.query<{ child: boolean }>(
        'SELECT public.social_is_child($1) AS child',
        [targetId]
      );
      if (viewer.is_child || child.rows[0]?.child) {
        throw new SocialError(
          403,
          'SOCIAL_CHILD_FOLLOW',
          'Child accounts do not have followers'
        );
      }
      if (target.following !== 'none') return { following: target.following };
      const status = target.open_follow ? 'accepted' : 'pending';
      const inserted = await db.query(
        `INSERT INTO public.social_follows (follower_id, followee_id, status, accepted_at)
       VALUES ($1, $2, $3, CASE WHEN $3 = 'accepted' THEN now() END)
       ON CONFLICT DO NOTHING RETURNING status`,
        [userId, targetId, status]
      );
      if (inserted.rows.length > 0) {
        await socialRepository.notify(db, {
          userId: targetId,
          actorId: userId,
          type: status === 'accepted' ? 'follow' : 'follow_request',
        });
      }
      return { following: status };
    },
    [targetId]
  );
}

/** Removes a follow in one direction: unfollow, withdraw, decline or remove. */
async function removeFollow(
  db: DatabaseClient,
  followerId: string,
  followeeId: string
): Promise<void> {
  await db.query(
    'DELETE FROM public.social_follows WHERE follower_id = $1 AND followee_id = $2',
    [followerId, followeeId]
  );
  await db.query(
    `DELETE FROM public.social_notifications
      WHERE type IN ('follow', 'follow_request')
        AND actor_id = $1 AND user_id = $2`,
    [followerId, followeeId]
  );
}

export const unfollow = (userId: string, targetId: string) =>
  asUser(userId, (db) => removeFollow(db, userId, targetId));

export const removeFollower = (userId: string, followerId: string) =>
  asUser(userId, (db) => removeFollow(db, followerId, userId));

export function acceptFollow(
  userId: string,
  followerId: string
): Promise<void> {
  return asWriter(userId, async (db) => {
    await requireViewer(db, userId);
    const updated = await db.query(
      `UPDATE public.social_follows SET status = 'accepted', accepted_at = now()
        WHERE follower_id = $1 AND followee_id = $2 AND status = 'pending'
        RETURNING follower_id`,
      [followerId, userId]
    );
    if (updated.rows.length === 0) throw notFound('Follow request');
    await db.query(
      `DELETE FROM public.social_notifications
        WHERE user_id = $1 AND actor_id = $2 AND type = 'follow_request'`,
      [userId, followerId]
    );
    await socialRepository.notify(db, {
      userId: followerId,
      actorId: userId,
      type: 'follow_accepted',
    });
  });
}

export function block(
  userId: string,
  targetId: string,
  kind: 'block' | 'mute'
): Promise<void> {
  return asWriter(userId, async (db) => {
    await requireViewer(db, userId);
    const target = await readProfile(db, userId, { userId: targetId });
    if (!target || targetId === userId) throw notFound('Person');
    await db.query(
      `INSERT INTO public.social_blocks (user_id, target_id, kind)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [userId, targetId, kind]
    );
    if (kind === 'mute') return;
    await removeFollow(db, userId, targetId);
    await removeFollow(db, targetId, userId);
    await db.query(
      `DELETE FROM public.social_notifications
        WHERE (user_id = $1 AND actor_id = $2) OR (user_id = $2 AND actor_id = $1)`,
      [userId, targetId]
    );
  });
}

export function unblock(
  userId: string,
  targetId: string,
  kind: 'block' | 'mute'
): Promise<void> {
  return asUser(userId, async (db) => {
    await db.query(
      `DELETE FROM public.social_blocks
        WHERE user_id = $1 AND target_id = $2 AND kind = $3`,
      [userId, targetId, kind]
    );
  });
}

interface NotificationRow {
  id: string;
  type: SocialNotification['type'];
  actor_id: string;
  post_id: string | null;
  comment_id: string | null;
  read_at: Date | null;
  created_at: Date;
  cursor_time: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
}

export function listNotifications(
  userId: string,
  cursor: string | undefined
): Promise<SocialPage<SocialNotification>> {
  const before = decodeCursor(cursor);
  return asUser(userId, async (db) => {
    await requireViewer(db, userId);
    const { rows } = await db.query<NotificationRow>(
      `SELECT n.*, n.created_at::text AS cursor_time, sp.handle, sp.display_name,
              public.social_avatar_url(n.actor_id) AS avatar_url
         FROM public.social_notifications n
         JOIN public.social_profiles sp ON sp.user_id = n.actor_id
        WHERE n.user_id = $1 AND ${VISIBLE_NOTIFICATION}
          AND ($2::timestamptz IS NULL OR (n.created_at, n.id) < ($2::timestamptz, $3::uuid))
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT 31`,
      [userId, before?.time ?? null, before?.id ?? null]
    );
    const page = rows.slice(0, 30);
    const last = page[page.length - 1];
    return {
      items: page.map((row) => ({
        id: row.id,
        type: row.type,
        actor: toPerson({ ...row, user_id: row.actor_id }),
        post_id: row.post_id,
        comment_id: row.comment_id,
        read: row.read_at !== null,
        created_at: row.created_at.toISOString(),
      })),
      next_cursor:
        rows.length > page.length && last
          ? encodeCursor(last.cursor_time, last.id)
          : null,
    };
  });
}

export function markNotificationsRead(
  userId: string,
  ids?: string[]
): Promise<void> {
  return asUser(userId, async (db) => {
    await db.query(
      `UPDATE public.social_notifications SET read_at = now()
        WHERE user_id = $1 AND read_at IS NULL
          AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`,
      [userId, ids ?? null]
    );
  });
}

interface EvidenceRow {
  author: string;
  excerpt: string;
}

/**
 * Everything written on a post, kept with the report: the admin may not be
 * among the people who can open it, and it can be edited or deleted later.
 */
async function readPostEvidence(db: DatabaseClient, postId: string) {
  const post = await db.query<EvidenceRow & { place_name: string | null }>(
    `SELECT user_id AS author, body AS excerpt, place_name
       FROM public.social_posts WHERE id = $1`,
    [postId]
  );
  const row = post.rows[0];
  if (!row) return { rows: [] };
  const attachments = await db.query<{ snapshot: SocialAttachmentSnapshot }>(
    `SELECT snapshot FROM public.social_post_attachments
      WHERE post_id = $1 ORDER BY position`,
    [postId]
  );
  const photos = await db.query<{ alt_text: string | null }>(
    `SELECT alt_text FROM public.social_post_photos
      WHERE post_id = $1 ORDER BY position`,
    [postId]
  );
  const excerpt = [
    row.excerpt,
    row.place_name,
    ...attachments.rows.flatMap((a) => snapshotText(a.snapshot)),
    ...photos.rows.map((p) => p.alt_text),
  ]
    .filter(Boolean)
    .join('\n');
  return { rows: [{ author: row.author, excerpt }] };
}

/** The words a person typed that a diary card shows. */
function snapshotText(snapshot: SocialAttachmentSnapshot): string[] {
  switch (snapshot.kind) {
    case 'food':
      return [snapshot.name, snapshot.brand ?? ''];
    case 'meal':
      return [snapshot.name, ...(snapshot.items ?? []).map((i) => i.name)];
    case 'workout':
      return [
        snapshot.name,
        ...(snapshot.exercises ?? []).map((e) => e.name),
        snapshot.notes ?? '',
      ];
    case 'day':
      return [];
  }
}

export async function report(
  userId: string,
  input: SocialReportBody
): Promise<void> {
  await rateLimit('report', userId);
  await asUser(userId, async (db) => {
    if (!(await findViewer(db, userId))) await requireViewer(db, userId);
    // Only what the reporter can see can be reported.
    const source = input.post_id
      ? await readPostEvidence(db, input.post_id)
      : input.comment_id
        ? await db.query<EvidenceRow>(
            `SELECT user_id AS author, body AS excerpt
               FROM public.social_comments WHERE id = $1`,
            [input.comment_id]
          )
        : await db.query<EvidenceRow>(
            `SELECT user_id AS author,
                    concat_ws(E'\n', display_name || ' @' || handle, bio) AS excerpt
               FROM public.social_profiles WHERE user_id = $1`,
            [input.user_id]
          );
    const target = source.rows[0];
    if (!target || target.author === userId) throw notFound('Content');
    await db.query(
      `INSERT INTO public.social_reports
         (reporter_id, target_user_id, post_id, comment_id, reason, details, content_excerpt)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        target.author,
        input.post_id ?? null,
        input.comment_id ?? null,
        input.reason,
        input.details ?? null,
        target.excerpt,
      ]
    );
  });
}
