/**
 * Zero-dependency incremental XML tokenizer, tailored for streaming large
 * XML documents (the BLS main worksheet inflates to ~95 MB of XML) with
 * bounded memory, in the same spirit as utils/xmlParser.ts (which parses
 * whole documents) and utils/zipUtils.ts. No external dependencies.
 *
 * The tokenizer is push-based: feed it decoded text chunks and it emits
 * open/close/tag events plus text runs. Tags may span chunk boundaries;
 * text is emitted as early as possible. Element names are reported by their
 * local name (namespace prefix stripped); attribute names keep their raw
 * qualified form. Comments, processing instructions and DOCTYPE-ish
 * declarations are skipped; CDATA sections are emitted as raw text.
 *
 * This is not a validating parser: it assumes well-formed input and throws
 * on a truncated tag at end of stream.
 */

export type XmlStreamEvent =
  | {
      kind: 'open';
      name: string;
      attributes: Record<string, string>;
      selfClosing: boolean;
    }
  | { kind: 'close'; name: string }
  | {
      kind: 'text';
      text: string;
      /**
       * Set on the content of a CDATA section: its text is literal, so
       * callers must not entity-decode it (ordinary text still needs it).
       */
      cdata?: true;
    };

/**
 * Most characters the tokenizer retains for one unfinished construct (a tag, a
 * comment, a CDATA section). Every feed re-searches the retained construct
 * from its start, so without a cap a huge never-terminated comment makes the
 * total work grow quadratically with its size. Real tags, comments and
 * string items are far smaller.
 */
export const MAX_RETAINED_CONSTRUCT_CHARS = 4 * 1024 * 1024;

function localName(name: string): string {
  const colon = name.indexOf(':');
  return colon === -1 ? name : name.slice(colon + 1);
}

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

/** Parses the inside of an open tag (without the angle brackets). */
function parseOpenTag(body: string): {
  name: string;
  attributes: Record<string, string>;
} {
  const attributes: Record<string, string> = {};
  const n = body.length;
  let i = 0;
  while (i < n && !isWhitespace(body[i])) i++;
  const name = body.slice(0, i);
  while (i < n) {
    while (i < n && isWhitespace(body[i])) i++;
    if (i >= n) break;
    const nameStart = i;
    while (i < n && !isWhitespace(body[i]) && body[i] !== '=') i++;
    const attrName = body.slice(nameStart, i);
    while (i < n && isWhitespace(body[i])) i++;
    if (body[i] === '=') {
      i++;
      while (i < n && isWhitespace(body[i])) i++;
      const quote = body[i];
      if (quote === '"' || quote === "'") {
        i++;
        const valueStart = i;
        while (i < n && body[i] !== quote) i++;
        attributes[attrName] = body.slice(valueStart, i);
        i++;
      } else {
        const valueStart = i;
        while (i < n && !isWhitespace(body[i])) i++;
        attributes[attrName] = body.slice(valueStart, i);
      }
    } else if (attrName) {
      attributes[attrName] = '';
    }
  }
  return { name, attributes };
}

export class XmlStreamTokenizer {
  private buf = '';

  /**
   * Feeds a decoded text chunk and returns the events it completes. Any
   * incomplete trailing tag is retained internally until the next feed.
   */
  feed(chunk: string): XmlStreamEvent[] {
    this.buf += chunk;
    const buf = this.buf;
    const events: XmlStreamEvent[] = [];
    let pos = 0;

    while (pos < buf.length) {
      const lt = buf.indexOf('<', pos);
      if (lt === -1) {
        // No tag start in the rest: it is all text (a raw '<' always opens
        // a tag in well-formed XML).
        events.push({ kind: 'text', text: buf.slice(pos) });
        pos = buf.length;
        break;
      }
      if (lt > pos) {
        events.push({ kind: 'text', text: buf.slice(pos, lt) });
      }

      if (buf.startsWith('<!--', lt)) {
        const end = buf.indexOf('-->', lt + 4);
        if (end === -1) {
          pos = lt; // keep the incomplete comment; text before it was emitted
          break;
        }
        pos = end + 3;
        continue;
      }
      if (buf.startsWith('<![CDATA[', lt)) {
        const end = buf.indexOf(']]>', lt + 9);
        if (end === -1) {
          pos = lt;
          break;
        }
        events.push({
          kind: 'text',
          text: buf.slice(lt + 9, end),
          cdata: true,
        });
        pos = end + 3;
        continue;
      }
      if (buf.startsWith('<?', lt)) {
        const end = buf.indexOf('?>', lt + 2);
        if (end === -1) {
          pos = lt;
          break;
        }
        pos = end + 2;
        continue;
      }
      if (buf.startsWith('<!', lt)) {
        const end = buf.indexOf('>', lt + 2);
        if (end === -1) {
          pos = lt;
          break;
        }
        pos = end + 1;
        continue;
      }

      // Open or close tag: find the closing '>', ignoring '>' inside
      // quoted attribute values.
      let gt = -1;
      let quote = '';
      for (let i = lt + 1; i < buf.length; i++) {
        const ch = buf[i];
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          gt = i;
          break;
        }
      }
      if (gt === -1) {
        pos = lt; // keep the incomplete tag; text before it was emitted
        break;
      }

      const inner = buf.slice(lt + 1, gt);
      pos = gt + 1;
      if (inner.startsWith('/')) {
        events.push({ kind: 'close', name: localName(inner.slice(1).trim()) });
      } else {
        const selfClosing = inner.endsWith('/');
        const body = selfClosing ? inner.slice(0, -1) : inner;
        const { name, attributes } = parseOpenTag(body);
        events.push({
          kind: 'open',
          name: localName(name),
          attributes,
          selfClosing,
        });
      }
    }

    this.buf = buf.slice(pos);
    if (this.buf.length > MAX_RETAINED_CONSTRUCT_CHARS) {
      this.buf = '';
      throw new Error(
        'Invalid XML: an unfinished tag, comment or CDATA section exceeds the size limit'
      );
    }
    return events;
  }

  /**
   * Flushes the tokenizer at end of stream. Throws when a tag is truncated.
   */
  end(): XmlStreamEvent[] {
    const rest = this.buf;
    this.buf = '';
    if (rest.includes('<')) {
      throw new Error('Invalid XML: truncated tag at end of stream');
    }
    return rest.length > 0 ? [{ kind: 'text', text: rest }] : [];
  }
}

/** Decodes the predefined XML entities and numeric character references. */
export function decodeXmlEntities(value: string): string {
  // One pass over every reference, so the text a reference produces is never
  // decoded again (&#38;lt; is the literal text "&lt;", not "<"). Code points
  // above the Unicode range would make String.fromCodePoint throw a raw
  // RangeError; invalid references are left as-is instead.
  return value.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(quot|apos|lt|gt|amp));/g,
    (
      match,
      hex: string | undefined,
      dec: string | undefined,
      name?: string
    ) => {
      if (name !== undefined) return NAMED_ENTITIES[name] ?? match;
      const codePoint =
        hex !== undefined
          ? Number.parseInt(hex, 16)
          : Number.parseInt(dec ?? '', 10);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    }
  );
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  amp: '&',
};
