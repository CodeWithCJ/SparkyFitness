import type { PoolClient } from 'pg';
import {
  findIdentityByEmail,
  findIdentityById,
  withSystemClient,
} from '../models/accountRepository.js';
import { httpError } from '../utils/accountSecurity.js';
import { recordAccountEvent } from './accountEventService.js';

/**
 * Family Access that starts only when the other person accepts (#3006). The
 * owner gets the same answer whether or not the email has an account.
 */

export interface ShareInput {
  email: string;
  access_permissions: Record<string, boolean>;
  access_end_date: string | null;
}

interface ShareRow {
  id: string;
  owner_user_id: string;
  family_user_id: string | null;
  family_email: string;
  access_permissions: Record<string, boolean>;
  access_end_date: Date | null;
  is_active: boolean;
  is_parent_link: boolean;
  status: string | null;
}

/** When the actor is a parent of this child, the day the arrangement ends. */
export async function childEndForParent(
  client: PoolClient,
  childUserId: string,
  parentUserId: string
): Promise<Date | null> {
  const { rows } = await client.query<{ ends_at: Date }>(
    `SELECT c.ends_at FROM child_accounts c
       JOIN child_account_parents p ON p.child_user_id = c.child_user_id
      WHERE c.child_user_id = $1 AND p.parent_user_id = $2
        AND p.status = 'active' AND c.ends_at > now()`,
    [childUserId, parentUserId]
  );
  return rows[0]?.ends_at ?? null;
}

/**
 * The requested end date, no later than the limit. A value JavaScript cannot
 * read is refused: PostgreSQL accepts some, such as `infinity`.
 */
function earliest(requested: string | null, limit: Date | null): string | null {
  if (!requested) return limit?.toISOString() ?? null;
  const date = new Date(requested);
  if (Number.isNaN(date.getTime())) {
    throw httpError(400, 'Enter a valid end date.');
  }
  if (!limit) return requested;
  return (date > limit ? limit : date).toISOString();
}

/**
 * Asks to share the owner's data with an email address. A parent may do this for
 * their child; a child may not do it for themselves.
 */
export async function requestShare(
  actorUserId: string,
  ownerUserId: string,
  input: ShareInput
) {
  const owner = await findIdentityById(ownerUserId);
  if (!owner) throw httpError(404, 'Account not found.');
  const email = input.email.trim().toLowerCase();
  if (email === owner.email.toLowerCase()) {
    throw httpError(400, 'You cannot grant access to yourself.');
  }
  const target = await findIdentityByEmail(email);
  const row = await withSystemClient(async (client) => {
    let childEnd: Date | null = null;
    if (actorUserId === ownerUserId) {
      if (owner.is_restricted_child) {
        throw httpError(403, 'A parent has to add sharing for this account.');
      }
    } else {
      childEnd = await childEndForParent(client, ownerUserId, actorUserId);
      if (!childEnd) {
        throw httpError(
          403,
          'Forbidden: you cannot share data for this account.'
        );
      }
      // A parent's access is the parent link, with its checks and its end; an
      // ordinary share beside it would skip both.
      // The stored address counts only while no account is bound: a parent may
      // have changed theirs, and someone else taken the old one.
      const parent = await client.query(
        `SELECT 1 FROM child_account_parents
          WHERE child_user_id = $1
            AND (parent_user_id = $3
                 OR (parent_user_id IS NULL AND LOWER(parent_email) = $2))`,
        [ownerUserId, email, target?.id ?? null]
      );
      if (parent.rowCount) {
        throw httpError(400, 'A parent does not need a sharing rule.');
      }
    }
    const existing = await client.query(
      `SELECT 1 FROM family_access
        WHERE owner_user_id = $1 AND NOT is_parent_link
          AND (LOWER(family_email) = $2 OR family_user_id = $3)`,
      [ownerUserId, email, target?.id ?? null]
    );
    if (existing.rowCount) {
      throw httpError(409, 'You already have a sharing rule for this person.');
    }
    const { rows } = await client.query<ShareRow>(
      `INSERT INTO family_access
         (owner_user_id, family_user_id, family_email, access_permissions,
          access_end_date, is_active, status)
       VALUES ($1, $2, $3, $4, $5, false, 'pending') RETURNING *`,
      [
        ownerUserId,
        target?.id ?? null,
        email,
        input.access_permissions,
        earliest(input.access_end_date, childEnd),
      ]
    );
    return rows[0]!;
  });
  await recordAccountEvent(ownerUserId, actorUserId, 'sharing_changed', {
    action: 'requested',
    email,
  });
  return redactForOwner(row);
}

