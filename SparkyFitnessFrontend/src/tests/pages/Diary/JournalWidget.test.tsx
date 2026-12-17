import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import JournalWidget from '@/pages/Diary/JournalWidget';

let mockCanWrite = true;

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    hasWritePermission: () => mockCanWrite,
  }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock(
  '@/components/journal/JournalComposer',
  () =>
    ({ date }: { date: string }) => (
      <div data-testid="journal-composer" data-date={date} />
    )
);

jest.mock(
  '@/components/journal/JournalFeed',
  () =>
    ({ date, readOnly }: { date: string; readOnly?: boolean }) => (
      <div
        data-testid="journal-feed"
        data-date={date}
        data-readonly={String(!!readOnly)}
      />
    )
);

beforeEach(() => {
  mockCanWrite = true;
});

describe('JournalWidget', () => {
  it('uses the Diary card layout and passes the selected date to both parts', () => {
    render(<JournalWidget date="2026-12-15" />);
    expect(screen.getByText('Journal')).toBeInTheDocument();
    expect(screen.getByTestId('journal-composer')).toHaveAttribute(
      'data-date',
      '2026-12-15'
    );
    expect(screen.getByTestId('journal-feed')).toHaveAttribute(
      'data-date',
      '2026-12-15'
    );
    expect(screen.getByTestId('journal-feed')).toHaveAttribute(
      'data-readonly',
      'false'
    );
  });

  it('hides the composer and marks the feed read-only without diary write permission', () => {
    mockCanWrite = false;
    render(<JournalWidget date="2026-12-15" />);
    expect(screen.queryByTestId('journal-composer')).not.toBeInTheDocument();
    expect(screen.getByTestId('journal-feed')).toHaveAttribute(
      'data-readonly',
      'true'
    );
  });
});
