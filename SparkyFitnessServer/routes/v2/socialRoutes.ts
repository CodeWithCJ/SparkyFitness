/**
 * Social (`/api/v2/social`). Everything is done by the signed-in person for
 * themselves: a family delegate or switched account gets 403. Contract in
 * shared `schemas/api/Social.api.zod.ts`.
 */
import path from 'node:path';
import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { NextFunction, Request, Response } from 'express';
// @ts-expect-error TS(7016): No declaration file for module 'multer'.
import multer from 'multer';
import {
  createSocialPostBodySchema,
  joinSocialBodySchema,
  readSocialNotificationsBodySchema,
  resolveSocialReportBodySchema,
  SOCIAL_MAX_PHOTOS,
  SOCIAL_PHOTO_MAX_BYTES,
  socialAdminSettingsSchema,
  socialCommentBodySchema,
  socialCursorQuerySchema,
  socialProfileBodySchema,
  socialReportBodySchema,
  updateSocialCommentBodySchema,
  updateSocialPostBodySchema,
  type SavedSocialPost,
  type SocialPost,
} from '@workspace/shared';
import { z } from 'zod';
import {
  admitSocialUpload,
  holdSocialUpload,
} from '../../middleware/socialUploadAdmission.js';
import { getClientIp } from '../../utils/clientIp.js';
import { authenticate, isAdmin } from '../../middleware/authMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import * as socialRepository from '../../models/socialRepository.js';
import * as interactions from '../../services/social/interactionService.js';
import * as moderation from '../../services/social/moderationService.js';
import * as people from '../../services/social/peopleService.js';
import * as posts from '../../services/social/postService.js';
import { notFound, SocialError } from '../../services/social/socialError.js';
import { log } from '../../config/logging.js';
import { UPLOADS_BASE_DIR } from '../../utils/uploadsPath.js';

const router = express.Router();

const requireSelf = createRequireSelfActor({
  action: 'a Social action',
  message: 'Forbidden: Social is only available for your own account.',
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: SOCIAL_PHOTO_MAX_BYTES,
    files: SOCIAL_MAX_PHOTOS,
    fields: 2,
    fieldSize: 64 * 1024,
  },
}).array('photos', SOCIAL_MAX_PHOTOS);

const socialRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
router.use(socialRateLimiter);
router.use(authenticate);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
router.param('id', (_req, res, next, id: string) => {
  if (UUID_RE.test(id)) return next();
  res.status(404).json({ error: 'Not found', code: 'SOCIAL_NOT_FOUND' });
});

const me = (req: Request): string => req.userId;
const id = (req: Request): string => String(req.params.id);
const cursor = (req: Request) =>
  socialCursorQuerySchema.parse(req.query).cursor;

/** Runs a handler and sends what it returns; no value answers 204. */
const handle =
  (work: (req: Request, res: Response) => Promise<unknown>, status = 200) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = await work(req, res);
      if (res.headersSent) return;
      if (body === undefined) res.status(204).end();
      else res.status(status).json(body);
    } catch (error) {
      next(error);
    }
  };

/** Runs a save that may come with uploaded pictures, holding its place. */
const withPictures =
  (
    save: (
      req: Request,
      body: unknown,
      files: Buffer[]
    ) => Promise<{ post: SocialPost; pictureMissing?: boolean; status: number }>
  ) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const release = holdSocialUpload(req, res);
    // The client left before the upload was read, so nobody is waiting.
    if (!release) return;
    try {
      // `data` is read only from multipart, so a JSON post is the same object
      // the upload admission saw.
      const body =
        req.is('multipart/form-data') && typeof req.body?.data === 'string'
          ? (JSON.parse(req.body.data) as unknown)
          : (req.body as unknown);
      const { files = [] } = req as unknown as { files?: { buffer: Buffer }[] };
      const { post, pictureMissing, status } = await save(
        req,
        body,
        files.map((file) => file.buffer)
      );
      const answer: SavedSocialPost = pictureMissing
        ? { ...post, picture_missing: true }
        : post;
      res.status(status).json(answer);
    } catch (error) {
      next(error);
    } finally {
      release();
    }
  };

