import { describe, expect, it } from 'vitest';
import {
  fillMinutesSeconds,
  filledSeconds,
  parseMinutesSeconds,
} from '@workspace/shared';

describe('parseMinutesSeconds', () => {
  it.each([
    ['7:30', 450],
    ['90:00', 5400],
    ['1:02:30', 3750],
    ['7', 420],
    ['7.5', 450],
    ['7,5', 450],
    [' 0:45 ', 45],
    ['7:5', 425],
  ])('reads %s', (text, seconds) => {
    expect(parseMinutesSeconds(text)).toBe(seconds);
  });

  it.each(['', 'abc', '7:75', '1:75:00', '7:', '-5', '.', '1:2:3:4'])(
    'rejects %j',
    (text) => {
      expect(parseMinutesSeconds(text)).toBeNull();
    }
  );
});

describe('fillMinutesSeconds', () => {
  it('fills in from the right as digits are typed', () => {
    let text = '';
    const seen = [...'10230'].map((digit) => {
      text = fillMinutesSeconds(text + digit);
      return text;
    });
    expect(seen).toEqual(['0:01', '0:10', '1:02', '10:23', '1:02:30']);
  });

  it('gives the digits back on delete', () => {
    expect(fillMinutesSeconds('7:3')).toBe('0:73');
    expect(fillMinutesSeconds('0:0')).toBe('');
    expect(fillMinutesSeconds('')).toBe('');
  });

  it('reads back as seconds', () => {
    expect(filledSeconds('7:30')).toBe(450);
    expect(filledSeconds('0:75')).toBe(75);
    expect(filledSeconds('1:02:30')).toBe(3750);
    expect(filledSeconds('')).toBeNull();
  });
});
