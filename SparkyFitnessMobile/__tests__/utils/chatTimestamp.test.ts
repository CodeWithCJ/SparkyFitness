import type { TFunction } from 'i18next';
import { formatChatMessageTimestamp } from '../../src/utils/chatTimestamp';

const t = ((key: string, opts?: Record<string, string>) => {
  const template = opts?.defaultValue ?? key;
  return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => opts?.[k] ?? '');
}) as unknown as TFunction;

describe('formatChatMessageTimestamp', () => {
  it('formats today, yesterday, same-year, and prior-year timestamps in 12h format', () => {
    expect(
      formatChatMessageTimestamp(new Date('2026-12-28T15:15:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'h:mm A',
        t,
      })
    ).toBe('Today, 9:15 AM');

    expect(
      formatChatMessageTimestamp(new Date('2026-12-27T22:32:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'h:mm A',
        t,
      })
    ).toBe('Yesterday, 4:32 PM');

    expect(
      formatChatMessageTimestamp(new Date('2026-12-24T14:05:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'h:mm A',
        t,
      })
    ).toBe('Dec 24, 8:05 AM');

    expect(
      formatChatMessageTimestamp(new Date('2025-12-24T14:05:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'h:mm A',
        t,
      })
    ).toBe('Dec 24, 2025, 8:05 AM');
  });

  it('honors 24-hour timeFormat preference', () => {
    expect(
      formatChatMessageTimestamp(new Date('2026-12-27T22:32:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'HH:mm',
        t,
      })
    ).toBe('Yesterday, 16:32');
  });

  it('returns null for an invalid Date', () => {
    expect(
      formatChatMessageTimestamp(new Date('invalid'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'UTC',
        timeFormat: 'HH:mm',
        t,
      })
    ).toBeNull();
  });
});
