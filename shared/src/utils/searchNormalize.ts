const EXTRA_LATIN_FOLD: Record<string, string> = {
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
};

const EXTRA_LATIN_REGEX = /[øłđðþßæœ]/g;

/**
 * Normalizes text for diacritic- and case-insensitive search matching.
 * Strips combining diacritical marks via Unicode NFD and folds common
 * non-decomposing Latin characters so `"maca"` matches `"Maçã"`.
 */
export function normalizeSearchText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(EXTRA_LATIN_REGEX, (ch) => EXTRA_LATIN_FOLD[ch] ?? ch);
}

/**
 * Returns true when every whitespace-delimited term in `query` appears in `haystack`
 * ignoring case and diacritics.
 */
export function matchesNormalizedSearch(
  haystack: string | null | undefined,
  query: string | null | undefined
): boolean {
  const q = normalizeSearchText(query).trim();
  if (!q) return true;
  const target = normalizeSearchText(haystack);
  const terms = q.split(/\s+/).filter(Boolean);
  return terms.every((term) => target.includes(term));
}
