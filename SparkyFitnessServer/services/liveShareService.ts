import crypto from 'node:crypto';
import {
  LIVE_SHARE_DEFAULT_HOURS,
  type CreateLiveShareBody,
  type CreatedLiveShare,
  type LiveShareView,
} from '@workspace/shared';
import {
  createLiveShare,
  findLiveShareByTokenHash,
} from '../models/liveShareRepository.js';
import { frontendUrl, hashToken } from './accountInviteService.js';

/**
 * The address of the page. `SPARKY_FITNESS_LIVE_SHARE_URL` can point at a host
 * that shows only this page; without it the links use the frontend address.
 */
function liveLinkUrl(token: string): string {
  const base = process.env.SPARKY_FITNESS_LIVE_SHARE_URL?.trim();
  return base
    ? `${base.replace(/\/+$/, '')}/live#${token}`
    : frontendUrl(`/live#${token}`);
}

/**
 * Makes a link. The token goes after `#`, which browsers never send, so it does
 * not reach an access log; the server keeps only its hash.
 */
export async function startLiveShare(
  userId: string,
  body: CreateLiveShareBody
): Promise<CreatedLiveShare> {
  const token = crypto.randomBytes(32).toString('base64url');
  const row = await createLiveShare(userId, {
    tokenHash: hashToken(token),
    activity: body.activity,
    hours: body.hours ?? LIVE_SHARE_DEFAULT_HOURS,
    showTrail: body.show_trail ?? false,
  });
  return {
    id: row.id,
    url: liveLinkUrl(token),
    expires_at: row.expires_at.toISOString(),
  };
}

/** What someone with the link sees, or null for any link that does not work. */
export async function viewLiveShare(
  token: string
): Promise<LiveShareView | null> {
  const row = await findLiveShareByTokenHash(hashToken(token));
  if (!row) return null;
  if (row.ended) return { status: 'finished' };
  return {
    status: 'live',
    activity: row.activity,
    paused: row.paused,
    position:
      row.lat === null || row.lon === null
        ? null
        : { lat: row.lat, lon: row.lon },
    seconds_since_update: row.seconds_since_update,
    elapsed_seconds: row.elapsed_seconds,
    distance_meters: row.distance_meters,
    trail: row.trail,
  };
}
