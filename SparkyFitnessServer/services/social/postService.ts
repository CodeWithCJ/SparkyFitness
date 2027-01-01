/** Posts and the feeds they appear in. */
import { randomUUID } from 'node:crypto';
import {
  extractMentions,
  SOCIAL_MAX_ATTACHMENTS,
  SOCIAL_MAX_PHOTOS,
  SOCIAL_PAGE_SIZE,
  socialAttachmentSnapshotSchema,
  type CreateSocialPostBody,
  type SocialAttachmentSnapshot,
  type SocialAudience,
  type SocialPage,
  type SocialPost,
  type SocialPostContent,
  type UpdateSocialPostBody,
} from '@workspace/shared';
import type { DatabaseClient } from '../../db/clientScope.js';
import * as socialRepository from '../../models/socialRepository.js';
import type { PostRow } from '../../models/socialRepository.js';
import { isUniqueViolationOn } from '../../utils/uniqueViolation.js';
import {
  buildAttachment,
  snapshotText,
  type BuiltAttachment,
} from './attachmentService.js';
import {
  assertAllowedText,
  asUser,
  asWriter,
  decodeCursor,
  encodeCursor,
  rateLimit,
  requireViewer,
  toPerson,
  type ViewerRow,
} from './common.js';
import {
  firstPicture,
  photoPath,
  PICTURE_DOWNLOAD_MS,
  removePhotoFiles,
  readDiaryPicture,
  removePostPhotos,
  storePhoto,
  type StoredPhoto,
} from './photoService.js';
import { notFound, SocialError } from './socialError.js';

/** Takes the numbers out for a reader who asked not to see them. */
function hideNumbers(
  snapshot: SocialAttachmentSnapshot
): SocialAttachmentSnapshot {
  if (snapshot.kind === 'workout') {
    const { calories: _calories, ...rest } = snapshot;
    return rest;
  }
  if (snapshot.kind === 'award') return snapshot;
  const { nutrition: _nutrition, ...rest } = snapshot;
  return rest;
}

/** Turns rows into what the reader gets, loading photos, cards and originals. */
export async function presentPosts(
  db: DatabaseClient,
  viewerId: string,
  viewer: ViewerRow,
  rows: PostRow[]
): Promise<SocialPost[]> {
  const originals = await socialRepository.getPostsByIds(
    db,
    viewerId,
    rows.flatMap((row) => (row.repost_of ? [row.repost_of] : []))
  );
  const ids = [...rows, ...originals].map((row) => row.id);
  const photos = await socialRepository.getPhotos(db, ids);
  const attachments = await socialRepository.getAttachments(db, ids);

  const content = (row: PostRow): SocialPostContent => ({
    id: row.id,
    author: toPerson(row),
    body: row.body,
    audience: row.audience as SocialAudience,
    place: row.place_name
      ? {
          name: row.place_name,
          latitude: row.place_latitude,
          longitude: row.place_longitude,
        }
      : null,
    photos: photos
      .filter((p) => p.post_id === row.id)
      .map((p) => ({
        id: p.id,
        attachment_id: p.attachment_id,
        url: `/api/v2/social/photos/file/${p.id}`,
        thumbnail_url: `/api/v2/social/photos/file/${p.id}?size=small`,
        width: p.width,
        height: p.height,
        alt_text: p.alt_text,
      })),
    attachments: attachments
      .filter((a) => a.post_id === row.id)
      .flatMap((a) => {
        // A snapshot from a newer server version is left out, not guessed at.
        const parsed = socialAttachmentSnapshotSchema.safeParse(a.snapshot);
        if (!parsed.success) return [];
        const snapshot =
          viewer.hide_nutrition && row.user_id !== viewerId
            ? hideNumbers(parsed.data)
            : parsed.data;
        return [{ id: a.id, snapshot }];
      }),
    created_at: row.created_at.toISOString(),
    edited_at: row.edited_at?.toISOString() ?? null,
  });

  return rows.map((row) => {
    const original = originals.find((o) => o.id === row.repost_of);
    return {
      ...content(row),
      like_count: row.like_count,
      comment_count: row.comment_count,
      repost_count: row.repost_count,
      liked: row.liked,
      saved: row.saved,
      is_yours: row.user_id === viewerId,
      is_repost: row.is_repost,
      original: original ? content(original) : null,
      hidden: row.hidden_at !== null,
    };
  });
}

