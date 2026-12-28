import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CycleHistoryImport from '@/pages/Cycle/CycleHistoryImport';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ dateFormat: 'dd/MM/yyyy' }),
}));

const mockMutate = jest.fn();
const mockReset = jest.fn();
let mockIsError = false;
jest.mock('@/hooks/useCycle', () => ({
  useImportCycleHistoryMutation: () => ({
    mutate: mockMutate,
    reset: mockReset,
    isPending: false,
    isError: mockIsError,
  }),
}));

const floFile = JSON.stringify({
  operationalData: {
    cycles: [
      { period_start_date: '2024-01-03', period_end_date: '2024-01-05' },
    ],
    point_events_manual_v2: [
      { category: 'Symptom', subcategory: 'Cramps', date: '2024-01-03' },
      {
        category: 'Symptom',
        subcategory: 'AbdominalPain',
        date: '2024-01-04',
      },
      { category: 'Mood', subcategory: 'Happy', date: '2024-01-04' },
      { category: 'Symptom', subcategory: 'Cramps', date: 'nope' },
    ],
  },
});

const choose = (content: string, name = 'flo.json') => {
  const input = screen.getByLabelText('File (Flo .json or .csv)');
  const file = new File([content], name, { type: 'application/json' });
  // jsdom's File has no text(); the component reads the file through it.
  Object.defineProperty(file, 'text', { value: async () => content });
  fireEvent.change(input, { target: { files: [file] } });
};

