import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import JournalWidget from '@/pages/Diary/JournalWidget';

let mockCanWrite = true;

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    hasWritePermission: () => mockCanWrite,
  }),
}));

jest.mock('@/components/journal/JournalComposer', () => () => (
  <div data-testid="journal-composer" />
));

jest.mock(
  '@/components/journal/JournalFeed',
  () =>
    ({ readOnly }: { readOnly?: boolean }) => (
      <div data-testid="journal-feed" data-readonly={String(!!readOnly)} />
    )
);

beforeEach(() => {
  mockCanWrite = true;
});

describe('JournalWidget', () => {
  it('shows the composer and editable feed when the active profile can write', () => {
    render(<JournalWidget date="2026-12-15" />);
    expect(screen.getByTestId('journal-composer')).toBeInTheDocument();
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
