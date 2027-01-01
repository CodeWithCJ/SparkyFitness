/**
 * Fast, lightweight, zero-dependency streaming XML parser tailored for C-CDA / HL7 documents.
 * Extracts elements, attributes, namespaces, and text safely without external dependencies.
 */

export interface XmlNode {
  tag: string;
  localName: string;
  namespace?: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
}

/**
 * Elements still allowed across several documents of one request, so a ZIP of
 * many documents cannot restart the per-document allowance for each entry.
 */
export interface XmlElementBudget {
  remaining: number;
}

/** The most elements one document may hold unless the caller allows more. */
const DEFAULT_MAX_ELEMENT_COUNT = 200_000;

export function parseXml(
  xmlString: string,
  sharedBudget?: XmlElementBudget,
  maxElementCount = DEFAULT_MAX_ELEMENT_COUNT
): XmlNode {
  const MAX_XML_CHARS = 10 * 1024 * 1024;
  if (xmlString.length > MAX_XML_CHARS) {
    throw new Error('Failed to parse XML: document exceeds maximum size');
  }

  // Single forward scan: skip declarations and comments without backtracking.
  let cleanXml = '';
  let cursor = 0;
  while (cursor < xmlString.length) {
    const lt = xmlString.indexOf('<', cursor);
    if (lt === -1) {
      cleanXml += xmlString.slice(cursor);
      break;
    }
    cleanXml += xmlString.slice(cursor, lt);
    if (xmlString.startsWith('<?', lt)) {
      const piEnd = xmlString.indexOf('?>', lt + 2);
      cursor = piEnd === -1 ? xmlString.length : piEnd + 2;
      continue;
    }
    if (xmlString.startsWith('<![CDATA[', lt)) {
      const cdataEnd = xmlString.indexOf(']]>', lt + 9);
      const end = cdataEnd === -1 ? xmlString.length : cdataEnd + 3;
      cleanXml += xmlString.slice(lt, end);
      cursor = end;
      continue;
    }
    if (xmlString.startsWith('<!--', lt)) {
      const commentEnd = xmlString.indexOf('-->', lt + 4);
      cursor = commentEnd === -1 ? xmlString.length : commentEnd + 3;
      continue;
    }
    cleanXml += '<';
    cursor = lt + 1;
  }
  cleanXml = cleanXml.trim();

  let pos = 0;
  const len = cleanXml.length;

  function skipWhitespace() {
    while (pos < len && /\s/.test(cleanXml[pos])) {
      pos++;
    }
  }

  function parseAttributes(attrStr: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    let i = 0;
    const n = attrStr.length;

    while (i < n) {
      // Skip whitespace
      while (i < n && /\s/.test(attrStr[i])) {
        i++;
      }
      if (i >= n) break;

      // Read attribute name
      const nameStart = i;
      while (i < n && /[a-zA-Z0-9_:-]/.test(attrStr[i])) {
        i++;
      }
      if (nameStart === i) {
        // Skip unexpected character to avoid stalling
        i++;
        continue;
      }
      const name = attrStr.slice(nameStart, i);

      // Skip whitespace up to '='
      while (i < n && /\s/.test(attrStr[i])) {
        i++;
      }
      if (i >= n || attrStr[i] !== '=') {
        continue;
      }
      i++; // Skip '='

      // Skip whitespace up to quote
      while (i < n && /\s/.test(attrStr[i])) {
        i++;
      }
      if (i >= n) break;

      const quote = attrStr[i];
      if (quote !== '"' && quote !== "'") {
        continue;
      }
      i++; // Skip opening quote

      const valStart = i;
      while (i < n && attrStr[i] !== quote) {
        i++;
      }
      const val = attrStr.slice(valStart, i);
      if (i < n && attrStr[i] === quote) {
        i++; // Skip closing quote
      }
      attrs[name] = unescapeXml(val);
    }

    return attrs;
  }

  function unescapeXml(str: string): string {
    return str
      .replace(/&#(\d+);/g, (_m, dec: string) => {
        const code = parseInt(dec, 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _m;
      })
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
        const code = parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _m;
      })
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }

  const MAX_ELEMENT_DEPTH = 128;
  let elementCount = 0;

  function countElement() {
    elementCount += 1;
    if (sharedBudget) sharedBudget.remaining -= 1;
    if (
      elementCount > maxElementCount ||
      (sharedBudget && sharedBudget.remaining < 0)
    ) {
      throw new Error(
        'Failed to parse XML: document exceeds maximum element count'
      );
    }
  }

  function parseElement(depth = 0): XmlNode | null {
    if (depth > MAX_ELEMENT_DEPTH) {
      throw new Error(
        'Failed to parse XML: document exceeds maximum nesting depth'
      );
    }
    skipWhitespace();
    if (pos >= len || cleanXml[pos] !== '<') {
      return null;
    }

    // Check for CDATA
    if (cleanXml.startsWith('<![CDATA[', pos)) {
      const cdataEnd = cleanXml.indexOf(']]>', pos + 9);
      if (cdataEnd !== -1) {
        const cdataText = cleanXml.slice(pos + 9, cdataEnd);
        pos = cdataEnd + 3;
        countElement();
        return {
          tag: '',
          localName: '',
          attributes: {},
          children: [],
          text: cdataText,
        };
      }
    }

    // Check for DOCTYPE or other DTD declarations (handling optional [...] internal subset)
    while (
      cleanXml.startsWith('<!', pos) &&
      !cleanXml.startsWith('<![CDATA[', pos)
    ) {
      let i = pos + 2;
      let bracketDepth = 0;
      let quote: '"' | "'" | null = null;
      while (i < len) {
        const ch = cleanXml[i];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '[') {
          bracketDepth++;
        } else if (ch === ']' && bracketDepth > 0) {
          bracketDepth--;
        } else if (ch === '>' && bracketDepth === 0) {
          i++;
          break;
        }
        i++;
      }
      pos = i;
      skipWhitespace();
    }

    if (pos >= len || cleanXml[pos] !== '<' || cleanXml[pos + 1] === '/') {
      return null;
    }

    pos++; // skip '<'
    countElement();
    const tagStart = pos;
    while (pos < len && !/[\s/>]/.test(cleanXml[pos])) {
      pos++;
    }
    const fullTag = cleanXml.slice(tagStart, pos);
    const colonIdx = fullTag.indexOf(':');
    const localName = colonIdx !== -1 ? fullTag.slice(colonIdx + 1) : fullTag;
    const namespace = colonIdx !== -1 ? fullTag.slice(0, colonIdx) : undefined;

    // Attributes - scan properly skipping quotes
    const attrStart = pos;
    let isSelfClosing = false;
    let inQuote: '"' | "'" | null = null;

    while (pos < len) {
      const ch = cleanXml[pos];
      if (inQuote) {
        if (ch === inQuote) {
          inQuote = null;
        }
      } else {
        if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === '/' && cleanXml[pos + 1] === '>') {
          isSelfClosing = true;
          pos++;
          break;
        } else if (ch === '>') {
          break;
        }
      }
      pos++;
    }
    const attrStr = cleanXml.slice(attrStart, isSelfClosing ? pos - 1 : pos);
    const attributes = parseAttributes(attrStr);

    pos++; // skip '>'

    const node: XmlNode = {
      tag: fullTag,
      localName,
      namespace,
      attributes,
      children: [],
      text: '',
    };

    if (isSelfClosing) {
      return node;
    }

    // Children & Text
    let textBuf = '';
    while (pos < len) {
      skipWhitespace();
      if (cleanXml.startsWith('</', pos)) {
        // Closing tag
        const closeEnd = cleanXml.indexOf('>', pos);
        if (closeEnd !== -1) {
          const closeTag = cleanXml.slice(pos + 2, closeEnd).trim();
          pos = closeEnd + 1;
          if (
            closeTag === fullTag ||
            closeTag.endsWith(':' + localName) ||
            closeTag === localName
          ) {
            break;
          }
        } else {
          break;
        }
      } else if (cleanXml[pos] === '<') {
        const child = parseElement(depth + 1);
        if (child) {
          if (!child.tag && child.text !== undefined) {
            // CDATA node text - literal, bypasses unescapeXml
            textBuf += child.text;
          } else {
            node.children.push(child);
          }
        } else {
          pos++;
        }
      } else {
        const nextTag = cleanXml.indexOf('<', pos);
        const rawText =
          nextTag === -1 ? cleanXml.slice(pos) : cleanXml.slice(pos, nextTag);
        textBuf += unescapeXml(rawText);
        pos = nextTag === -1 ? len : nextTag;
      }
    }

    node.text = textBuf.trim();
    return node;
  }

  const root = parseElement();
  if (!root) {
    throw new Error('Failed to parse XML: No root element found');
  }
  return root;
}

/**
 * Traversal and query helpers for XmlNode trees.
 */
export function findChildrenByLocalName(
  node: XmlNode,
  localName: string
): XmlNode[] {
  return node.children.filter(
    (c) => c.localName.toLowerCase() === localName.toLowerCase()
  );
}

export function findFirstChildByLocalName(
  node: XmlNode,
  localName: string
): XmlNode | undefined {
  return node.children.find(
    (c) => c.localName.toLowerCase() === localName.toLowerCase()
  );
}

export function findDescendantsByLocalName(
  node: XmlNode,
  localName: string,
  stopAtLocalName?: string
): XmlNode[] {
  const result: XmlNode[] = [];
  function recurse(curr: XmlNode) {
    for (const child of curr.children) {
      if (child.localName.toLowerCase() === localName.toLowerCase()) {
        result.push(child);
      }
      if (
        !stopAtLocalName ||
        child.localName.toLowerCase() !== stopAtLocalName.toLowerCase()
      ) {
        recurse(child);
      }
    }
  }
  recurse(node);
  return result;
}

export function getElementText(node: XmlNode): string {
  if (node.text) return node.text;
  let text = '';
  for (const child of node.children) {
    text += getElementText(child) + ' ';
  }
  return text.trim();
}
