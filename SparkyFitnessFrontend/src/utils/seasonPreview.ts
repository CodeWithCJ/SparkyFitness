import type { Season } from '@workspace/shared';

const KEY = 'sparky.seasonPreview';

const asSeason = (value: string | null): Season | null =>
  value === 'christmas' || value === 'newYear' ? value : null;

/**
 * Development builds only: `?season=christmas` or `?season=newYear` shows that
 * day's splash and particles, and keeps them while moving around the tab.
 * `?season=off` ends it.
 */
export function readSeasonPreview(search: string): Season | null {
  if (process.env['NODE_ENV'] === 'production') return null;
  const asked = new URLSearchParams(search).get('season');
  try {
    if (asked !== null) {
      if (asSeason(asked)) window.sessionStorage.setItem(KEY, asked);
      else window.sessionStorage.removeItem(KEY);
    }
    return asSeason(window.sessionStorage.getItem(KEY));
  } catch {
    return asSeason(asked);
  }
}