export function listFeed(
  userId: string,
  scope: socialRepository.FeedScope,
  cursor: string | undefined,
  authorId?: string
): Promise<SocialPage<SocialPost>> {
  const before = decodeCursor(cursor);
  return asUser(userId, async (db) => {
    const viewer = await requireViewer(db, userId);
    const rows = await socialRepository.listPosts(db, {
      viewerId: userId,
      scope,
      authorId,
      before,
      limit: SOCIAL_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, SOCIAL_PAGE_SIZE);
    const last = page[page.length - 1];
    return {
      items: await presentPosts(db, userId, viewer, page),
      next_cursor:
        rows.length > page.length && last
          ? encodeCursor(last.cursor_time, last.id)
          : null,
    };
  });
}

async function readPost(
  db: DatabaseClient,
  userId: string,
  postId: string
): Promise<SocialPost> {
  const viewer = await requireViewer(db, userId);
  const rows = await socialRepository.getPostsByIds(db, userId, [postId]);
  const [post] = await presentPosts(db, userId, viewer, rows);
  if (!post) throw notFound('Post');
  return post;
}

export const getPost = (userId: string, postId: string) =>
  asUser(userId, (db) => readPost(db, userId, postId));

function assertChildAudience(viewer: ViewerRow, audience: string): void {
  if (viewer.is_child && !['family', 'private'].includes(audience)) {
    throw new SocialError(
      403,
      'SOCIAL_CHILD_AUDIENCE',
      'This account can share with family or keep posts private'
    );
  }
}

async function findByClientId(
  db: DatabaseClient,
  userId: string,
  clientId: string
): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM public.social_posts WHERE user_id = $1 AND client_id = $2',
    [userId, clientId]
  );
  return rows[0]?.id ?? null;
}

/**
 * Tells the members mentioned in a post, or in a comment on it. After an edit
 * only those who have heard nothing about it yet are told.
 */
export async function notifyMentioned(
  db: DatabaseClient,
  actorId: string,
  text: string,
  { postId, commentId = null }: { postId: string; commentId?: string | null }
): Promise<void> {
  const handles = extractMentions(text);
  if (handles.length === 0) return;
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT sp.user_id FROM public.social_profiles sp
      WHERE sp.handle = ANY($1::text[]) AND sp.user_id <> $2
        AND NOT EXISTS (
          SELECT 1 FROM public.social_notifications n
           WHERE n.user_id = sp.user_id AND n.actor_id = $2 AND n.post_id = $3
             AND n.comment_id IS NOT DISTINCT FROM $4::uuid
             AND n.type IN ('mention', 'comment', 'reply'))`,
    [handles, actorId, postId, commentId]
  );
  for (const { user_id: userId } of rows) {
    await socialRepository.notify(db, {
      userId,
      actorId,
      type: 'mention',
      postId,
      commentId,
    });
  }
}

type NewPhoto = StoredPhoto & {
  alt: string | null;
  /** Which of the new cards a diary picture was copied for. */
  card?: number;
};

/**
 * Saves the files of uploads and of new cards. `photos` is filled as it goes,
 * so the caller can clean up after a failure. Answers whether a card's own
 * picture could not be copied.
 */
async function storePictures(
  postId: string,
  uploads: Buffer[],
  altTexts: (string | null)[],
  attachments: BuiltAttachment[],
  photos: NewPhoto[]
): Promise<boolean> {
  for (const [index, upload] of uploads.entries()) {
    photos.push({
      ...(await storePhoto(postId, upload)),
      alt: altTexts[index] ?? null,
    });
  }
  // The diary's own picture travels with the card, as a copy of its own.
  let missing = false;
  const deadlineAt = Date.now() + PICTURE_DOWNLOAD_MS;
  for (const [card, { images, owner }] of attachments.entries()) {
    if (!owner || !firstPicture(images)) continue;
    const picture = await readDiaryPicture(images, owner, deadlineAt);
    // The post matters more than the card's picture: it is saved without it.
    const stored =
      picture && (await storePhoto(postId, picture).catch(() => null));
    if (stored) photos.push({ ...stored, alt: null, card });
    else missing = true;
  }
  return missing;
}

/** Adds cards and photos after the ones the post already has. */
async function insertCardsAndPhotos(
  db: DatabaseClient,
  postId: string,
  attachments: BuiltAttachment[],
  photos: NewPhoto[]
): Promise<void> {
  const attachmentIds: string[] = [];
  for (const { snapshot } of attachments) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO public.social_post_attachments (post_id, position, kind, snapshot)
       VALUES ($1, (SELECT COALESCE(MAX(position) + 1, 0)
                      FROM public.social_post_attachments WHERE post_id = $1), $2, $3)
       RETURNING id`,
      [postId, snapshot.kind, JSON.stringify(snapshot)]
    );
    attachmentIds.push(rows[0]!.id);
  }
  for (const photo of photos) {
    await db.query(
      `INSERT INTO public.social_post_photos
         (post_id, position, file_name, thumbnail_name, width, height,
          alt_text, attachment_id)
       VALUES ($1, (SELECT COALESCE(MAX(position) + 1, 0)
                      FROM public.social_post_photos WHERE post_id = $1),
               $2, $3, $4, $5, $6, $7)`,
      [
        postId,
        photo.fileName,
        photo.thumbnailName,
        photo.width,
        photo.height,
        photo.alt,
        photo.card === undefined ? null : attachmentIds[photo.card],
      ]
    );
  }
}

