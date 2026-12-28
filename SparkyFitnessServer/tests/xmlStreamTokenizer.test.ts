import { describe, expect, it } from 'vitest';
import {
  XmlStreamTokenizer,
  decodeXmlEntities,
} from '../utils/xmlStreamTokenizer.js';
import type { XmlStreamEvent } from '../utils/xmlStreamTokenizer.js';

/** Coalesces adjacent text events so chunk granularity does not matter. */
function normalize(events: XmlStreamEvent[]): XmlStreamEvent[] {
  const out: XmlStreamEvent[] = [];
  for (const event of events) {
    const last = out[out.length - 1];
    if (event.kind === 'text' && last?.kind === 'text') {
      last.text += event.text;
    } else {
      out.push(event.kind === 'text' ? { ...event } : event);
    }
  }
  return out;
}

function tokenize(chunks: string[]): XmlStreamEvent[] {
  const tokenizer = new XmlStreamTokenizer();
  const events: XmlStreamEvent[] = [];
  for (const chunk of chunks) events.push(...tokenizer.feed(chunk));
  events.push(...tokenizer.end());
  return normalize(events);
}

const DOCUMENT =
  '<?xml version="1.0"?>\r\n<worksheet xmlns="http://example.com">' +
  '<!-- a comment with > inside -->' +
  '<sheetData>' +
  '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>3.1</v></c></row>' +
  '<row r="2"><c r="A2" t="inlineStr"><is><t>Mail &amp; Co</t></is></c><c r="C2"/></row>' +
  '<row r="3"><c r="A3"><![CDATA[raw <text> here]]></c></row>' +
  '</sheetData></worksheet>';

describe('XmlStreamTokenizer', () => {
  it('produces the same event stream for every chunk split position', () => {
    const expected = tokenize([DOCUMENT]);
    // Every possible two-chunk split, plus small fixed chunk sizes: a tag or
    // text run split across feeds must never be duplicated or dropped.
    for (let split = 0; split <= DOCUMENT.length; split++) {
      const actual = tokenize([
        DOCUMENT.slice(0, split),
        DOCUMENT.slice(split),
      ]);
      expect(actual).toEqual(expected);
    }
    for (const size of [1, 2, 3, 7, 64]) {
      const chunks: string[] = [];
      for (let i = 0; i < DOCUMENT.length; i += size) {
        chunks.push(DOCUMENT.slice(i, i + size));
      }
      expect(tokenize(chunks)).toEqual(expected);
    }
  });

  it('emits open, close and text events with local names and attributes', () => {
    const events = tokenize(['<x:row r="1" s=\'2\'><v>hi</v></x:row>']);
    expect(events).toEqual([
      {
        kind: 'open',
        name: 'row',
        attributes: { r: '1', s: '2' },
        selfClosing: false,
      },
      { kind: 'open', name: 'v', attributes: {}, selfClosing: false },
      { kind: 'text', text: 'hi' },
      { kind: 'close', name: 'v' },
      { kind: 'close', name: 'row' },
    ]);
  });

  it('marks self-closing tags and does not emit a close event for them', () => {
    const events = tokenize(['<c r="A1"/><row r="2"></row>']);
    expect(events).toEqual([
      {
        kind: 'open',
        name: 'c',
        attributes: { r: 'A1' },
        selfClosing: true,
      },
      {
        kind: 'open',
        name: 'row',
        attributes: { r: '2' },
        selfClosing: false,
      },
      { kind: 'close', name: 'row' },
    ]);
  });

  it('ignores > inside quoted attribute values', () => {
    const events = tokenize(['<c r="A1" t="a>b"><v>1</v></c>']);
    expect(events[0]).toEqual({
      kind: 'open',
      name: 'c',
      attributes: { r: 'A1', t: 'a>b' },
      selfClosing: false,
    });
  });

  it('throws on a truncated tag at end of stream', () => {
    const tokenizer = new XmlStreamTokenizer();
    tokenizer.feed('<row r="1"');
    expect(() => tokenizer.end()).toThrow('truncated tag');
  });

  it('marks CDATA text so callers can keep it literal', () => {
    const tokenizer = new XmlStreamTokenizer();
    const events = [
      ...tokenizer.feed('<t>a &amp; <![CDATA[b &amp; c]]></t>'),
      ...tokenizer.end(),
    ];
    expect(events.filter((event) => event.kind === 'text')).toEqual([
      { kind: 'text', text: 'a &amp; ' },
      { kind: 'text', text: 'b &amp; c', cdata: true },
    ]);
  });

  it('refuses an unfinished construct that grows past the size limit', () => {
    const tokenizer = new XmlStreamTokenizer();
    tokenizer.feed('<!-- never closed ');
    const filler = 'x'.repeat(1024 * 1024);
    expect(() => {
      for (let i = 0; i < 6; i++) tokenizer.feed(filler);
    }).toThrow('size limit');
  });

  it('decodes predefined entities and numeric character references', () => {
    expect(
      decodeXmlEntities('a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;')
    ).toBe('a & b < c > d "e" \'f\'');
    expect(decodeXmlEntities('&#228;&#xFC;&#65;')).toBe('äüA');
  });

  it('leaves out-of-range numeric character references untouched', () => {
    expect(decodeXmlEntities('&#x110000;')).toBe('&#x110000;');
    expect(decodeXmlEntities('&#1114112;')).toBe('&#1114112;');
    expect(decodeXmlEntities('a &#x110000; b &#65;')).toBe('a &#x110000; b A');
  });

  it('decodes each reference once, never the text a reference produced', () => {
    // &#38; is '&': the result '&lt;' is literal text, not a second entity.
    expect(decodeXmlEntities('&#38;lt;')).toBe('&lt;');
    expect(decodeXmlEntities('&#x26;#65;')).toBe('&#65;');
    expect(decodeXmlEntities('&amp;amp;')).toBe('&amp;');
    expect(decodeXmlEntities('a &lt;b&gt; &quot;c&quot; &apos;d&apos;')).toBe(
      'a <b> "c" \'d\''
    );
    expect(decodeXmlEntities('&unknown; &#65;&#x42;')).toBe('&unknown; AB');
  });
});
