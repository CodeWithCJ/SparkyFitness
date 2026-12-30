import { parseMealShareCode } from '@workspace/shared';

/** The page a meal share link opens; the code rides in the fragment. */
export const SHARED_MEAL_PATH = '/foods/shared-meal';

/**
 * The link an owner sends. The code is in the fragment (after `#`), so it is
 * never sent to the server in a request line or written to proxy logs.
 */
export function sharedMealLink(origin: string, code: string): string {
  return `${origin}${SHARED_MEAL_PATH}#${code}`;
}

/** Where a link opened while signed out waits for the sign-in. */
const PENDING_KEY = 'sparky.meals.pendingShare';
/** A kept code is dropped after this long, so it never reaches a later sign-in. */
export const PENDING_SHARE_MAX_AGE_MS = 30 * 60 * 1000;

/**
 * Keeps the code of a link opened while signed out, so it can be opened after
 * sign-in. Session storage stays in this tab and the code never goes into a
 * query parameter; it is stamped, and sign-out clears it.
 */
export function rememberPendingShare(hash: string, now = Date.now()): boolean {
  const code = parseMealShareCode(hash);
  if (!code) return false;
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ code, savedAt: now }));
    return true;
  } catch {
    // Storage blocked: the person opens the link again after signing in.
    return false;
  }
}

/** Forgets a kept code (on sign-out). */
export function clearPendingShare(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing kept, or storage blocked.
  }
}

/** The code kept by rememberPendingShare, if still fresh; removed as it is read. */
export function takePendingShare(now = Date.now()): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(PENDING_KEY);
    const kept = JSON.parse(raw) as { code?: unknown; savedAt?: unknown };
    if (
      typeof kept.code !== 'string' ||
      typeof kept.savedAt !== 'number' ||
      now - kept.savedAt > PENDING_SHARE_MAX_AGE_MS ||
      now < kept.savedAt
    )
      return null;
    return parseMealShareCode(kept.code);
  } catch {
    return null;
  }
}
