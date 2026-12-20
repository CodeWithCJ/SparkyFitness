/**
 * Splits free text (an exercise description, a note) into plain parts and
 * http(s) links, so web and mobile can show the links as tappable without
 * rendering the text as markdown or HTML (#3511). Only http and https
 * addresses become links; anything else stays text.
 */
export interface TextLinkPart {
  text: string;
  /** Set when this part is a link; the address to open. */
  href?: string;
}

const URL_PATTERN = /https?:\/\/[^\s<>"]+/gi;
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', "'", '"']);
const CLOSING_TO_OPENING: Record<string, string> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

/**
 * A link found in prose, without what ends the sentence: trailing
 * punctuation, and a closing bracket the address did not open itself, as in
 * "(see https://example.com)" or "[https://example.com]". One pass from the
 * end with running bracket counts, so a long run of punctuation or brackets
 * costs linear time.
 */
function trimLink(raw: string): string {
  const open: Record<string, number> = { '(': 0, '[': 0, '{': 0 };
  const close: Record<string, number> = { ')': 0, ']': 0, '}': 0 };
  for (const char of raw) {
    if (char in open) open[char]! += 1;
    else if (char in close) close[char]! += 1;
  }
  let end = raw.length;
  while (end > 0) {
    const char = raw[end - 1]!;
    if (TRAILING_PUNCTUATION.has(char)) {
      end -= 1;
      continue;
    }
    const opening = CLOSING_TO_OPENING[char];
    if (opening != null && close[char]! > open[opening]!) {
      close[char]! -= 1;
      end -= 1;
      continue;
    }
    break;
  }
  return raw.slice(0, end);
}

export function splitTextLinks(text: string): TextLinkPart[] {
  const parts: TextLinkPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    const link = trimLink(match[0]);
    if (!/^https?:\/\/[^/?#]+/i.test(link)) continue;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: link, href: link });
    last = start + link.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
