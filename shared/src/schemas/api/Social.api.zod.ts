/** Request and response contract of `/api/v2/social`. */
import { z } from 'zod';
import { awardBadgeEventSchema } from '../../achievements/events.ts';
import { SOCIAL_HANDLE_PATTERN } from '../../social/text.ts';

export const SOCIAL_AUDIENCES = [
  'public',
  'followers',
  'family',
  'private',
] as const;
export const socialAudienceSchema = z.enum(SOCIAL_AUDIENCES);
export type SocialAudience = z.infer<typeof socialAudienceSchema>;

export const SOCIAL_POST_MAX_LENGTH = 5000;
export const SOCIAL_COMMENT_MAX_LENGTH = 1000;
export const SOCIAL_MAX_PHOTOS = 10;
export const SOCIAL_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const SOCIAL_PHOTO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
] as const;
export const SOCIAL_MAX_ATTACHMENTS = 4;
export const SOCIAL_PAGE_SIZE = 20;

export const SOCIAL_REPORT_REASONS = [
  'spam',
  'harassment',
  'hate',
  'violence',
  'sexual',
  'self_harm',
  'other',
] as const;

// ---------------------------------------------------------------------------
// Attachments: what the client asks for, and the snapshot the server builds.
// ---------------------------------------------------------------------------

const uuid = z.uuid();

export const socialAttachmentRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('food'),
    food_entry_id: uuid,
    show_nutrition: z.boolean().default(true),
    show_photo: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal('meal'),
    food_entry_meal_id: uuid,
    show_nutrition: z.boolean().default(true),
    show_items: z.boolean().default(true),
    show_photo: z.boolean().default(true),
  }),
  // A logged workout session, or a single exercise entry.
  z.object({
    kind: z.literal('workout'),
    exercise_preset_entry_id: uuid.optional(),
    exercise_entry_id: uuid.optional(),
    show_calories: z.boolean().default(false),
    show_sets: z.boolean().default(true),
    show_route: z.boolean().default(false),
    show_heart_rate: z.boolean().default(false),
    show_notes: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('day'),
    date: z.iso.date(),
    show_calories: z.boolean().default(false),
    show_macros: z.boolean().default(false),
    show_exercise: z.boolean().default(true),
    show_body_weight: z.boolean().default(false),
  }),
  // A badge the author earned, or with no badge the level they are on.
  z.object({
    kind: z.literal('award'),
    badge: z.string().min(1).max(80).optional(),
    tier: z.number().int().min(1).max(6).default(1),
  }),
]);
export type SocialAttachmentRequest = z.input<
  typeof socialAttachmentRequestSchema
>;
export type SocialAttachmentInput = z.output<
  typeof socialAttachmentRequestSchema
>;

const nutritionSchema = z.object({
  calories: z.number(),
  protein: z.number(),
  carbs: z.number(),
  fat: z.number(),
});
export type SocialNutrition = z.infer<typeof nutritionSchema>;

const foodItemSchema = z.object({
  name: z.string(),
  quantity: z.number(),
  unit: z.string().nullable(),
});

const workoutExerciseSchema = z.object({
  name: z.string(),
  set_count: z.number(),
  /** The heaviest set (else the longest in reps), kg. */
  top_weight_kg: z.number().nullable(),
  top_reps: z.number().nullable(),
  is_record: z.boolean(),
});

/**
 * Stored with a post and never re-read from the diary. Weights are kilograms
 * and distances kilometres; clients convert to the reader's units. A missing
 * field means the author did not share it.
 */
