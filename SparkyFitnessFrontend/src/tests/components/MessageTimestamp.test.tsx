import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { ChatbotVisibilityProvider } from '@/contexts/ChatbotVisibilityContext';
import { formatChatMessageTimestamp } from '@/utils/chatTimestamp';
import { MessageTimestamp } from '@/components/ai/MessageTimestamp';
import { CoachMessageHeader } from '@/components/ai/CoachMessageHeader';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

let mockPrefs = {
  timeFormat: 'h:mm A',
  timezone: 'America/Chicago',
};
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => mockPrefs,
}));

let mockMessage: Record<string, unknown> = {};
jest.mock('@assistant-ui/react', () => ({
  useAuiState: (select: (s: { message: unknown }) => unknown) =>
    select({ message: mockMessage }),
}));

const t = ((
  _key: string,
  defaultValue: string,
  opts?: Record<string, string>
) =>
  defaultValue.replace(
    /\{\{(\w+)\}\}/g,
    (_, k: string) => opts?.[k] ?? ''
  )) as unknown as TFunction;

const normalizeSpaces = (value: string | null | undefined) =>
  value?.replace(/[\u202f\u00a0]/g, ' ');

describe('formatChatMessageTimestamp', () => {
  it('formats today, yesterday, same-year, and prior-year timestamps with 12h and 24h formats', () => {
    const todayFormatted = formatChatMessageTimestamp(
      new Date('2026-12-28T15:15:00.000Z'),
      {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'h:mm A',
        t,
      }
    );
    expect({
      ...todayFormatted,
      label: normalizeSpaces(todayFormatted?.label),
      fullTitle: normalizeSpaces(todayFormatted?.fullTitle),
    }).toEqual({
      label: 'Today, 9:15 AM',
      fullTitle: 'Dec 28, 2026, 9:15 AM',
      iso: '2026-12-28T15:15:00.000Z',
    });

    expect(
      formatChatMessageTimestamp(new Date('2026-12-27T22:32:00.000Z'), {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'HH:mm',
        t,
      })
    ).toEqual({
      label: 'Yesterday, 16:32',
      fullTitle: 'Dec 27, 2026, 16:32',
      iso: '2026-12-27T22:32:00.000Z',
    });

    expect(
      normalizeSpaces(
        formatChatMessageTimestamp(new Date('2026-12-24T14:05:00.000Z'), {
          today: '2026-12-28',
          locale: 'en-US',
          timeZone: 'America/Chicago',
          timeFormat: 'h:mm A',
          t,
        })?.label
      )
    ).toBe('Dec 24, 8:05 AM');

    expect(
      normalizeSpaces(
        formatChatMessageTimestamp(new Date('2025-12-24T14:05:00.000Z'), {
          today: '2026-12-28',
          locale: 'en-US',
          timeZone: 'America/Chicago',
          timeFormat: 'h:mm A',
          t,
        })?.label
      )
    ).toBe('Dec 24, 2025, 8:05 AM');
  });

  it('honors lowercase 12-hour h:mm a timeFormat preference', () => {
    const morning = formatChatMessageTimestamp(
      new Date('2026-12-28T15:15:00.000Z'),
      {
        today: '2026-12-28',
        locale: 'en-US',
        timeZone: 'America/Chicago',
        timeFormat: 'h:mm a',
        t,
      }
    );
    expect({
      ...morning,
      label: normalizeSpaces(morning?.label),
      fullTitle: normalizeSpaces(morning?.fullTitle),
    }).toEqual({
      label: 'Today, 9:15 am',
      fullTitle: 'Dec 28, 2026, 9:15 am',
      iso: '2026-12-28T15:15:00.000Z',
    });

    expect(
      normalizeSpaces(
        formatChatMessageTimestamp(new Date('2026-12-27T22:32:00.000Z'), {
          today: '2026-12-28',
          locale: 'en-US',
          timeZone: 'America/Chicago',
          timeFormat: 'h:mm a',
          t,
        })?.label
      )
    ).toBe('Yesterday, 4:32 pm');
  });

  it('applies the active application locale to both date and 12h time segments', () => {
    const expectedTime = new Date(
      '2026-12-24T14:05:00.000Z'
    ).toLocaleTimeString('ar-EG', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'America/Chicago',
    });
    const formatted = formatChatMessageTimestamp(
      new Date('2026-12-24T14:05:00.000Z'),
      {
        today: '2026-12-28',
        locale: 'ar-EG',
        timeZone: 'America/Chicago',
        timeFormat: 'h:mm A',
        t,
      }
    );
    expect(formatted?.label).toContain(expectedTime);
  });
});

