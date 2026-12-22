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

describe('parseXml shared element budget', () => {
  it('counts elements across documents and refuses once it is used up', () => {
    const budget = { remaining: 250 };
    parseXml(doc(100), budget); // 101 elements
    expect(budget.remaining).toBe(149);
    parseXml(doc(100), budget);
    expect(() => parseXml(doc(100), budget)).toThrow(
      /exceeds maximum element count/
    );
  });

  it('leaves a document without a budget limited only per document', () => {
    expect(() => parseXml(doc(1000))).not.toThrow();
  });
});
