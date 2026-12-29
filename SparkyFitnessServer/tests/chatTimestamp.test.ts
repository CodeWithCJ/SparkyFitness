import { describe, expect, it } from 'vitest';
import {
  chatMessageTimestampBucket,
  formatChatCalendarDay,
  formatChatTimestampParts,
  readChatMessageCreatedAt,
  savedChatMessageMetadata,
} from '@workspace/shared';

describe('savedChatMessageMetadata', () => {
  it('preserves existing custom metadata and omits createdAt when called with two args', () => {
    const result = savedChatMessageMetadata(
      { custom: { coach: { nudgeId: 'n1' } } },
      'row-1'
    );
    expect(result).toEqual({
      custom: { coach: { nudgeId: 'n1' }, savedMessageId: 'row-1' },
    });
    expect('createdAt' in result.custom).toBe(false);
  });

  it('stores a normalized ISO string when createdAt is valid', () => {
    const result = savedChatMessageMetadata(
      undefined,
      'row-2',
      '2026-12-24T15:30:00Z'
    );
    expect(result).toEqual({
      custom: {
        createdAt: '2026-12-24T15:30:00.000Z',
        savedMessageId: 'row-2',
      },
    });
  });

  it('stores null when createdAt is missing or invalid on a saved history row', () => {
    expect(savedChatMessageMetadata(undefined, 'row-3', null)).toEqual({
      custom: { createdAt: null, savedMessageId: 'row-3' },
    });
    expect(savedChatMessageMetadata(undefined, 'row-4', 'not-a-date')).toEqual({
      custom: { createdAt: null, savedMessageId: 'row-4' },
    });
  });
});

describe('readChatMessageCreatedAt', () => {
  it('prefers metadata.custom.createdAt over assistant-ui synthetic message.createdAt', () => {
    const resolved = readChatMessageCreatedAt({
      createdAt: new Date('2026-12-28T15:00:00.000Z'),
      metadata: savedChatMessageMetadata(
        undefined,
        'row-1',
        '2026-12-24T08:05:00.000Z'
      ),
    });
    expect(resolved?.toISOString()).toBe('2026-12-24T08:05:00.000Z');
  });

  it('returns null instead of falling back when saved metadata explicitly marks createdAt null', () => {
    const resolved = readChatMessageCreatedAt({
      createdAt: new Date('2026-12-28T15:00:00.000Z'),
      metadata: savedChatMessageMetadata(undefined, 'row-1', null),
    });
    expect(resolved).toBeNull();
  });

  it('uses message.createdAt for live messages even after savedMessageId arrives', () => {
    const liveDate = new Date('2026-12-28T15:12:00.000Z');
    const resolved = readChatMessageCreatedAt({
      createdAt: liveDate,
      metadata: { custom: { savedMessageId: 'row-live' } },
    });
    expect(resolved?.toISOString()).toBe('2026-12-28T15:12:00.000Z');
  });

  it('returns null for missing or invalid inputs', () => {
    expect(readChatMessageCreatedAt(null)).toBeNull();
    expect(readChatMessageCreatedAt({})).toBeNull();
    expect(
      readChatMessageCreatedAt({ createdAt: new Date('invalid') })
    ).toBeNull();
  });
});