/** Before acceptance, the owner must not learn whether the email has an account. */
export function redactForOwner<T extends { status?: string | null }>(
  row: T
): T {
  if (row.status !== 'pending') return row;
  return { ...row, family_user_id: null, family_full_name: null };
}

export interface ShareUpdate {
  access_permissions?: Record<string, boolean>;
  access_end_date?: string | null;
  is_active?: boolean;
}

async function loadManageableShare(
  client: PoolClient,
  actorUserId: string,
  shareId: string
) {
  const { rows } = await client.query<ShareRow>(
    'SELECT * FROM family_access WHERE id = $1 FOR UPDATE',
    [shareId]
  );
  const share = rows[0];
  const notFound = httpError(404, 'Family access entry not found.');
  if (!share) throw notFound;
  if (share.is_parent_link) {
    throw httpError(403, 'Forbidden: parent access is managed separately.');
  }
  if (share.owner_user_id === actorUserId) {
    const owner = await findIdentityById(actorUserId, client);
    return {
      share,
      childEnd: null,
      ownerIsChild: !!owner?.is_restricted_child,
    };
  }
  const childEnd = await childEndForParent(
    client,
    share.owner_user_id,
    actorUserId
  );
  if (!childEnd) throw notFound;
  return { share, childEnd, ownerIsChild: false };
}

/** Changes permissions or the end date. It never accepts a waiting request. */
export async function updateShare(
  actorUserId: string,
  shareId: string,
  update: ShareUpdate
) {
  const row = await withSystemClient(async (client) => {
    const { share, childEnd, ownerIsChild } = await loadManageableShare(
      client,
      actorUserId,
      shareId
    );
    const waiting = share.status === 'pending' || share.status === 'accepted';
    const isActive = waiting ? undefined : update.is_active;
    if (
      ownerIsChild &&
      (update.is_active !== false || update.access_permissions)
    ) {
      throw httpError(403, 'A parent has to change sharing for this account.');
    }
    const endDate =
      childEnd && update.access_end_date !== undefined
        ? earliest(update.access_end_date, childEnd)
        : (update.access_end_date ?? null);
    const { rows } = await client.query<ShareRow>(
      `UPDATE family_access SET
          -- A client older than Social does not send its key: keep it.
          access_permissions = CASE
            WHEN $2::jsonb IS NULL THEN access_permissions
            ELSE jsonb_strip_nulls(jsonb_build_object(
                   'can_view_social', access_permissions->'can_view_social'
                 )) || $2::jsonb
          END,
          access_end_date = CASE WHEN $5::boolean THEN $3::timestamptz
                                 ELSE access_end_date END,
          is_active = COALESCE($4, is_active),
          status = CASE WHEN $4::boolean IS NULL THEN status
                        WHEN $4::boolean THEN 'active' ELSE 'inactive' END,
          updated_at = now()
        WHERE id = $1 RETURNING *`,
      [
        shareId,
        update.access_permissions ?? null,
        endDate,
        isActive ?? null,
        update.access_end_date !== undefined,
      ]
    );
    return rows[0]!;
  });
  await recordAccountEvent(row.owner_user_id, actorUserId, 'sharing_changed', {
    action: 'updated',
    email: row.family_email,
  });
  return redactForOwner(row);
}