describe('MessageTimestamp & CoachMessageHeader', () => {
  beforeEach(() => {
    localStorage.clear();
    mockPrefs = {
      timeFormat: 'h:mm A',
      timezone: 'America/Chicago',
    };
    mockMessage = {
      role: 'assistant',
      status: { type: 'complete' },
      content: [{ type: 'text', text: 'Great job walking!' }],
      createdAt: new Date('2026-12-28T15:00:00.000Z'),
      metadata: {
        custom: {
          savedMessageId: 'row-1',
          createdAt: '2026-12-24T14:05:00.000Z',
          coach: {
            nudgeId: 'n1',
            coachId: 'c1',
            builtinKey: 'training',
            name: null,
            because: [],
            source: 'ai',
          },
        },
      },
    };
  });

  it('uses persisted metadata.custom.createdAt over synthetic message.createdAt in CoachMessageHeader', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-28T15:00:00.000Z'));
      render(
        <ChatbotVisibilityProvider>
          <CoachMessageHeader />
        </ChatbotVisibilityProvider>
      );
      const header = screen.getByTestId('coach-message-header');
      const timeEl = header.querySelector(
        'time[data-slot="aui_message-timestamp"]'
      );
      expect(timeEl).not.toBeNull();
      expect(timeEl).toHaveAttribute('dateTime', '2026-12-24T14:05:00.000Z');
      expect(normalizeSpaces(timeEl?.textContent)).toContain('Dec 24');
      expect(normalizeSpaces(timeEl?.textContent)).toContain('8:05 AM');
    } finally {
      jest.useRealTimers();
    }
  });

  it('hides timestamps when showMessageTimestamps is turned off', () => {
    localStorage.setItem('chat_message_timestamps', 'false');
    render(
      <ChatbotVisibilityProvider>
        <CoachMessageHeader />
      </ChatbotVisibilityProvider>
    );
    const header = screen.getByTestId('coach-message-header');
    expect(
      header.querySelector('time[data-slot="aui_message-timestamp"]')
    ).toBeNull();
  });

  it('uses live message.createdAt for non-history messages and hides while thinking', () => {
    mockMessage = {
      role: 'assistant',
      status: { type: 'running' },
      content: [],
      createdAt: new Date('2026-12-28T15:15:00.000Z'),
      metadata: { custom: {} },
    };
    const { container, rerender } = render(
      <ChatbotVisibilityProvider>
        <MessageTimestamp />
      </ChatbotVisibilityProvider>
    );
    expect(container.querySelector('time')).toBeNull();

    mockMessage = {
      ...mockMessage,
      status: { type: 'complete' },
      content: [{ type: 'text', text: 'Done!' }],
    };
    rerender(
      <ChatbotVisibilityProvider>
        <MessageTimestamp />
      </ChatbotVisibilityProvider>
    );
    const timeEl = container.querySelector('time');
    expect(timeEl).toHaveAttribute('dateTime', '2026-12-28T15:15:00.000Z');
  });

  it('renders nothing when saved history metadata explicitly marks createdAt null', () => {
    mockMessage = {
      role: 'user',
      content: [{ type: 'text', text: 'Hello' }],
      createdAt: new Date('2026-12-28T15:15:00.000Z'),
      metadata: { custom: { savedMessageId: 'row-legacy', createdAt: null } },
    };
    const { container } = render(
      <ChatbotVisibilityProvider>
        <MessageTimestamp />
      </ChatbotVisibilityProvider>
    );
    expect(container.querySelector('time')).toBeNull();
  });

  it('refreshes relative labels from Today to Yesterday when midnight passes', () => {
    jest.useFakeTimers();
    try {
      // 2026-12-28 23:59:30 America/Chicago (UTC-6) = 2026-12-29 05:59:30Z
      jest.setSystemTime(new Date('2026-12-29T05:59:30.000Z'));
      mockMessage = {
        role: 'assistant',
        status: { type: 'complete' },
        content: [{ type: 'text', text: 'Late check-in' }],
        metadata: {
          custom: {
            savedMessageId: 'row-midnight',
            createdAt: '2026-12-29T05:30:00.000Z', // 11:30 PM on Dec 28 Chicago
          },
        },
      };

      const { container } = render(
        <ChatbotVisibilityProvider>
          <MessageTimestamp />
        </ChatbotVisibilityProvider>
      );
      expect(
        normalizeSpaces(container.querySelector('time')?.textContent)
      ).toBe('Today, 11:30 PM');

      act(() => {
        jest.advanceTimersByTime(60_000);
      });
      expect(
        normalizeSpaces(container.querySelector('time')?.textContent)
      ).toBe('Yesterday, 11:30 PM');
    } finally {
      jest.useRealTimers();
    }
  });
});
