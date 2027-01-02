import {
  render,
  screen,
  fireEvent,
  within,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import type {
  JournalEntriesListResponse,
  JournalEntryResponse,
  JournalStatsResponse,
} from '@workspace/shared';
import Journal from '@/pages/Journal/Journal';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

// Open the calendar in the month covered by the journal fixtures.
jest.mock('@/components/journal/journalConfig', () => ({
  ...jest.requireActual('@/components/journal/journalConfig'),
  todayDayString: () => '2026-12-17',
}));

let mockIsActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    hasWritePermission: () => true,
    hasPermission: () => true,
    isActingOnBehalf: mockIsActingOnBehalf,
    activeUserId: 'user-1',
    activeUserName: 'Alex',
  }),
}));

jest.mock('@/components/journal/JournalYourDay', () => ({
  JournalYourDay: () => <div>Your day snapshot</div>,
}));

jest.mock('@/hooks/use-toast', () => ({
  toast: jest.fn(),
}));

const mockCreateMutate = jest.fn();
const mockUpdateMutate = jest.fn();
const mockDeleteMutate = jest.fn();
const mockUploadPhotoMutate = jest.fn();
const mockDeletePhotoMutate = jest.fn();
const mockUpdatePrompts = jest.fn();
let mockTimeline: {
  data?: { pages: JournalEntriesListResponse[] };
  isLoading: boolean;
  isError: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  refetch: jest.Mock;
  fetchNextPage: jest.Mock;
} = {
  data: undefined,
  isLoading: false,
  isError: false,
  hasNextPage: false,
  isFetchingNextPage: false,
  refetch: jest.fn(),
  fetchNextPage: jest.fn(),
};
let mockCalendarEntries: JournalEntryResponse[] = [];
let mockStats: JournalStatsResponse | undefined;
let mockLastFilters: Record<string, unknown> | undefined;

