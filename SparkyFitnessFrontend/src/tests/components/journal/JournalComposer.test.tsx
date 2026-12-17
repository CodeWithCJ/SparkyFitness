import { act, render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import JournalComposer from '@/components/journal/JournalComposer';

const mockMutate = jest.fn();
let mockPending = false;

jest.mock('@/hooks/useJournal', () => ({
  useCreateJournalEntryMutation: () => ({
    mutate: mockMutate,
    isPending: mockPending,
  }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

beforeEach(() => {
  jest.clearAllMocks();
  mockPending = false;
});

describe('JournalComposer', () => {
  it('saves the trimmed note for the diary date and clears on success', () => {
    render(<JournalComposer date="2026-12-15" />);
    const textarea = screen.getByLabelText('Journal note');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();

    fireEvent.change(textarea, { target: { value: '  Felt strong today  ' } });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    expect(mockMutate).toHaveBeenCalledTimes(1);
    const [payload, options] = mockMutate.mock.calls[0];
    expect(payload).toEqual({
      entry_date: '2026-12-15',
      category: 'general',
      entry_text: 'Felt strong today',
    });
    act(() => {
      options.onSuccess();
    });
    expect(textarea).toHaveValue('');
  });

  it('uses the chosen category and submits with Ctrl+Enter', () => {
    render(<JournalComposer date="2026-12-15" />);
    fireEvent.click(screen.getByRole('button', { name: 'Exercise' }));
    const textarea = screen.getByLabelText('Journal note');
    fireEvent.change(textarea, { target: { value: '5k run' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });

    expect(mockMutate).toHaveBeenCalledWith(
      {
        entry_date: '2026-12-15',
        category: 'exercise',
        entry_text: '5k run',
      },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it('does not submit a blank note and disables save while pending', () => {
    render(<JournalComposer date="2026-12-15" />);
    const textarea = screen.getByLabelText('Journal note');
    fireEvent.change(textarea, { target: { value: '   ' } });
    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true });
    expect(mockMutate).not.toHaveBeenCalled();

    mockPending = true;
    fireEvent.change(textarea, { target: { value: 'Note' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