/** Streams a photo the caller has already been allowed to see. */
function sendPhoto(res: Response, file: string | null): void {
  if (!file) throw notFound('Photo');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Revalidated on every use, so another account in the same browser is
  // checked again instead of being served from the cache.
  res.setHeader('Cache-Control', 'private, no-cache');
  // Relative to the uploads root: `send` refuses any dot folder it can see,
  // and the server's own install path may hold one.
  const relative = path.relative(UPLOADS_BASE_DIR, file);
  res.sendFile(relative, { root: UPLOADS_BASE_DIR }, (error) => {
    if (!error) return;
    log('error', 'Failed to stream a Social photo', error);
    if (!res.headersSent) res.status(404).json({ error: 'Photo not found' });
  });
}

/**
 * @swagger
 * /v2/social/status:
 *   get:
 *     summary: Whether Social is on, your profile and your unread counts
 *     tags: [Social]
 *     responses:
 *       200: { description: SocialStatus }
 */
router.get(
  '/status',
  requireSelf,
  handle((req) => people.getStatus(me(req)))
);

router.use(requireSelf);

// Admin routes work while Social is off, so it can be turned back on.
router.get(
  '/admin/settings',
  isAdmin,
  handle(() => moderation.getAdminSettings())
);
router.put(
  '/admin/settings',
  isAdmin,
  handle(async (req) => {
    await moderation.saveAdminSettings(
      socialAdminSettingsSchema.parse(req.body)
    );
    return moderation.getAdminSettings();
  })
);
router.get(
  '/admin/reports',
  isAdmin,
  handle(async (req) =>
    moderation.listReports(
      z
        .enum(['open', 'resolved', 'dismissed'])
        .default('open')
        .parse(req.query.status)
    )
  )
);
router.post(
  '/admin/reports/:id',
  isAdmin,
  handle(async (req) => {
    const body = resolveSocialReportBodySchema.parse(req.body);
    await moderation.resolveReport(
      me(req),
      id(req),
      body.status,
      body.hide_content
    );
  })
);

router.get(
  '/admin/reports/:id/photos/:photoId',
  isAdmin,
  async (req, res, next) => {
    try {
      const photoId = String(req.params.photoId);
      sendPhoto(
        res,
        UUID_RE.test(photoId)
          ? await moderation.getReportPhotoFile(
              id(req),
              photoId,
              req.query.size === 'small'
            )
          : null
      );
    } catch (error) {
      next(error);
    }
  }
);

/** Leaving deletes your data, so it works even while Social is off. */
router.delete(
  '/profile',
  handle((req) => people.leaveSocial(me(req)))
);

