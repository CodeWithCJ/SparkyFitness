/**
 * A request path as Better Auth will read it: dot segments resolved, repeated
 * slashes and a trailing slash dropped, percent escapes decoded, lower case.
 * Route checks made on the raw path (`/api/auth/x/../admin/...`,
 * `/api/auth/%61dmin/...`) disagree with where the request really goes.
 * Returns null for a path that cannot be read; callers treat that as
 * restricted.
 */
export function canonicalAuthPath(rawPath: string): string | null {
  try {
    const pathname = new URL(rawPath, 'http://localhost').pathname;
    const decoded = decodeURIComponent(pathname);
    return (
      decoded.replace(/\/+/g, '/').replace(/\/+$/, '').toLowerCase() || '/'
    );
  } catch {
    return null;
  }
}
