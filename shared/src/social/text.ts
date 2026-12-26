/** Rules for what people type in Social: mentions and the blocked-word list. */

export const SOCIAL_HANDLE_PATTERN = /^[a-z0-9_]{3,30}$/;

export const SOCIAL_MAX_MENTIONS = 10;

/**
 * Code, links and web addresses are matched first, so an `@name` inside one is
 * left alone. A rich text editor stores `@a_b` as `@a\_b`, so both are read.
 * A link's text and address are bounded, so a run of `[` cannot make the scan
 * slow.
 */
const MENTION_SCAN =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|(?:^|\n\n)(?: {4}|\t)[^\n]*(?:\n(?: {4}|\t)[^\n]*)*|`[^`\n]+`|\[(?:\\.|[^\][\\]){0,1000}\]\([^)\n]{0,2000}\)|https?:\/\/\S+)|(^|[^a-z0-9_@./\\])@((?:\\_|[a-z0-9_])+)/gi;

/** A handle written so that Markdown shows its underscores. */
export const escapeHandle = (handle: string): string =>
  handle.replace(/[\\_]/g, '\\$&');

/** `@handle` as written in Markdown, or null when it cannot be a handle. */
function readHandle(written: string): string | null {
  const handle = written.replace(/\\_/g, '_').toLowerCase();
  return SOCIAL_HANDLE_PATTERN.test(handle) ? handle : null;
}

/** The handles mentioned in a text, lowercased, without repeats. */
export function extractMentions(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(MENTION_SCAN)) {
    const handle = match[3] ? readHandle(match[3]) : null;
    if (handle) found.add(handle);
    if (found.size === SOCIAL_MAX_MENTIONS) break;
  }
  return [...found];
}

const PROFILE_PATH = '/social/u/';

/** Turns each `@handle` of a Markdown text into a link to that profile. */
export function linkMentions(markdown: string): string {
  return markdown.replace(
    MENTION_SCAN,
    (whole: string, skip?: string, before?: string, written?: string) => {
      const handle = written ? readHandle(written) : null;
      if (skip || !written || !handle) return whole;
      const label = escapeHandle(written.replace(/\\/g, ''));
      return `${before ?? ''}[@${label}](${PROFILE_PATH}${handle})`;
    }
  );
}

/** The handle behind a link made by `linkMentions`, else null. */
export function mentionedHandle(href: string | undefined): string | null {
  if (!href?.startsWith(PROFILE_PATH)) return null;
  const handle = href.slice(PROFILE_PATH.length);
  return SOCIAL_HANDLE_PATTERN.test(handle) ? handle : null;
}

/** The admin's list, one word or phrase per line. */
export function parseBlockedWords(list: string | null | undefined): string[] {
  return (list ?? '')
    .split('\n')
    .map((word) => word.trim().toLocaleLowerCase())
    .filter(Boolean);
}

/** True when the text holds a blocked word or phrase as a whole word. */
export function containsBlockedWord(
  text: string,
  blockedWords: readonly string[]
): boolean {
  if (blockedWords.length === 0) return false;
  const normalize = (value: string) =>
    ` ${value
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim()} `;
  const haystack = normalize(text);
  return blockedWords.some((word) => {
    const needle = normalize(word);
    return needle.trim() !== '' && haystack.includes(needle);
  });
}
