import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { AccountHistoryCard } from '@/components/Account/AccountHistoryCard';
import { useAccountHistory } from '@/hooks/Account/useAccount';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown) =>
      typeof fallback === 'string' ? fallback : key,
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/hooks/Account/useAccount', () => ({
  useAccountHistory: jest.fn(),
}));

const event = (action: string) => ({
  id: action,
  event_type: 'recovery',
  actor_name: null,
  actor_email: null,
  details: { action },
  created_at: '2026-12-25T12:00:00Z',
});

describe('AccountHistoryCard', () => {
  it('names confirmations and waiting period changes', () => {
    jest.mocked(useAccountHistory).mockReturnValue({
      data: {
        events: [
          event('parent_confirmed'),
          event('contact_confirmed'),
          event('contact_wait_changed'),
        ],
      },
      isLoading: false,
    } as unknown as ReturnType<typeof useAccountHistory>);

    render(<AccountHistoryCard />);

    expect(screen.getByText('Confirmed a parent')).toBeInTheDocument();
    expect(screen.getByText('Confirmed a trusted contact')).toBeInTheDocument();
    expect(screen.getByText('Changed a waiting period')).toBeInTheDocument();
    expect(screen.queryByText('Changed your account')).not.toBeInTheDocument();
  });
});
