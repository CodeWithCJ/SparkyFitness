import { describe, expect, it } from 'vitest';
import { parseXml } from '../utils/xmlParser.js';

const doc = (count: number, cdata = false) =>
  `<root>${(cdata ? '<![CDATA[x]]>' : '<a/>').repeat(count)}</root>`;

describe('parseXml element limit', () => {
  it('parses a document just under the limit', () => {
    expect(parseXml(doc(199_990)).children.length).toBe(199_990);
  });

  it('refuses a document over the limit', () => {
    expect(() => parseXml(doc(200_001))).toThrow(
      /exceeds maximum element count/
    );
  });

  it('counts CDATA nodes too', () => {
    expect(() => parseXml(doc(200_001, true))).toThrow(
      /exceeds maximum element count/
    );
  });
});