export async function createPost(
  userId: string,
  input: CreateSocialPostBody,
  uploads: Buffer[]
): Promise<{ post: SocialPost; created: boolean; pictureMissing?: boolean }> {
  const { client_id: clientId, repost_of: repostOf } = input;

  // Everything that only reads happens first, so no connection is held while
  // pictures are processed.
  const prepared = await asUser(userId, async (db) => {
    const viewer = await requireViewer(db, userId);
    if (clientId) {
      const existing = await findByClientId(db, userId, clientId);
      if (existing) return { existing };
    }
    assertChildAudience(viewer, input.audience);
    if (repostOf) {
      const { rows } = await db.query<{ ok: boolean }>(
        'SELECT public.can_repost_social_post($1) AS ok',
        [repostOf]
      );
      if (!rows[0]?.ok) {
        throw new SocialError(
          403,
          'SOCIAL_CANNOT_REPOST',
          'This post cannot be re-shared'
        );
      }
    }
    const attachments: BuiltAttachment[] = [];
    for (const request of input.attachments) {
      attachments.push(await buildAttachment(db, userId, request));
    }
    return { attachments, joinedAt: viewer.joined_at };
  });
  if ('existing' in prepared) {
    return { post: await getPost(userId, prepared.existing!), created: false };
  }

  if (
    !input.body &&
    !repostOf &&
    uploads.length === 0 &&
    prepared.attachments.length === 0
  ) {
    throw new SocialError(400, 'SOCIAL_EMPTY_POST', 'The post is empty');
  }
  await assertAllowedText(
    input.body,
    input.place?.name,
    ...input.photo_alt_texts,
    ...prepared.attachments.flatMap((a) => snapshotText(a.snapshot))
  );
  await rateLimit('post', userId);

  const postId = randomUUID();
  // Set once every write has succeeded, so COMMIT is what happens next.
  let commitSent = false;
  let pictureMissing: boolean;
  try {
    const photos: NewPhoto[] = [];
    pictureMissing = await storePictures(
      postId,
      uploads,
      input.photo_alt_texts,
      prepared.attachments,
      photos
    );

    await asWriter(userId, async (db) => {
      // Leaving Social cancels a post prepared under the old membership.
      const member = await requireViewer(db, userId);
      if (member.joined_at !== prepared.joinedAt) {
        throw new SocialError(403, 'SOCIAL_NOT_JOINED', 'Join Social first');
      }
      await db.query(
        `INSERT INTO public.social_posts
             (id, user_id, client_id, audience, body, place_name,
              place_latitude, place_longitude, is_repost, repost_of)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          postId,
          userId,
          clientId ?? null,
          input.audience,
          input.body,
          input.place?.name ?? null,
          input.place?.latitude ?? null,
          input.place?.longitude ?? null,
          Boolean(repostOf),
          repostOf ?? null,
        ]
      );
      await insertCardsAndPhotos(db, postId, prepared.attachments, photos);
      await notifyMentioned(db, userId, input.body, { postId });
      if (repostOf) {
        const { rows } = await db.query<{ user_id: string }>(
          'SELECT user_id FROM public.social_posts WHERE id = $1',
          [repostOf]
        );
        if (rows[0]) {
          await socialRepository.notify(db, {
            userId: rows[0].user_id,
            actorId: userId,
            type: 'repost',
            postId,
          });
        }
      }
      commitSent = true;
    });
  } catch (error) {
    // After COMMIT was sent the post may exist, even if it cannot be seen yet,
    // so the files are left to the nightly sweep.
    if (!commitSent) await removePostPhotos([postId]);
    if (clientId && isUniqueViolationOn(error, 'uq_social_posts_client')) {
      const existing = await asUser(userId, (db) =>
        findByClientId(db, userId, clientId)
      );
      if (existing) {
        return { post: await getPost(userId, existing), created: false };
      }
    }
    throw error;
  }
  return {
    post: await getPost(userId, postId),
    created: true,
    pictureMissing,
  };
}

export async function updatePost(
  userId: string,
  postId: string,
  input: UpdateSocialPostBody,
  uploads: Buffer[] = []
): Promise<{ post: SocialPost; pictureMissing: boolean }> {
  await assertAllowedText(
    input.body,
    input.place?.name,
    ...input.photo_alt_texts,
    ...input.photo_alt_changes.map((change) => change.alt_text)
  );
  await rateLimit('edit', userId);
  // As for a new post: read first, then process pictures without a connection.
  const attachments = await asUser(userId, async (db) => {
    await requireViewer(db, userId);
    const own = await db.query(
      'SELECT 1 FROM public.social_posts WHERE id = $1 AND user_id = $2',
      [postId, userId]
    );
    if (own.rows.length === 0) throw notFound('Post');
    const built: BuiltAttachment[] = [];
    for (const request of input.attachments) {
      built.push(await buildAttachment(db, userId, request));
    }
    return built;
  });
  // After the read, so two connections are never held at once.
  await assertAllowedText(
    ...attachments.flatMap((a) => snapshotText(a.snapshot))
  );

  const removedFiles: string[] = [];
  const photos: NewPhoto[] = [];
  let commitSent = false;
  try {
    const pictureMissing = await storePictures(
      postId,
      uploads,
      input.photo_alt_texts,
      attachments,
      photos
    );
    const post = await asWriter(userId, async (db) => {
      const viewer = await requireViewer(db, userId);
      if (input.audience) assertChildAudience(viewer, input.audience);
      const values: unknown[] = [postId, userId];
      const sets = ['edited_at = now()'];
      const set = (column: string, value: unknown) =>
        sets.push(`${column} = $${values.push(value)}`);
      if (input.body !== undefined) set('body', input.body);
      if (input.audience !== undefined) set('audience', input.audience);
      if (input.place !== undefined) {
        set('place_name', input.place?.name ?? null);
        set('place_latitude', input.place?.latitude ?? null);
        set('place_longitude', input.place?.longitude ?? null);
      }
      // Clients see the time in milliseconds.
      const unchanged =
        input.expected_edited_at === undefined
          ? ''
          : `AND date_trunc('milliseconds', edited_at)
               IS NOT DISTINCT FROM $${values.push(input.expected_edited_at)}::timestamptz`;
      const updated = await db.query(
        `UPDATE public.social_posts SET ${sets.join(', ')}
          WHERE id = $1 AND user_id = $2 ${unchanged} RETURNING id`,
        values
      );
      if (updated.rows.length === 0) {
        throw new SocialError(
          409,
          'SOCIAL_POST_CHANGED',
          'This post was changed since you opened it'
        );
      }
      const removed = await db.query<{
        file_name: string;
        thumbnail_name: string;
      }>(
        // A card's copied picture goes with it.
        `DELETE FROM public.social_post_photos
          WHERE post_id = $1
            AND (id = ANY($2::uuid[]) OR attachment_id = ANY($3::uuid[]))
          RETURNING file_name, thumbnail_name`,
        [postId, input.remove_photo_ids, input.remove_attachment_ids]
      );
      for (const row of removed.rows) {
        removedFiles.push(row.file_name, row.thumbnail_name);
      }
      await db.query(
        `DELETE FROM public.social_post_attachments
          WHERE post_id = $1 AND id = ANY($2::uuid[])`,
        [postId, input.remove_attachment_ids]
      );
      for (const change of input.photo_alt_changes) {
        await db.query(
          `UPDATE public.social_post_photos SET alt_text = $3
            WHERE post_id = $1 AND id = $2`,
          [postId, change.id, change.alt_text || null]
        );
      }
      await insertCardsAndPhotos(db, postId, attachments, photos);
      const { rows } = await db.query<{
        has_text: boolean;
        cards: number;
        uploads: number;
        photos: number;
      }>(
        `SELECT p.body <> '' OR p.is_repost AS has_text,
                (SELECT COUNT(*)::int FROM public.social_post_attachments a
                  WHERE a.post_id = p.id) AS cards,
                (SELECT COUNT(*)::int FROM public.social_post_photos f
                  WHERE f.post_id = p.id AND f.attachment_id IS NULL) AS uploads,
                (SELECT COUNT(*)::int FROM public.social_post_photos f
                  WHERE f.post_id = p.id) AS photos
           FROM public.social_posts p WHERE p.id = $1`,
        [postId]
      );
      const now = rows[0]!;
      // The same rules as a new post: a place alone is not content. Throwing
      // here rolls the whole edit back.
      if (!now.has_text && now.cards === 0 && now.photos === 0) {
        throw new SocialError(400, 'SOCIAL_EMPTY_POST', 'The post is empty');
      }
      if (
        now.cards > SOCIAL_MAX_ATTACHMENTS ||
        now.uploads > SOCIAL_MAX_PHOTOS
      ) {
        throw new SocialError(
          400,
          'SOCIAL_TOO_MANY',
          'The post has too many photos or cards'
        );
      }
      if (input.body !== undefined) {
        await notifyMentioned(db, userId, input.body, { postId });
      }
      const saved = await readPost(db, userId, postId);
      commitSent = true;
      return saved;
    });
    await removePhotoFiles(postId, removedFiles);
    return { post, pictureMissing };
  } catch (error) {
    // As for a new post, a commit that may have happened keeps its files.
    if (!commitSent) {
      await removePhotoFiles(
        postId,
        photos.flatMap((photo) => [photo.fileName, photo.thumbnailName])
      );
    }
    throw error;
  }
}

export async function deletePost(
  userId: string,
  postId: string
): Promise<void> {
  const deleted = await asUser(userId, (db) =>
    db.query(
      'DELETE FROM public.social_posts WHERE id = $1 AND user_id = $2 RETURNING id',
      [postId, userId]
    )
  );
  if (deleted.rows.length === 0) throw notFound('Post');
  await removePostPhotos([postId]);
}

/** The file behind a photo id, only if the reader may see its post. */
export async function getPhotoFile(
  userId: string,
  photoId: string,
  small: boolean
): Promise<string | null> {
  const { rows } = await asUser(userId, (db) =>
    db.query<{ post_id: string; file_name: string; thumbnail_name: string }>(
      `SELECT post_id, file_name, thumbnail_name
         FROM public.social_post_photos WHERE id = $1`,
      [photoId]
    )
  );
  const row = rows[0];
  if (!row) return null;
  return photoPath(row.post_id, small ? row.thumbnail_name : row.file_name);
}
