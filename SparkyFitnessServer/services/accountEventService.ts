import { log } from '../config/logging.js';
import { withSystemClient } from '../models/accountRepository.js';

export type AccountEventType =
  | 'account_opened'
  | 'admin_signed_in'
  | 'admin_action'
  | 'parent_action'
  | 'sharing_changed'
  | 'recovery';

export const ACCOUNT_HISTORY_MONTHS = 12;

/**
 * Adds one line to a person's account history. Never throws: a history write
 * must not fail the action it records.
 */
export async function recordAccountEvent(
  userId: string,
  actorUserId: string | null,
  eventType: AccountEventType,
  details: Record<string, unknown> = {}
): Promise<boolean> {
  try {
    await withSystemClient((client) =>
      client.query(
        `INSERT INTO account_security_events (user_id, actor_user_id, event_type, details)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, actor_user_id, event_type, event_day)
           WHERE event_type IN ('account_opened', 'admin_signed_in') DO NOTHING`,
        [userId, actorUserId, eventType, details]
      )
    );
    return true;
  } catch (error: unknown) {
    log('error', `Could not record account history for ${userId}:`, error);
    return false;
  }
}

// Saves a database write on every request of an open session. The unique index
// is what guarantees one row a day; this only remembers what was already sent.
const seenToday = new Set<string>();
let seenDay = '';

/** Records, once a day, that someone else worked in this account. */
export function noteAccountAccess(
  userId: string,
  actorUserId: string,
  eventType: 'account_opened' | 'admin_signed_in' = 'account_opened'
): void {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== seenDay) {
    seenDay = day;
    seenToday.clear();
  }
  const key = `${userId}|${actorUserId}|${eventType}`;
  if (seenToday.has(key)) return;
  seenToday.add(key);
  void recordAccountEvent(userId, actorUserId, eventType).then((written) => {
    // A failed write is tried again on the next access.
    if (!written) seenToday.delete(key);
  });
}

export async function listAccountHistory(userId: string) {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      event_type: string;
      actor_name: string | null;
      actor_email: string | null;
      details: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT e.id, e.event_type, p.full_name AS actor_name,
              u.email AS actor_email, e.details, e.created_at
         FROM account_security_events e
         LEFT JOIN "user" u ON u.id = e.actor_user_id
         LEFT JOIN profiles p ON p.id = e.actor_user_id
        WHERE e.user_id = $1
        ORDER BY e.created_at DESC
        LIMIT 200`,
      [userId]
    );
    return rows.map((row) => ({
      ...row,
      created_at: row.created_at.toISOString(),
    }));
  });
}

export async function purgeOldAccountEvents(): Promise<void> {
  await withSystemClient((client) =>
    client.query(
      `DELETE FROM account_security_events
        WHERE created_at < now() - make_interval(months => $1)`,
      [ACCOUNT_HISTORY_MONTHS]
    )
  );
}