describe('CycleHistoryImport (#1819)', () => {
  beforeEach(() => {
    mockMutate.mockReset();
    mockIsError = false;
  });

  it('previews a Flo export: days, periods, what is not tracked and what was left out', async () => {
    const onDirtyChange = jest.fn();
    render(<CycleHistoryImport onDirtyChange={onDirtyChange} />);
    choose(floFile);

    expect(await screen.findByText('Flo export')).toBeInTheDocument();
    expect(
      screen.getByText('3 days, 2024-01-03 to 2024-01-05')
    ).toBeInTheDocument();
    expect(screen.getByText('Periods: 1')).toBeInTheDocument();
    expect(screen.getByText('Days with flow: 3')).toBeInTheDocument();
    expect(screen.getByText('Symptoms: 1')).toBeInTheDocument();
    expect(screen.getByText('Days with a mood: 1')).toBeInTheDocument();
    expect(screen.getByText('Symptom: Abdominal pain × 1')).toBeInTheDocument();
    expect(
      screen.getByText('Entries with an unreadable date: 1')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: "Keep these in each day's note" })
    ).toBeChecked();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it('imports the days with the note choice and shows what was saved', async () => {
    mockMutate.mockImplementation((_body, options) =>
      options.onSuccess({
        flowDays: 2,
        symptoms: 1,
        moods: 1,
        tests: 0,
        intercourse: 0,
        bodySigns: 0,
        notes: 1,
        keptExisting: 1,
      })
    );
    const onDirtyChange = jest.fn();
    render(<CycleHistoryImport onDirtyChange={onDirtyChange} />);
    choose(floFile);
    await screen.findByText('Flo export');

    fireEvent.click(
      screen.getByRole('checkbox', { name: "Keep these in each day's note" })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import 3 days' }));

    await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
    const request = mockMutate.mock.calls[0][0];
    expect(request.format).toBe('flo');
    expect(request.keepUnmatchedAsNotes).toBe(false);
    expect(request.days.map((d: { date: string }) => d.date)).toEqual([
      '2024-01-03',
      '2024-01-04',
      '2024-01-05',
    ]);
    expect(await screen.findByText('Import finished')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Added 2 days with flow, 1 symptoms, 1 moods, 0 tests, 0 discharge or sex-drive entries and 1 notes.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        '1 values were already logged and were kept as they were.'
      )
    ).toBeInTheDocument();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('takes the same file again after an import', async () => {
    mockMutate.mockImplementation((_body, options) =>
      options.onSuccess({
        flowDays: 0,
        symptoms: 0,
        moods: 0,
        tests: 0,
        intercourse: 0,
        bodySigns: 0,
        notes: 0,
        keptExisting: 0,
      })
    );
    render(<CycleHistoryImport />);
    choose(floFile);
    await screen.findByText('Flo export');
    const before = screen.getByLabelText('File (Flo .json or .csv)');
    fireEvent.click(screen.getByRole('button', { name: 'Import 3 days' }));
    await screen.findByText('Import finished');
    expect(screen.getByLabelText('File (Flo .json or .csv)')).not.toBe(before);
  });

  it('keeps the preview and says so when the import fails', async () => {
    mockIsError = true;
    render(<CycleHistoryImport />);
    choose(floFile);
    await screen.findByText('Flo export');
    fireEvent.click(screen.getByRole('button', { name: 'Import 3 days' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      "The import didn't finish."
    );
    expect(screen.getByText('Flo export')).toBeInTheDocument();
  });

  it('reads a CSV file', async () => {
    render(<CycleHistoryImport />);
    choose('date,flow\n2026-01-03,heavy\n2026-01-04,light', 'cycle.csv');
    expect(await screen.findByText('CSV file')).toBeInTheDocument();
    expect(screen.getByText('Periods: 1')).toBeInTheDocument();
  });

  it("reads dates in the person's own date format", async () => {
    render(<CycleHistoryImport />);
    choose('date,flow\n03/02/2026,heavy', 'cycle.csv');
    expect(
      await screen.findByText('1 days, 2026-02-03 to 2026-02-03')
    ).toBeInTheDocument();
  });

  it("works out a date format that differs from the person's own", async () => {
    render(<CycleHistoryImport />);
    choose('date,flow\n25.06.2025,heavy', 'cycle.csv');
    expect(
      await screen.findByText('1 days, 2025-06-25 to 2025-06-25')
    ).toBeInTheDocument();
  });

  it('asks which column is the date when no header says so', async () => {
    render(<CycleHistoryImport />);
    choose('Datum,Blutung\n2026-01-03,heavy', 'cycle.csv');
    expect(await screen.findByText('Map CSV Headers')).toBeInTheDocument();
    expect(
      screen.getByText('Choose which column holds the date.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();
  });

  it('keeps the other columns in the day note unless they are unticked', async () => {
    render(<CycleHistoryImport />);
    choose('date,flow,Temperatur,Id\n2026-01-03,heavy,36.6,7', 'cycle.csv');
    const id = await screen.findByRole('checkbox', { name: 'Id' });
    expect(id).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Temperatur' })).toBeChecked();
    expect(screen.queryByText('Map CSV Headers')).toBeNull();

    fireEvent.click(id);
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 days' }));
    expect(mockMutate.mock.calls[0][0].days[0].note).toBe('Temperatur: 36.6');
  });

  it('says a file is too large instead of offering an import that must fail', async () => {
    const rows = Array.from({ length: 10001 }, (_, i) =>
      [
        new Date(Date.UTC(1980, 0, 1 + i)).toISOString().slice(0, 10),
        'light',
      ].join()
    );
    render(<CycleHistoryImport />);
    choose(['date,flow', ...rows].join('\n'), 'cycle.csv');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file is too large to import in one go'
    );
    expect(
      screen.getByRole('button', { name: 'Import 10001 days' })
    ).toBeDisabled();
  });

  it('says so when the file is neither a Flo export nor a cycle CSV', async () => {
    render(<CycleHistoryImport />);
    choose('{"hello": "world"}', 'other.json');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "other.json isn't a Flo export or a CSV, or it has nothing to import."
    );
    expect(screen.queryByRole('button', { name: /Import/ })).toBeNull();
  });

  it('offers the CSV template', () => {
    const createObjectURL = jest.fn(() => 'blob:template');
    const revokeObjectURL = jest.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    render(<CycleHistoryImport />);
    fireEvent.click(
      screen.getByRole('button', { name: /Download the CSV template/ })
    );
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });
});