export const socialAttachmentSnapshotSchema = z.discriminatedUnion('kind', [
  z.object({
    version: z.literal(1),
    kind: z.literal('food'),
    date: z.string(),
    name: z.string(),
    brand: z.string().nullable(),
    quantity: z.number(),
    unit: z.string().nullable(),
    nutrition: nutritionSchema.optional(),
  }),
  z.object({
    version: z.literal(1),
    kind: z.literal('meal'),
    date: z.string(),
    name: z.string(),
    nutrition: nutritionSchema.optional(),
    items: z.array(foodItemSchema).optional(),
  }),
  z.object({
    version: z.literal(1),
    kind: z.literal('workout'),
    date: z.string(),
    name: z.string(),
    duration_minutes: z.number(),
    distance_km: z.number().nullable(),
    volume_kg: z.number().nullable(),
    record_count: z.number(),
    calories: z.number().optional(),
    avg_heart_rate: z.number().nullable().optional(),
    notes: z.string().nullable().optional(),
    exercises: z.array(workoutExerciseSchema).optional(),
    route: z.array(z.object({ lat: z.number(), lon: z.number() })).optional(),
  }),
  z.object({
    version: z.literal(1),
    kind: z.literal('day'),
    date: z.string(),
    nutrition: nutritionSchema.partial().optional(),
    exercise_minutes: z.number().optional(),
    exercise_count: z.number().optional(),
    body_weight_kg: z.number().nullable().optional(),
  }),
  z.object({
    version: z.literal(1),
    kind: z.literal('award'),
    date: z.string(),
    /** English, for an app that does not know awards; others name it by id. */
    name: z.string(),
    /** Null when the award is a level. */
    badge: z.string().nullable(),
    tier: z.number(),
    year: z.number().nullable(),
    event: awardBadgeEventSchema.nullable(),
    level: z.number(),
  }),
]);
export type SocialAttachmentSnapshot = z.infer<
  typeof socialAttachmentSnapshotSchema
>;

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export const socialProfileBodySchema = z.object({
  handle: z.string().trim().toLowerCase().regex(SOCIAL_HANDLE_PATTERN),
  display_name: z.string().trim().min(1).max(60),
  bio: z.string().trim().max(300).nullable().optional(),
  default_audience: socialAudienceSchema.optional(),
  open_follow: z.boolean().optional(),
  hide_nutrition: z.boolean().optional(),
});
export type SocialProfileBody = z.output<typeof socialProfileBodySchema>;

export const joinSocialBodySchema = socialProfileBodySchema.extend({
  accept_rules: z.literal(true),
});

const placeSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
  })
  .refine((p) => (p.latitude === undefined) === (p.longitude === undefined), {
    message: 'latitude and longitude go together',
  });

const photoAltText = z.string().trim().max(300).nullable();

/** A string field of a multipart post: the JSON of this object, in `data`. */
export const createSocialPostBodySchema = z.object({
  client_id: uuid.optional(),
  audience: socialAudienceSchema,
  body: z.string().trim().max(SOCIAL_POST_MAX_LENGTH).default(''),
  place: placeSchema.nullable().optional(),
  attachments: z
    .array(socialAttachmentRequestSchema)
    .max(SOCIAL_MAX_ATTACHMENTS)
    .default([]),
  /** Alt text for each uploaded photo, in upload order. */
  photo_alt_texts: z.array(photoAltText).max(SOCIAL_MAX_PHOTOS).default([]),
  repost_of: uuid.optional(),
});
export type CreateSocialPostBody = z.output<typeof createSocialPostBodySchema>;

