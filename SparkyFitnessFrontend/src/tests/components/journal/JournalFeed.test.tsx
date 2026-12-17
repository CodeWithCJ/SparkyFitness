import { act, render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { JournalEntryResponse } from '@workspace/shared';
import JournalFeed from '@/components/journal/JournalFeed';

const mockUpdateMutate = jest.fn();
const mockDeleteMutate = jest.fn();
let mockLastFilters: unknown;
let mockQueryResult: {
  data:
    | {
        pages: {
          entries: JournalEntryResponse[];
          nextCursor?: string | null;
        }[];
      }
    | undefined;
  isLoading: boolean;
  isError: boolean;
  refetch: jest.Mock;
  fetchNextPage: jest.Mock;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
};
let mockUpdatePending = false;

jest.mock('@/hooks/useJournal', () => ({
  useJournalEntries: (filters: unknown) => {
    mockLastFilters = filters;
    return mockQueryResult;
  },
  useUpdateJournalEntryMutation: () => ({
    mutate: mockUpdateMutate,
    isPending: mockUpdatePending,
  }),
  useDeleteJournalEntryMutation: () => ({
    mutate: mockDeleteMutate,
    isPending: false,
    variables: undefined,
  }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const ENTRIES: JournalEntryResponse[] = [
  {
    id: 'entry-1',
    entry_date: '2026-12-15',
    category: 'exercise',
    entry_text: '5k run felt easy',
    created_at: '2026-12-15T08:30:00.000Z',
    updated_at: '2026-12-15T08:30:00.000Z',
  },
  {
    id: 'entry-2',
    entry_date: '2026-12-14',
    category: 'diet',
    entry_text: 'More vegetables',
    created_at: '2026-12-14T18:00:00.000Z',
    updated_at: '2026-12-14T18:00:00.000Z',
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  mockLastFilters = undefined;
  mockUpdatePending = false;
  mockQueryResult = {
    data: { pages: [{ entries: ENTRIES, nextCursor: null }] },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
    fetchNextPage: jest.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  };
});

describe('JournalFeed', () => {
  it('groups notes by date and shows category badges', () => {
    render(<JournalFeed date="2026-12-15" />);
    expect(mockLastFilters).toEqual({
      startDate: '2026-12-15',
      endDate: '2026-12-15',
    });
    expect(screen.getByText('5k run felt easy')).toBeInTheDocument();
    expect(screen.getByText('More vegetables')).toBeInTheDocument();
    expect(screen.getAllByText('Exercise').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Diet').length).toBeGreaterThan(0);
  });

  it('shows loading, error and empty states', () => {
    mockQueryResult = {
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: jest.fn(),
      fetchNextPage: jest.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    };
    const { rerender } = render(<JournalFeed date="2026-12-15" />);
    expect(screen.getByText('Loading notes…')).toBeInTheDocument();

    mockQueryResult = {
      data: { pages: [{ entries: [], nextCursor: null }] },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
      fetchNextPage: jest.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    };
    rerender(<JournalFeed date="2026-12-15" />);
    expect(screen.getByText('No journal notes yet.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search notes')).not.toBeInTheDocument();

    const refetch = jest.fn();
    mockQueryResult = {
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
      fetchNextPage: jest.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    };
    rerender(<JournalFeed date="2026-12-15" />);
    expect(
      screen.getByText('Failed to load journal notes.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('uses the selected diary date and removes separate date-range controls', () => {
    render(<JournalFeed date="2026-12-16" />);
    expect(
      screen.queryByRole('button', { name: 'Today' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'This Week' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Last 30 Days' })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Exercise' }));
    expect(mockLastFilters).toEqual({
      startDate: '2026-12-16',
      endDate: '2026-12-16',
      category: 'exercise',
    });
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(mockLastFilters).toEqual({
      startDate: '2026-12-16',
      endDate: '2026-12-16',
    });
  });

  it('debounces search input and passes it to the query', () => {
    jest.useFakeTimers();
    try {
      render(<JournalFeed date="2026-12-15" />);
      fireEvent.change(screen.getByLabelText('Search notes'), {
        target: { value: 'salad' },
      });
      expect(mockLastFilters).toEqual({
        startDate: '2026-12-15',
        endDate: '2026-12-15',
      });
      act(() => {
        jest.advanceTimersByTime(300);
      });
      expect(mockLastFilters).toEqual({
        startDate: '2026-12-15',
        endDate: '2026-12-15',
        search: 'salad',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('edits a note inline and saves the changed text and category', () => {
    render(<JournalFeed date="2026-12-15" />);
    fireEvent.click(screen.getAllByLabelText('Edit note')[0]!);
    const editTextarea = screen.getByLabelText('Edit journal note');
    expect(editTextarea).toHaveValue('5k run felt easy');
    fireEvent.change(editTextarea, { target: { value: '5k run PR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdateMutate).toHaveBeenCalledTimes(1);
    const [variables, options] = mockUpdateMutate.mock.calls[0];
    expect(variables).toEqual({
      id: 'entry-1',
      patch: { entry_text: '5k run PR', category: 'exercise' },
    });
    act(() => {
      options.onSuccess();
    });
    expect(
      screen.queryByLabelText('Edit journal note')
    ).not.toBeInTheDocument();
  });

  it('disables edit controls while the update is pending', () => {
    mockUpdatePending = true;
    render(<JournalFeed date="2026-12-15" />);
    fireEvent.click(screen.getAllByLabelText('Edit note')[0]!);

    expect(screen.getByLabelText('Edit journal note')).toBeDisabled();
    expect(
      within(screen.getByRole('group', { name: 'Note category' })).getByRole(
        'button',
        { name: 'Exercise' }
      )
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('asks for inline confirmation before deleting', () => {
    render(<JournalFeed date="2026-12-15" />);
    fireEvent.click(screen.getAllByLabelText('Delete note')[0]!);
    expect(mockDeleteMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mockDeleteMutate).toHaveBeenCalledWith(
      'entry-1',
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it('hides edit and delete controls in read-only mode', () => {
    render(<JournalFeed date="2026-12-15" readOnly />);
    expect(screen.getByText('5k run felt easy')).toBeInTheDocument();
    expect(screen.queryByLabelText('Edit note')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Delete note')).not.toBeInTheDocument();
  });
});