export async function deleteShare(actorUserId: string, shareId: string) {
  const share = await withSystemClient(async (client) => {
    const loaded = await loadManageableShare(client, actorUserId, shareId);
    await client.query('DELETE FROM family_access WHERE id = $1', [shareId]);
    return loaded.share;
  });
  await recordAccountEvent(
    share.owner_user_id,
    actorUserId,
    'sharing_changed',
    {
      action: 'removed',
      email: share.family_email,
    }
  );
}

/** Requests waiting for this person to accept or decline. */
export async function listIncomingShares(userId: string) {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      from_name: string | null;
      from_email: string;
      access_permissions: Record<string, boolean>;
      access_end_date: Date | null;
    }>(
      `SELECT fa.id, p.full_name AS from_name, o.email AS from_email,
              fa.access_permissions, fa.access_end_date
         FROM family_access fa
         JOIN "user" o ON o.id = fa.owner_user_id
         LEFT JOIN profiles p ON p.id = fa.owner_user_id
         JOIN "user" me ON me.id = $1
        WHERE fa.status = 'pending' AND NOT fa.is_active AND NOT fa.is_parent_link
          AND (fa.access_end_date IS NULL OR fa.access_end_date > now())
          AND (fa.family_user_id = me.id
               OR (fa.family_user_id IS NULL
                   AND LOWER(fa.family_email) = LOWER(me.email)))
        ORDER BY fa.created_at DESC`,
      [userId]
    );
    return rows.map((row) => ({
      ...row,
      access_end_date: row.access_end_date?.toISOString() ?? null,
    }));
  });
}

export async function answerShare(
  userId: string,
  shareId: string,
  accept: boolean
): Promise<{ needsConfirmation: boolean }> {
  const me = await findIdentityById(userId);
  if (!me) throw httpError(404, 'Request not found.');
  const share = await withSystemClient(async (client) => {
    const mine = `id = $1 AND status = 'pending' AND NOT is_active AND NOT is_parent_link
      AND (family_user_id = $2
           OR (family_user_id IS NULL AND LOWER(family_email) = LOWER($3)))`;
    const params = [shareId, userId, me.email];
    if (!accept) {
      const { rows } = await client.query<ShareRow>(
        `DELETE FROM family_access WHERE ${mine} RETURNING *`,
        params
      );
      return rows[0];
    }
    // An address nobody verified could have been registered by anyone, so the
    // owner has to confirm who accepted.
    const { rows } = await client.query<ShareRow>(
      `UPDATE family_access SET
          status = CASE WHEN $4::boolean THEN 'active' ELSE 'accepted' END,
          is_active = $4::boolean,
          family_user_id = $2, updated_at = now()
        WHERE ${mine} RETURNING *`,
      [...params, me.email_verified]
    );
    return rows[0];
  });
  if (!share) throw httpError(404, 'Request not found.');
  await recordAccountEvent(share.owner_user_id, userId, 'sharing_changed', {
    action: accept ? 'accepted' : 'declined',
    email: me.email,
  });
  return { needsConfirmation: accept && !share.is_active };
}

/** The owner confirms someone whose email the server could not verify. */
export async function confirmShare(
  actorUserId: string,
  shareId: string
): Promise<void> {
  const share = await withSystemClient(async (client) => {
    const loaded = await loadManageableShare(client, actorUserId, shareId);
    if (loaded.ownerIsChild) {
      throw httpError(403, 'A parent has to confirm this for this account.');
    }
    const { rows } = await client.query<ShareRow>(
      `UPDATE family_access SET status = 'active', is_active = true, updated_at = now()
        WHERE id = $1 AND status = 'accepted' RETURNING *`,
      [shareId]
    );
    return rows[0];
  });
  if (!share) throw httpError(404, 'Request not found.');
  await recordAccountEvent(
    share.owner_user_id,
    actorUserId,
    'sharing_changed',
    {
      action: 'confirmed',
      email: share.family_email,
    }
  );
}
