/** What every Social service needs: who is asking, limits and the word list. */
import {
  containsBlockedWord,
  parseBlockedWords,
  type SocialPerson,
} from '@workspace/shared';
import type { DatabaseClient } from '../../db/clientScope.js';
import { withClient, withTransaction } from '../../db/clientScope.js';
import rateLimitWindowRepository from '../../models/rateLimitWindowRepository.js';
import * as socialRepository from '../../models/socialRepository.js';
import { SocialError } from './socialError.js';

export const asUser = <T>(
  userId: string,
  operation: (db: DatabaseClient) => Promise<T>
) => withClient({ targetUserId: userId, actorUserId: userId }, operation);

/**
 * A write: one transaction, so a change and what goes with it (a notification,
 * a removed card) are saved together, and not while anyone in `alsoLock` or the
 * writer is leaving Social. Call `requireViewer` inside `operation`.
 */
export const asWriter = <T>(
  userId: string,
  operation: (db: DatabaseClient) => Promise<T>,
  alsoLock: string[] = []
) =>
  withTransaction({ targetUserId: userId, actorUserId: userId }, async (db) => {
    for (const id of [...new Set([userId, ...alsoLock])].sort()) {
      await socialRepository.lockSocialUser(db, id, 'shared');
    }
    return operation(db);
  });

export interface ViewerRow {
  handle: string;
  display_name: string;
  hide_nutrition: boolean;
  is_child: boolean;
  /** Changes when someone leaves Social and joins again. */
  joined_at: string;
}

export async function findViewer(
  db: DatabaseClient,
  userId: string
): Promise<ViewerRow | null> {
  const { rows } = await db.query<ViewerRow>(
    `SELECT handle, display_name, hide_nutrition, created_at::text AS joined_at,
            public.social_is_child(user_id) AS is_child
       FROM public.social_profiles WHERE user_id = $1`,
    [userId]
  );
  return rows[0] ?? null;
}

export async function requireViewer(
  db: DatabaseClient,
  userId: string
): Promise<ViewerRow> {
  const viewer = await findViewer(db, userId);
  if (!viewer) {
    throw new SocialError(403, 'SOCIAL_NOT_JOINED', 'Join Social first');
  }
  return viewer;
}

export async function assertAllowedText(
  ...texts: (string | null | undefined)[]
): Promise<void> {
  const { blocked_words } = await socialRepository.getSettings();
  const words = parseBlockedWords(blocked_words);
  if (texts.some((text) => text && containsBlockedWord(text, words))) {
    throw new SocialError(
      400,
      'SOCIAL_BLOCKED_WORD',
      'This text uses a word the server does not allow'
    );
  }
}

const HOUR = 60 * 60 * 1000;
const LIMITS = {
  post: { max: 30, windowMs: HOUR },
  comment: { max: 120, windowMs: HOUR },
  /** Posts and comments together: an edit can mention people too. */
  edit: { max: 120, windowMs: HOUR },
  follow: { max: 60, windowMs: HOUR },
  report: { max: 20, windowMs: 24 * HOUR },
};

export async function rateLimit(
  kind: keyof typeof LIMITS,
  userId: string
): Promise<void> {
  const { max, windowMs } = LIMITS[kind];
  const { count } = await rateLimitWindowRepository.hit(
    `social-${kind}|${userId}`,
    windowMs
  );
  if (count > max) {
    throw new SocialError(
      429,
      'SOCIAL_RATE_LIMITED',
      'That is a lot in a short time. Try again later.'
    );
  }
}

export const toPerson = (row: {
  user_id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
}): SocialPerson => ({
  user_id: row.user_id,
  handle: row.handle,
  display_name: row.display_name,
  avatar_url: row.avatar_url,
});

export const encodeCursor = (time: string, id: string): string =>
  Buffer.from(`${time}|${id}`).toString('base64url');

const CURSOR =
  /^((\d{4})-(\d{2})-(\d{2}) (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?[+-]\d{2}(?::\d{2}){0,2})\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

function isRealDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function decodeCursor(
  cursor: string | undefined
): { time: string; id: string } | undefined {
  if (!cursor) return undefined;
  const match = CURSOR.exec(Buffer.from(cursor, 'base64url').toString());
  if (
    !match ||
    !isRealDay(Number(match[2]), Number(match[3]), Number(match[4]))
  ) {
    throw new SocialError(400, 'SOCIAL_INVALID_CURSOR', 'Invalid cursor');
  }
  return { time: match[1]!, id: match[5]! };
}