router.use(async (_req, res, next) => {
  try {
    if ((await socialRepository.getSettings()).enable_social) return next();
    res.status(403).json({
      error: 'Social is turned off on this server',
      code: 'SOCIAL_DISABLED',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/social/profile:
 *   post:
 *     summary: Join Social (display name, handle, accepting the rules)
 *     tags: [Social]
 *     responses:
 *       201: { description: Your profile }
 *       409: { description: The handle is taken }
 *   put:
 *     summary: Update your Social profile
 *     tags: [Social]
 *     responses:
 *       200: { description: Your profile }
 */
router.post(
  '/profile',
  handle(
    (req) =>
      people.saveProfile(me(req), joinSocialBodySchema.parse(req.body), {
        join: true,
      }),
    201
  )
);
router.put(
  '/profile',
  handle((req) =>
    people.saveProfile(me(req), socialProfileBodySchema.parse(req.body), {
      join: false,
    })
  )
);
router.get(
  '/profiles/:handle',
  handle((req) => people.getProfile(me(req), String(req.params.handle)))
);

router.get(
  '/people',
  handle((req) => {
    const query = z
      .object({
        list: z
          .enum([
            'search',
            'followers',
            'following',
            'requests',
            'blocked',
            'muted',
          ])
          .default('search'),
        q: z.string().max(60).default(''),
      })
      .parse(req.query);
    return people.listPeople(me(req), query.list, query.q);
  })
);

router.post(
  '/follows/:id',
  handle((req) => people.follow(me(req), id(req)))
);
router.delete(
  '/follows/:id',
  handle(async (req) => {
    await people.unfollow(me(req), id(req));
  })
);
router.post(
  '/followers/:id/accept',
  handle((req) => people.acceptFollow(me(req), id(req)))
);
router.delete(
  '/followers/:id',
  handle(async (req) => {
    await people.removeFollower(me(req), id(req));
  })
);

for (const [path, kind] of [
  ['/blocks/:id', 'block'],
  ['/mutes/:id', 'mute'],
] as const) {
  router.put(
    path,
    handle((req) => people.block(me(req), id(req), kind))
  );
  router.delete(
    path,
    handle((req) => people.unblock(me(req), id(req), kind))
  );
}

/**
 * @swagger
 * /v2/social/feed:
 *   get:
 *     summary: A page of posts, newest first
 *     tags: [Social]
 *     parameters:
 *       - { in: query, name: scope, schema: { type: string, enum: [following, everyone, saved, liked, commented, author] } }
 *       - { in: query, name: author_id, schema: { type: string, format: uuid } }
 *       - { in: query, name: cursor, schema: { type: string } }
 *     responses:
 *       200: { description: "{ items, next_cursor }" }
 */
router.get(
  '/feed',
  handle((req) => {
    const query = z
      .object({
        scope: z.enum(socialRepository.FEED_SCOPES).default('following'),
        author_id: z.uuid().optional(),
        cursor: z.string().max(100).optional(),
      })
      .refine((q) => q.scope !== 'author' || q.author_id, {
        message: 'author_id is required',
      })
      .parse(req.query);
    return posts.listFeed(me(req), query.scope, query.cursor, query.author_id);
  })
);

/**
 * @swagger
 * /v2/social/posts:
 *   post:
 *     summary: Publish a post
 *     description: JSON, or multipart with the JSON in `data` and pictures in `photos`.
 *     tags: [Social]
 *     responses:
 *       201: { description: The new post }
 *       200: { description: The post already made with this client_id }
 */
router.post(
  '/posts',
  admitSocialUpload,
  upload,
  withPictures(async (req, body, files) => {
    const saved = await posts.createPost(
      me(req),
      createSocialPostBodySchema.parse(body),
      files
    );
    return { ...saved, status: saved.created ? 201 : 200 };
  })
);
router.get(
  '/posts/:id',
  handle((req) => posts.getPost(me(req), id(req)))
);
router.put(
  '/posts/:id',
  admitSocialUpload,
  upload,
  withPictures(async (req, body, files) => ({
    ...(await posts.updatePost(
      me(req),
      id(req),
      updateSocialPostBodySchema.parse(body),
      files
    )),
    status: 200,
  }))
);
router.delete(
  '/posts/:id',
  handle((req) => posts.deletePost(me(req), id(req)))
);

router.get(
  '/posts/:id/comments',
  handle((req) => interactions.listComments(me(req), id(req)))
);
router.post(
  '/posts/:id/comments',
  handle(
    (req) =>
      interactions.addComment(
        me(req),
        id(req),
        socialCommentBodySchema.parse(req.body)
      ),
    201
  )
);
router.put(
  '/comments/:id',
  handle((req) =>
    interactions.updateComment(
      me(req),
      id(req),
      updateSocialCommentBodySchema.parse(req.body).body
    )
  )
);
router.delete(
  '/comments/:id',
  handle((req) => interactions.deleteComment(me(req), id(req)))
);

for (const [path, set] of [
  ['/posts/:id/like', interactions.setPostLike],
  ['/comments/:id/like', interactions.setCommentLike],
  ['/posts/:id/save', interactions.setSaved],
] as const) {
  router.put(
    path,
    handle((req) => set(me(req), id(req), true))
  );
  router.delete(
    path,
    handle((req) => set(me(req), id(req), false))
  );
}

router.get(
  '/notifications',
  handle((req) => people.listNotifications(me(req), cursor(req)))
);
router.post(
  '/notifications/read',
  handle((req) =>
    people.markNotificationsRead(
      me(req),
      readSocialNotificationsBodySchema.parse(req.body ?? {}).ids
    )
  )
);

router.post(
  '/reports',
  handle((req) =>
    people.report(me(req), socialReportBodySchema.parse(req.body))
  )
);

router.get('/photos/file/:id', async (req, res, next) => {
  try {
    sendPhoto(
      res,
      await posts.getPhotoFile(me(req), id(req), req.query.size === 'small')
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/social/admin/settings:
 *   get:
 *     summary: Social settings (admin)
 *     tags: [Social]
 *     responses:
 *       200: { description: OK }
 *   put:
 *     summary: Save Social settings (admin)
 *     tags: [Social]
 *     responses:
 *       200: { description: OK }
 * /v2/social/admin/reports:
 *   get:
 *     summary: Reports by status (admin)
 *     tags: [Social]
 *     responses:
 *       200: { description: OK }
 * /v2/social/admin/reports/{id}:
 *   post:
 *     summary: Resolve or dismiss a report (admin)
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/admin/reports/{id}/photos/{photoId}:
 *   get:
 *     summary: A picture of reported content (admin)
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *       - { in: path, name: photoId, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/profiles/{handle}:
 *   get:
 *     summary: A person's profile
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: handle, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/people:
 *   get:
 *     summary: Search people, or list followers, following, requests, blocked, muted
 *     tags: [Social]
 *     responses:
 *       200: { description: OK }
 * /v2/social/follows/{id}:
 *   post:
 *     summary: Follow or ask to follow
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Unfollow or withdraw the request
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/followers/{id}/accept:
 *   post:
 *     summary: Accept a follow request
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/followers/{id}:
 *   delete:
 *     summary: Remove a follower or decline a request
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/blocks/{id}:
 *   put:
 *     summary: Block a person
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Unblock
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/mutes/{id}:
 *   put:
 *     summary: Mute a person
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Unmute
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/posts/{id}:
 *   get:
 *     summary: One post
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   put:
 *     summary: Edit your post
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Delete your post
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/posts/{id}/comments:
 *   get:
 *     summary: Comments of a post
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   post:
 *     summary: Comment or reply
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/comments/{id}:
 *   put:
 *     summary: Edit your comment
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Delete a comment
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/posts/{id}/like:
 *   put:
 *     summary: Like a post
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Remove the like
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/comments/{id}/like:
 *   put:
 *     summary: Like a comment
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Remove the like
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/posts/{id}/save:
 *   put:
 *     summary: Save a post
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 *   delete:
 *     summary: Remove it from saved
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 * /v2/social/notifications:
 *   get:
 *     summary: Your notifications, newest first
 *     tags: [Social]
 *     responses:
 *       200: { description: OK }
 * /v2/social/notifications/read:
 *   post:
 *     summary: Mark notifications read
 *     tags: [Social]
 *     responses:
 *       200: { description: OK }
 * /v2/social/reports:
 *   post:
 *     summary: Report a post, comment or person
 *     tags: [Social]
 *     responses:
 *       200: { description: OK }
 * /v2/social/photos/file/{id}:
 *   get:
 *     summary: A picture you may see
 *     tags: [Social]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: OK }
 */
router.use(
  (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof SocialError) {
      res.status(error.status).json({ error: error.message, code: error.code });
    } else if (error instanceof z.ZodError) {
      res.status(400).json({
        error: 'Invalid request',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    } else if (error instanceof multer.MulterError) {
      res.status(400).json({
        error: 'Too many pictures, or one is larger than 10 MB',
        code: 'SOCIAL_INVALID_PHOTO',
      });
    } else if (error instanceof SyntaxError) {
      res.status(400).json({ error: 'Invalid request' });
    } else {
      next(error);
    }
  }
);

export default router;