/** Like a new post, JSON or multipart. What is left out stays as it is. */
export const updateSocialPostBodySchema = z.object({
  audience: socialAudienceSchema.optional(),
  body: z.string().trim().max(SOCIAL_POST_MAX_LENGTH).optional(),
  place: placeSchema.nullable().optional(),
  /** Cards to add. */
  attachments: z
    .array(socialAttachmentRequestSchema)
    .max(SOCIAL_MAX_ATTACHMENTS)
    .default([]),
  remove_attachment_ids: z.array(uuid).max(SOCIAL_MAX_ATTACHMENTS).default([]),
  remove_photo_ids: z
    .array(uuid)
    .max(SOCIAL_MAX_PHOTOS + SOCIAL_MAX_ATTACHMENTS)
    .default([]),
  /** Alt text for each uploaded photo, in upload order. */
  photo_alt_texts: z.array(photoAltText).max(SOCIAL_MAX_PHOTOS).default([]),
  /** New alt text for photos the post already has. */
  photo_alt_changes: z
    .array(z.object({ id: uuid, alt_text: photoAltText }))
    .max(SOCIAL_MAX_PHOTOS + SOCIAL_MAX_ATTACHMENTS)
    .default([]),
  /**
   * The `edited_at` the edit started from. A post changed since is refused, so
   * saving again after a lost answer does not add the same photos twice.
   */
  expected_edited_at: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type UpdateSocialPostBody = z.output<typeof updateSocialPostBodySchema>;
export type UpdateSocialPostInput = z.input<typeof updateSocialPostBodySchema>;

export const socialCommentBodySchema = z.object({
  body: z.string().trim().min(1).max(SOCIAL_COMMENT_MAX_LENGTH),
  parent_id: uuid.optional(),
  client_id: uuid.optional(),
});
export type SocialCommentBody = z.output<typeof socialCommentBodySchema>;

export const updateSocialCommentBodySchema = z.object({
  body: z.string().trim().min(1).max(SOCIAL_COMMENT_MAX_LENGTH),
});

export const socialReportBodySchema = z
  .object({
    post_id: uuid.optional(),
    comment_id: uuid.optional(),
    user_id: uuid.optional(),
    reason: z.enum(SOCIAL_REPORT_REASONS),
    details: z.string().trim().max(1000).optional(),
  })
  .refine(
    (r) => [r.post_id, r.comment_id, r.user_id].filter(Boolean).length === 1,
    { message: 'Report exactly one post, comment or person' }
  );
export type SocialReportBody = z.output<typeof socialReportBodySchema>;

export const socialCursorQuerySchema = z.object({
  cursor: z.string().max(100).optional(),
});

export const socialAdminSettingsSchema = z.object({
  enable_social: z.boolean(),
  blocked_words: z.string().max(20000),
  report_contact: z.string().trim().max(200),
});
export type SocialAdminSettings = z.infer<typeof socialAdminSettingsSchema>;

export const resolveSocialReportBodySchema = z.object({
  status: z.enum(['resolved', 'dismissed']),
  hide_content: z.boolean().default(false),
});

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface SocialPerson {
  user_id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
}

export type SocialFollowState = 'none' | 'pending' | 'accepted';

export interface SocialProfile extends SocialPerson {
  bio: string | null;
  follower_count: number;
  following_count: number;
  post_count: number;
  /** How the caller stands towards this person. */
  following: SocialFollowState;
  follows_you: boolean;
  is_you: boolean;
}

export interface SocialOwnProfile extends SocialProfile {
  default_audience: SocialAudience;
  open_follow: boolean;
  hide_nutrition: boolean;
}

export interface SocialStatus {
  enabled: boolean;
  report_contact: string;
  /** null: not joined yet. */
  profile: SocialOwnProfile | null;
  /** The leaderboard handle of someone not in Social yet, to join with. */
  reserved_handle?: string | null;
  is_child: boolean;
  unread_notifications: number;
  pending_requests: number;
}

export interface SocialPhoto {
  id: string;
  /** The card this is the picture of; it goes when the card does. */
  attachment_id: string | null;
  url: string;
  thumbnail_url: string;
  width: number;
  height: number;
  alt_text: string | null;
}

export interface SocialAttachment {
  id: string;
  snapshot: SocialAttachmentSnapshot;
}

export interface SocialPostContent {
  id: string;
  author: SocialPerson;
  body: string;
  audience: SocialAudience;
  place: {
    name: string;
    latitude: number | null;
    longitude: number | null;
  } | null;
  photos: SocialPhoto[];
  attachments: SocialAttachment[];
  created_at: string;
  edited_at: string | null;
}

export interface SocialPost extends SocialPostContent {
  like_count: number;
  comment_count: number;
  repost_count: number;
  liked: boolean;
  saved: boolean;
  is_yours: boolean;
  is_repost: boolean;
  /** null on a re-share: the original is gone or not for this reader. */
  original: SocialPostContent | null;
  /** Set only for the author, when an admin has hidden the post. */
  hidden: boolean;
}

/** The answer to a new or edited post. */
export interface SavedSocialPost extends SocialPost {
  /** A card's own picture could not be copied, so the post is without it. */
  picture_missing?: boolean;
}

export interface SocialComment {
  id: string;
  post_id: string;
  parent_id: string | null;
  author: SocialPerson;
  body: string;
  created_at: string;
  edited_at: string | null;
  like_count: number;
  liked: boolean;
  is_yours: boolean;
  hidden: boolean;
}

export interface SocialNotification {
  id: string;
  type:
    | 'follow_request'
    | 'follow'
    | 'follow_accepted'
    | 'post_like'
    | 'comment_like'
    | 'comment'
    | 'reply'
    | 'mention'
    | 'repost';
  actor: SocialPerson;
  post_id: string | null;
  comment_id: string | null;
  read: boolean;
  created_at: string;
}

export interface SocialPage<T> {
  items: T[];
  next_cursor: string | null;
}

/** Without ids, everything unread is marked; with them, only the rows shown. */
export const readSocialNotificationsBodySchema = z
  .object({ ids: z.array(z.uuid()).max(200).optional() })
  .strict();