jest.mock('@/hooks/useJournal', () => ({
  useJournalEntries: (filters: Record<string, unknown>) => {
    mockLastFilters = filters;
    return mockTimeline;
  },
  useJournalCalendarEntries: () => ({
    data: { entries: mockCalendarEntries, nextCursor: null },
    isLoading: false,
    isError: false,
  }),
  useJournalStats: () => ({
    data: mockStats,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
  useJournalPrompts: () => ({
    data: { prompts: null },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
  useUpdateJournalPromptsMutation: () => ({
    mutateAsync: mockUpdatePrompts,
    isPending: false,
  }),
  useCreateJournalEntryMutation: () => ({
    mutateAsync: mockCreateMutate,
    isPending: false,
  }),
  useUpdateJournalEntryMutation: () => ({
    mutateAsync: mockUpdateMutate,
    isPending: false,
  }),
  useDeleteJournalEntryMutation: () => ({
    mutateAsync: mockDeleteMutate,
    isPending: false,
  }),
  useUploadJournalPhotoMutation: () => ({
    mutateAsync: mockUploadPhotoMutate,
    isPending: false,
  }),
  useDeleteJournalPhotoMutation: () => ({
    mutateAsync: mockDeletePhotoMutate,
    isPending: false,
  }),
}));

// Lightweight Tiptap stand-in: enough for the editor toolbar and preview.
const fakeChain = {
  focus: () => fakeChain,
  toggleBold: () => fakeChain,
  toggleItalic: () => fakeChain,
  toggleStrike: () => fakeChain,
  toggleHeading: () => fakeChain,
  toggleBlockquote: () => fakeChain,
  toggleBulletList: () => fakeChain,
  toggleOrderedList: () => fakeChain,
  toggleTaskList: () => fakeChain,
  setHorizontalRule: () => fakeChain,
  insertContent: () => fakeChain,
  insertContentAt: () => fakeChain,
  updateAttributes: () => fakeChain,
  extendMarkRange: () => fakeChain,
  setLink: () => fakeChain,
  run: () => true,
};
const fakeEditor = {
  isDestroyed: false,
  isActive: () => false,
  getAttributes: () => ({}),
  getMarkdown: () => '',
  chain: () => fakeChain,
  commands: {
    insertContent: jest.fn(),
    insertContentAt: jest.fn(),
  },
  state: {
    doc: {
      content: { size: 0 },
      descendants: () => undefined,
    },
    selection: { from: 0, empty: true },
    tr: {
      setNodeMarkup: jest.fn(),
      docChanged: false,
    },
  },
  view: {
    dispatch: jest.fn(),
    posAtCoords: () => ({ pos: 0 }),
    dom: {
      querySelectorAll: () => [] as unknown as NodeListOf<HTMLImageElement>,
    },
  },
};
jest.mock('@tiptap/react', () => ({
  useEditor: () => fakeEditor,
  EditorContent: () => <div data-testid="tiptap-editor" />,
}));
jest.mock('@tiptap/starter-kit', () => ({
  __esModule: true,
  default: { configure: () => ({}) },
}));
jest.mock('@tiptap/extension-image', () => ({
  __esModule: true,
  default: { configure: () => ({}) },
}));
jest.mock('@tiptap/extension-task-list', () => ({
  __esModule: true,
  default: {},
}));
jest.mock('@tiptap/extension-task-item', () => ({
  __esModule: true,
  default: { configure: () => ({}) },
}));
jest.mock('@tiptap/markdown', () => ({ Markdown: {} }));

const ENTRY: JournalEntryResponse = {
  id: '11111111-1111-4111-8111-111111111111',
  entry_date: '2026-12-15',
  entry_time: '08:30',
  category: 'fitness',
  title: 'Stronger than yesterday',
  entry_text: 'Finished my **strength** session. Small steps add up.',
  tags: ['Fitness', 'Motivation'],
  is_draft: false,
  photos: [],
  created_at: '2026-12-15T08:30:00.000Z',
  updated_at: '2026-12-15T08:30:00.000Z',
};

const DRAFT: JournalEntryResponse = {
  ...ENTRY,
  id: '22222222-2222-4222-8222-222222222222',
  entry_date: '2026-12-14',
  title: 'A draft thought',
  is_draft: true,
};

const STATS: JournalStatsResponse = {
  totalEntries: 3,
  draftCount: 1,
  weekEntries: 1,
  streakDays: 2,
  wordsWritten: 120,
  photoCount: 0,
  categories: [{ category: 'fitness', count: 2 }],
  tags: [
    { tag: 'Fitness', count: 2 },
    { tag: 'Motivation', count: 1 },
  ],
  last30Days: Array.from({ length: 30 }, (_, index) => ({
    date: `2026-11-${String(index + 1).padStart(2, '0')}`,
    count: index === 29 ? 1 : 0,
  })),
};

function setTimeline(entries: JournalEntryResponse[]) {
  mockTimeline = {
    ...mockTimeline,
    data: { pages: [{ entries, nextCursor: null }] },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  // The calendar opens on the current month and the entries below are from
  // December 2026, so the clock must not move on with the calendar.
  jest.useFakeTimers({ now: new Date(2026, 11, 16, 12), advanceTimers: true });
  mockIsActingOnBehalf = false;
  mockTimeline = {
    data: undefined,
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    refetch: jest.fn(),
    fetchNextPage: jest.fn(),
  };
  mockCalendarEntries = [ENTRY];
  mockStats = STATS;
  setTimeline([ENTRY]);
  mockCreateMutate.mockResolvedValue({
    ...ENTRY,
    id: '33333333-3333-4333-8333-333333333333',
  });
  mockUpdateMutate.mockResolvedValue(ENTRY);
  mockDeleteMutate.mockResolvedValue({ success: true });
  mockUpdatePrompts.mockResolvedValue({ prompts: null });
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('Journal page', () => {
  it('shows the merged journal view with timeline, calendar and insights', () => {
    render(<Journal />);
    expect(
      screen.queryByRole('heading', { name: /Good|Still up/ })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('A quiet page is waiting whenever you are.')
    ).not.toBeInTheDocument();
    expect(screen.getByText('Stronger than yesterday')).toBeInTheDocument();
    expect(screen.getAllByText('December 2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Fitness Journey').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Fitness').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Motivation').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', {
        name: 'Actions for Stronger than yesterday',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Journal calendar' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('journal-timeline')).toBeInTheDocument();
    expect(screen.getByText('8:30 AM')).toBeInTheDocument();
    expect(screen.getByText('Start a page')).toBeInTheDocument();
    const overview = screen.getByRole('complementary', {
      name: 'Journal overview',
    });
    const stats = within(overview).getByRole('region', {
      name: 'Journal stats',
    });
    for (const label of ['Streak', 'Entries', 'This week', 'Words written']) {
      expect(screen.getAllByText(label)).toHaveLength(1);
      expect(within(stats).getByText(label)).toBeInTheDocument();
    }
    expect(within(overview).getByText('Kinds of entries')).toBeInTheDocument();
    const overviewText = overview.textContent ?? '';
    expect(overviewText.indexOf('Kinds of entries')).toBeLessThan(
      overviewText.indexOf('Streak')
    );
    expect(overviewText.indexOf('Streak')).toBeLessThan(
      overviewText.indexOf('Your space. Your story.')
    );
    expect(screen.queryByText('Last 30 days')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'This week' })
    ).not.toBeInTheDocument();
  });

  it('opens an entry in the view dialog with edit controls for the owner', () => {
    render(<Journal />);
    expect(
      screen.queryByRole('button', { name: 'New entry' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Gratitude list/ })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Stronger than yesterday'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Fitness Journey')).toBeInTheDocument();
    expect(within(dialog).getByText(/Finished my/)).toBeInTheDocument();
    expect(within(dialog).getByText('Your day snapshot')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Edit entry' })
    ).toBeInTheDocument();
  });

  it('shows an owner-only notice while acting for a family member', () => {
    mockIsActingOnBehalf = true;
    render(<Journal />);
    expect(
      screen.getByText(
        'Journal is private. It is only available on your own account.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Stronger than yesterday')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'New entry' })
    ).not.toBeInTheDocument();
  });

  it('filters drafts from the filter panel', () => {
    render(<Journal />);
    expect(mockLastFilters?.['status']).toBe('published');
    expect(screen.queryByText('A draft thought')).not.toBeInTheDocument();
    setTimeline([DRAFT]);
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.click(screen.getByRole('button', { name: 'Drafts' }));
    expect(mockLastFilters?.['status']).toBe('drafts');
    expect(screen.getByText('A draft thought')).toBeInTheDocument();
  });

  it('filters the list by a day picked from the calendar', () => {
    render(<Journal />);
    fireEvent.click(
      screen.getByRole('button', { name: /December 15, 2026, 1 entry/ })
    );
    expect(mockLastFilters?.['startDate']).toBe('2026-12-15');
    expect(mockLastFilters?.['endDate']).toBe('2026-12-15');
    expect(
      screen.getAllByText('Stronger than yesterday').length
    ).toBeGreaterThan(0);
  });

  it('offers to write for a selected day when it has no entries', async () => {
    setTimeline([]);
    render(<Journal />);
    fireEvent.click(
      screen.getByRole('button', { name: /December 15, 2026, 1 entry/ })
    );
    const emptyState = screen.getByTestId('journal-empty-state');
    expect(
      within(emptyState).getByText('No entries saved on this day.')
    ).toBeInTheDocument();
    expect(
      within(emptyState).getByRole('button', { name: 'Clear filters' })
    ).toBeInTheDocument();
    fireEvent.click(
      within(emptyState).getByRole('button', { name: 'Write for this day' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Date')).toHaveValue('2026-12-15');
  });

  it('offers New entry when other filters match nothing', async () => {
    setTimeline([]);
    render(<Journal />);
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.click(screen.getByRole('button', { name: 'Drafts' }));
    const emptyState = screen.getByTestId('journal-empty-state');
    expect(within(emptyState).getByText('No drafts.')).toBeInTheDocument();
    expect(
      within(emptyState).getByRole('button', { name: 'New entry' })
    ).toBeInTheDocument();
  });

  it('keeps reflection prompts inside the editor', async () => {
    render(<Journal />);
    expect(screen.queryByText("Today's prompt")).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Write about this' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Gratitude list/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Reflection prompts')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'What went well today?' })
    ).toBeInTheDocument();
  });

  it('validates a blank entry before saving', async () => {
    setTimeline([]);
    render(<Journal />);
    fireEvent.click(screen.getByRole('button', { name: 'New entry' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Entry' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Add a title or some text before saving.'
    );
    expect(mockCreateMutate).not.toHaveBeenCalled();
  });

  it('creates a new entry with title, date and time', async () => {
    render(<Journal />);
    fireEvent.click(screen.getByRole('button', { name: /Gratitude list/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Entry title'), {
      target: { value: 'A calm morning' },
    });
    fireEvent.change(within(dialog).getByLabelText('Date'), {
      target: { value: '2026-12-17' },
    });
    fireEvent.change(within(dialog).getByLabelText('Time'), {
      target: { value: '07:15' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Entry' }));
    expect(mockCreateMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        entry_date: '2026-12-17',
        entry_time: '07:15',
        category: 'reflection',
        title: 'A calm morning',
        is_draft: false,
        photos: [],
      })
    );
  });

  it('accepts a custom free-text entry type in the editor', async () => {
    render(<Journal />);
    fireEvent.click(screen.getByRole('button', { name: /Gratitude list/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Entry type'), {
      target: { value: 'Travel' },
    });
    fireEvent.change(within(dialog).getByLabelText('Entry title'), {
      target: { value: 'Road trip' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Entry' }));
    await waitFor(() =>
      expect(mockCreateMutate).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'Travel', title: 'Road trip' })
      )
    );
  });

  it('lets the user customize reflection prompts from the editor', async () => {
    mockUpdatePrompts.mockResolvedValue({ prompts: ['What made me proud?'] });
    render(<Journal />);
    fireEvent.click(screen.getByRole('button', { name: /Gratitude list/ }));
    const editorDialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(editorDialog).getByRole('button', { name: 'Customize' })
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Customize reflection prompts',
    });
    fireEvent.change(within(dialog).getByLabelText('Prompt 1'), {
      target: { value: 'What made me proud?' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Save prompts' })
    );
    await waitFor(() =>
      expect(mockUpdatePrompts).toHaveBeenCalledWith(
        expect.arrayContaining(['What made me proud?'])
      )
    );
  });

  it('deletes an entry after confirmation', async () => {
    render(<Journal />);
    fireEvent.click(screen.getByText('Stronger than yesterday'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    const confirmDialog = await screen.findByRole('dialog', {
      name: 'Delete this entry?',
    });
    fireEvent.click(
      within(confirmDialog).getByRole('button', { name: 'Delete' })
    );
    expect(mockDeleteMutate).toHaveBeenCalledWith(ENTRY.id);
  });
});
