import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { SharedCycleTestEntry } from '@workspace/shared';
import CycleTestsSection from '@/pages/Cycle/CycleTestsSection';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: string | { defaultValue?: string }) =>
      typeof options === 'string' ? options : (options?.defaultValue ?? key),
  }),
}));
jest.mock('i18next', () => ({
  __esModule: true,
  default: {
    t: (key: string, options?: string | { defaultValue?: string }) =>
      typeof options === 'string' ? options : (options?.defaultValue ?? key),
  },
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    formatDate: (value: string) => value,
    formatTime: (value: string) => value.slice(11, 16),
  }),
}));
jest.mock('@/components/ui/TimeInput', () => ({
  TimeInput: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label="time"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockEntries: { current: SharedCycleTestEntry[] } = { current: [] };
jest.mock('@/hooks/useCycle', () => ({
  useCycleHistory: () => ({ data: [{ start_date: '2026-03-01' }] }),
  useTestEntriesQuery: () => ({ data: mockEntries.current }),
  useCreateTestEntry: () => ({ mutate: mockCreate, isPending: false }),
  useUpdateTestEntry: () => ({ mutate: mockUpdate, isPending: false }),
  useDeleteTestEntry: () => ({ mutate: jest.fn(), isPending: false }),
}));

const renderSection = (date: string) =>
  render(<CycleTestsSection date={date} onPositivePregnancyTest={jest.fn()} />);

describe('CycleTestsSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEntries.current = [];
  });

  it('saves to the selected day at the chosen time, not today', () => {
    renderSection('2026-03-12');
    fireEvent.click(screen.getByRole('button', { name: /Add test/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Peak' }));
    fireEvent.change(screen.getByLabelText('time'), {
      target: { value: '19:15' },
    });
    fireEvent.change(screen.getByLabelText('T/C ratio (optional)'), {
      target: { value: '1,2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockCreate).toHaveBeenCalledWith(
      {
        entry_date: '2026-03-12',
        tested_at: '2026-03-12T19:15:00.000Z',
        test_type: 'opk',
        result: 'peak',
        tc_ratio: 1.2,
        notes: null,
      },
      expect.anything()
    );
  });

  it('edits an entry in place', () => {
    mockEntries.current = [
      {
        id: 'entry-1',
        user_id: 'u',
        entry_date: '2026-03-12',
        tested_at: '2026-03-12T07:40:00.000Z',
        test_type: 'opk',
        result: 'low',
        tc_ratio: 0.4,
      },
    ];
    renderSection('2026-03-12');
    fireEvent.click(screen.getByRole('button', { name: 'Edit test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Invalid' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdate).toHaveBeenCalledWith(
      {
        id: 'entry-1',
        body: expect.objectContaining({
          tested_at: '2026-03-12T07:40:00.000Z',
          result: 'invalid',
          tc_ratio: 0.4,
        }),
      },
      expect.anything()
    );
  });

  it('cannot add a test to a future day', () => {
    renderSection('2999-01-01');
    expect(screen.getByRole('button', { name: /Add test/ })).toBeDisabled();
  });
});