describe('chatMessageTimestampBucket', () => {
  it('classifies today, yesterday, sameYear, and otherYear in the given time zone', () => {
    // 2026-12-28 03:00 UTC is 2026-12-27 19:00 in America/Los_Angeles.
    expect(
      chatMessageTimestampBucket(
        new Date('2026-12-28T03:00:00.000Z'),
        '2026-12-28',
        'America/Los_Angeles'
      )
    ).toEqual({ kind: 'yesterday', day: '2026-12-27' });

    expect(
      chatMessageTimestampBucket(
        new Date('2026-12-28T17:15:00.000Z'),
        '2026-12-28',
        'America/Los_Angeles'
      )
    ).toEqual({ kind: 'today', day: '2026-12-28' });

    expect(
      chatMessageTimestampBucket(
        new Date('2026-12-24T17:15:00.000Z'),
        '2026-12-28',
        'America/Los_Angeles'
      )
    ).toEqual({ kind: 'sameYear', day: '2026-12-24' });

    expect(
      chatMessageTimestampBucket(
        new Date('2025-12-24T17:15:00.000Z'),
        '2026-12-28',
        'America/Los_Angeles'
      )
    ).toEqual({ kind: 'otherYear', day: '2025-12-24' });
  });

  it('handles yesterday across a calendar year boundary', () => {
    expect(
      chatMessageTimestampBucket(
        new Date('2026-12-31T20:00:00.000Z'),
        '2027-01-01',
        'UTC'
      )
    ).toEqual({ kind: 'yesterday', day: '2026-12-31' });
  });

  it('returns null for an invalid Date', () => {
    expect(
      chatMessageTimestampBucket(new Date('invalid'), '2026-12-28', 'UTC')
    ).toBeNull();
  });
});

describe('formatChatCalendarDay & formatChatTimestampParts', () => {
  const labels = {
    today: (time: string) => `Today, ${time}`,
    yesterday: (time: string) => `Yesterday, ${time}`,
    date: (date: string, time: string) => `${date}, ${time}`,
  };

  it('formats calendar days at UTC noon with and without year', () => {
    expect(formatChatCalendarDay('2026-12-24', 'en-US', false)).toBe('Dec 24');
    expect(formatChatCalendarDay('2025-12-24', 'en-US', true)).toBe(
      'Dec 24, 2025'
    );
  });

  it('selects today, yesterday, same-year, and other-year labels while building fullTitle and iso', () => {
    expect(
      formatChatTimestampParts(new Date('2026-12-28T15:15:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        formatTime: () => '9:15 AM',
        labels,
      })
    ).toEqual({
      label: 'Today, 9:15 AM',
      fullTitle: 'Dec 28, 2026, 9:15 AM',
      iso: '2026-12-28T15:15:00.000Z',
    });

    expect(
      formatChatTimestampParts(new Date('2026-12-27T22:32:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        formatTime: () => '16:32',
        labels,
      })
    ).toEqual({
      label: 'Yesterday, 16:32',
      fullTitle: 'Dec 27, 2026, 16:32',
      iso: '2026-12-27T22:32:00.000Z',
    });

    expect(
      formatChatTimestampParts(new Date('2026-12-24T14:05:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        formatTime: () => '8:05 AM',
        labels,
      })
    ).toEqual({
      label: 'Dec 24, 8:05 AM',
      fullTitle: 'Dec 24, 2026, 8:05 AM',
      iso: '2026-12-24T14:05:00.000Z',
    });

    expect(
      formatChatTimestampParts(new Date('2025-12-24T14:05:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        formatTime: () => '8:05 AM',
        labels,
      })
    ).toEqual({
      label: 'Dec 24, 2025, 8:05 AM',
      fullTitle: 'Dec 24, 2025, 8:05 AM',
      iso: '2025-12-24T14:05:00.000Z',
    });
  });

  it('passes undefined to formatTime when timeZone is invalid and returns null for invalid Date', () => {
    const seenZones: Array<string | undefined> = [];
    formatChatTimestampParts(new Date('2026-12-28T15:15:00.000Z'), {
      today: '2026-12-28',
      locale: 'en-US',
      timeZone: 'Not/A_Zone',
      formatTime: (_date, validZone) => {
        seenZones.push(validZone);
        return '15:15';
      },
      labels,
    });
    expect(seenZones).toEqual([undefined]);

    expect(
      formatChatTimestampParts(new Date('invalid'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'UTC',
        formatTime: () => '00:00',
        labels,
      })
    ).toBeNull();
  });
});
