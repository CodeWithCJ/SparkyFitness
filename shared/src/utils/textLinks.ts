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
const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/;

/** A link found in prose, without the punctuation that ends the sentence. */
function trimLink(raw: string): string {
  let link = raw.replace(TRAILING_PUNCTUATION, '');
  // "(see https://example.com)": the closing bracket belongs to the sentence
  // unless the address opened one itself.
  while (
    link.endsWith(')') &&
    (link.match(/\)/g) ?? []).length > (link.match(/\(/g) ?? []).length
  ) {
    link = link.slice(0, -1).replace(TRAILING_PUNCTUATION, '');
  }
  return link;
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
