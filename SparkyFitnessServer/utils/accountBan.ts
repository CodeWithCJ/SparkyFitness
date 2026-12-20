/**
 * True while a deactivated/banned account's restriction is in effect.
 * An expired ban counts as unset; an unreadable expiry fails closed.
 */
export function isAccountBanned(user: Record<string, unknown>): boolean {
  if (user.banned !== true) return false;
  const expires = user.banExpires ?? user.ban_expires;
  if (expires === null || expires === undefined || expires === '') return true;
  const expiresAt =
    expires instanceof Date
      ? expires.getTime()
      : new Date(expires as string | number).getTime();
  if (!Number.isFinite(expiresAt)) return true;
  return expiresAt > Date.now();
}
