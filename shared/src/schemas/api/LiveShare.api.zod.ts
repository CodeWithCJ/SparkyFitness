import { z } from 'zod';
import { haversineMeters } from '../../utils/routeGeometry.ts';

/** How long a link may work, in hours. */
export const LIVE_SHARE_HOURS = [2, 4, 8] as const;
export const LIVE_SHARE_DEFAULT_HOURS = 4;
/** The phone sends its newest position this often while moving. */
export const LIVE_SHARE_SEND_INTERVAL_MS = 15_000;
/** The viewer's page asks this often. */
export const LIVE_SHARE_POLL_INTERVAL_MS = 15_000;
/** Past this age the page warns that updates have stopped. */
export const LIVE_SHARE_STALE_SECONDS = 120;
/** The trail leaves out everything this close to where the recording began. */
export const LIVE_SHARE_START_HIDE_METERS = 200;
/** Eight hours at one position every 15 seconds. */
export const LIVE_SHARE_MAX_TRAIL_POINTS = 1920;

export const liveShareActivitySchema = z.enum(['walk', 'run', 'ride']);
export type LiveShareActivity = z.infer<typeof liveShareActivitySchema>;

export const liveSharePointSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});
export type LiveSharePoint = z.infer<typeof liveSharePointSchema>;

/** A trail point; gap starts a new line, so the hidden start area is not crossed. */
export const liveShareTrailPointSchema = liveSharePointSchema.extend({
  gap: z.boolean().optional(),
});
export type LiveShareTrailPoint = z.infer<typeof liveShareTrailPointSchema>;

export const createLiveShareBodySchema = z.strictObject({
  activity: liveShareActivitySchema,
  hours: z.literal(LIVE_SHARE_HOURS).default(LIVE_SHARE_DEFAULT_HOURS),
  show_trail: z.boolean().default(false),
});
export type CreateLiveShareBody = z.input<typeof createLiveShareBodySchema>;

/** Answered once: the server keeps only a hash, so the link cannot be read again. */
export const createdLiveShareSchema = z.object({
  id: z.uuid(),
  url: z.string(),
  expires_at: z.string(),
});
export type CreatedLiveShare = z.infer<typeof createdLiveShareSchema>;

export const updateLiveShareBodySchema = z.strictObject({
  activity: liveShareActivitySchema,
  /** Null when there is no newer one than the last sent. */
  position: liveSharePointSchema.nullable(),
  /** By the phone's clock, so an old position is never shown as a new one. */
  position_age_seconds: z.number().int().min(0).max(86_400),
  /** Whether the position may join the trail: see `isOnLiveShareTrail`. */
  on_trail: z.boolean(),
  /** The position is the first on the trail since one left it. */
  trail_gap: z.boolean().optional(),
  paused: z.boolean(),
  elapsed_seconds: z.number().int().min(0).max(604_800),
  distance_meters: z.number().min(0).max(2_000_000),
});
export type UpdateLiveShareBody = z.infer<typeof updateLiveShareBodySchema>;

export const liveShareStatusSchema = z.object({ enabled: z.boolean() });
export type LiveShareStatus = z.infer<typeof liveShareStatusSchema>;

export const viewLiveShareBodySchema = z.strictObject({
  token: z.string().max(200),
});

/** What the page of someone with the link gets. No name, start time or owner. */
export const liveShareViewSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('finished') }),
  z.object({
    status: z.literal('live'),
    activity: liveShareActivitySchema,
    paused: z.boolean(),
    /** Null until the first position arrives. */
    position: liveSharePointSchema.nullable(),
    /** By the server's clock, so a wrong clock on either device does not matter. */
    seconds_since_update: z.number().nullable(),
    elapsed_seconds: z.number().nullable(),
    distance_meters: z.number().nullable(),
    trail: z.array(liveShareTrailPointSchema),
  }),
]);
export type LiveShareView = z.infer<typeof liveShareViewSchema>;

/**
 * Whether a position may be drawn in the trail. Everything near the start is
 * left out, on the way back too, because people usually set off from home.
 */
export function isOnLiveShareTrail(
  start: LiveSharePoint | undefined,
  position: LiveSharePoint
): boolean {
  return (
    start !== undefined &&
    haversineMeters(start, position) > LIVE_SHARE_START_HIDE_METERS
  );
}
