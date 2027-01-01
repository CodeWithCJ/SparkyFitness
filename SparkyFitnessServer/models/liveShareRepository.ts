import type {
  LiveShareActivity,
  LiveShareTrailPoint,
  UpdateLiveShareBody,
} from '@workspace/shared';
import { LIVE_SHARE_MAX_TRAIL_POINTS } from '@workspace/shared';
import { withClient, withTransaction } from '../db/clientScope.js';
import { withSystemClient } from './accountRepository.js';

/** A link works while its time is not up and its recording has not ended. */
const OPEN = 'ended_at IS NULL AND expires_at > now()';

export interface LiveShareViewRow {
  activity: LiveShareActivity;
  ended: boolean;
  paused: boolean;
  lat: number | null;
  lon: number | null;
  seconds_since_update: number | null;
  elapsed_seconds: number | null;
  distance_meters: number | null;
  trail: LiveShareTrailPoint[];
}

/** Makes a link, deleting the owner's earlier ones that still hold a position. */
export async function createLiveShare(
  userId: string,
  share: {
    tokenHash: string;
    activity: LiveShareActivity;
    hours: number;
    showTrail: boolean;
  }
): Promise<{ id: string; expires_at: Date }> {
  return withTransaction({ targetUserId: userId }, async (client) => {
    // One create at a time per owner, so two requests cannot both keep a link.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `live_share:${userId}`,
    ]);
    await client.query(
      `DELETE FROM live_shares
        WHERE user_id = $1 AND (ended_at IS NULL OR expires_at <= now())`,
      [userId]
    );
    const { rows } = await client.query<{ id: string; expires_at: Date }>(
      `INSERT INTO live_shares
         (user_id, token_hash, activity, show_trail, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5))
       RETURNING id, expires_at`,
      [userId, share.tokenHash, share.activity, share.showTrail, share.hours]
    );
    return rows[0]!;
  });
}

/** Replaces the position. False when the link no longer works. */
export async function updateLiveShare(
  userId: string,
  id: string,
  update: UpdateLiveShareBody
): Promise<boolean> {
  const { position } = update;
  const point = position
    ? JSON.stringify([update.trail_gap ? { ...position, gap: true } : position])
    : '[]';
  const { rowCount } = await withClient({ targetUserId: userId }, (client) =>
    client.query(
      `UPDATE live_shares
          SET lat = COALESCE($3::float8, lat),
              lon = COALESCE($4::float8, lon),
              paused = $5,
              elapsed_seconds = $6,
              distance_meters = $7,
              trail = CASE
                WHEN show_trail AND $8
                     AND jsonb_array_length(trail) < $9
                     AND trail -> -1 IS DISTINCT FROM $10::jsonb -> 0
                THEN trail || $10::jsonb ELSE trail END,
              activity = $11,
              updated_at = CASE WHEN $3::float8 IS NULL THEN updated_at
                ELSE now() - make_interval(secs => $12) END
        WHERE id = $1 AND user_id = $2 AND ${OPEN}`,
      [
        id,
        userId,
        position?.lat ?? null,
        position?.lon ?? null,
        update.paused,
        update.elapsed_seconds,
        update.distance_meters,
        position !== null && update.on_trail,
        LIVE_SHARE_MAX_TRAIL_POINTS,
        point,
        update.activity,
        update.position_age_seconds,
      ]
    )
  );
  return (rowCount ?? 0) > 0;
}

/**
 * The recording ended: erases where the person was. The bare row stays until
 * its time is up, so an open page can say "Finished".
 */
export async function finishLiveShare(
  userId: string,
  id: string
): Promise<void> {
  await withClient({ targetUserId: userId }, (client) =>
    client.query(
      `UPDATE live_shares
          SET ended_at = now(), updated_at = NULL, lat = NULL, lon = NULL,
              paused = FALSE, elapsed_seconds = NULL, distance_meters = NULL,
              trail = '[]'::jsonb
        WHERE id = $1 AND user_id = $2 AND ended_at IS NULL`,
      [id, userId]
    )
  );
}

export async function deleteLiveShare(
  userId: string,
  id: string
): Promise<void> {
  await withClient({ targetUserId: userId }, (client) =>
    client.query('DELETE FROM live_shares WHERE id = $1 AND user_id = $2', [
      id,
      userId,
    ])
  );
}

/**
 * The one read a visitor without an account may cause, so it runs on the system
 * client: a single row by the hash of the link, only while it works and the
 * admin allows sharing, and never whose it is.
 */
export async function findLiveShareByTokenHash(
  tokenHash: string
): Promise<LiveShareViewRow | null> {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<LiveShareViewRow>(
      `SELECT activity, ended_at IS NOT NULL AS ended, paused, lat, lon,
              EXTRACT(EPOCH FROM now() - updated_at)::float8 AS seconds_since_update,
              elapsed_seconds, distance_meters, trail
         FROM live_shares
        WHERE token_hash = $1 AND expires_at > now()
          AND EXISTS (SELECT 1 FROM global_settings
                       WHERE id = 1 AND enable_live_sharing)`,
      [tokenHash]
    );
    return rows[0] ?? null;
  });
}

/** Removes links whose time is up, and every link while sharing is off. */
export async function deleteExpiredLiveShares(): Promise<number> {
  return withSystemClient(async (client) => {
    const { rowCount } = await client.query(
      `DELETE FROM live_shares
        WHERE expires_at <= now()
           OR EXISTS (SELECT 1 FROM global_settings
                       WHERE id = 1 AND NOT enable_live_sharing)`
    );
    return rowCount ?? 0;
  });
}
