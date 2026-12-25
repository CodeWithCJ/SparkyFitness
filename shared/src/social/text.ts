/** Rules for what people type in Social: mentions and the blocked-word list. */

export const SOCIAL_HANDLE_PATTERN = /^[a-z0-9_]{3,30}$/;

const MENTION_PATTERN = /(^|[^a-z0-9_@./])@([a-z0-9_]{3,30})(?![a-z0-9_])/gi;
export const SOCIAL_MAX_MENTIONS = 10;

/** The handles mentioned in a text, lowercased, without repeats. */
export function extractMentions(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(MENTION_PATTERN)) {
    found.add(match[2]!.toLowerCase());
    if (found.size === SOCIAL_MAX_MENTIONS) break;
  }
  return [...found];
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
