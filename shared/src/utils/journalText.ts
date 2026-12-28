import { addDays, dayOfWeek } from './timezone.ts';

/** Markdown link prefix for a stored journal picture. */
export const JOURNAL_PHOTO_REF_PREFIX = '/api/v2/journal/photos/file/';

/** Markdown image link for one stored picture. */
export function journalPhotoPath(photoId: string): string {
  return `${JOURNAL_PHOTO_REF_PREFIX}${photoId}`;
}

const UUID_PATTERN =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const JOURNAL_PHOTO_SRC_RE = new RegExp(
  `^${JOURNAL_PHOTO_REF_PREFIX}(${UUID_PATTERN})$`
);

/** Photo id from a stored journal picture URL, or null for any other URL. */
export function journalPhotoIdFromSrc(
  src: string | null | undefined
): string | null {
  if (!src) return null;
  const match = JOURNAL_PHOTO_SRC_RE.exec(src.trim());
  return match?.[1] ?? null;
}

const JOURNAL_PHOTO_MARKDOWN_RE = new RegExp(
  `\\]\\(${JOURNAL_PHOTO_REF_PREFIX}(${UUID_PATTERN})(?:\\s+"[^"]*")?\\)`,
  'gi'
);

/** Every photo id referenced by the Markdown, in order, without duplicates. */
export function journalEntryPhotoIds(markdown: string): string[] {
  const ids: string[] = [];
  for (const match of markdown.matchAll(JOURNAL_PHOTO_MARKDOWN_RE)) {
    const id = match[1];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The words of an entry without its Markdown marks, for previews and counts. */
export function journalPlainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*-{3,}[ \t]*$/gm, '')
    .replace(
      /^[ \t]*(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s*|[-*+]\s+|\d+\.\s+)/gm,
      ''
    )
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s.,!?;:)]|$)/gm, '$1$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Number of words in an entry's Markdown. */
export function journalWordCount(markdown: string): number {
  const text = journalPlainText(markdown);
  return text ? text.split(/\s+/).length : 0;
}

/** Monday and Sunday of the week that holds `today`. */
export function journalWeekRange(today: string): {
  start: string;
  end: string;
} {
  const day = dayOfWeek(today); // 0 = Sunday, 1 = Monday
  const daysFromMonday = (day + 6) % 7;
  const start = addDays(today, -daysFromMonday);
  return { start, end: addDays(start, 6) };
}

/** Consecutive days with a saved entry, ending today or yesterday. */
export function journalStreakDays(
  savedDays: Iterable<string>,
  today: string
): number {
  const days = new Set(savedDays);
  let cursor = days.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/** The 30 calendar days ending on `today`, oldest first. */
export function journalLast30Days(today: string): string[] {
  return Array.from({ length: 30 }, (_, index) => addDays(today, index - 29));
}
