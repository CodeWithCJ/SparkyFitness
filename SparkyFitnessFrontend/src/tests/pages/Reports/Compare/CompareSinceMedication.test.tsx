import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { CompareSinceMedicationResponse } from '@workspace/shared';
import { CompareSinceMedication } from '@/pages/Reports/Compare/CompareSinceMedication';

const mockAsk = jest.fn();
const mockMedications = jest.fn();
jest.mock('@/hooks/Reports/useCompare', () => ({
  useCompareSinceMedication: (query: unknown) => mockAsk(query),
}));
jest.mock('@/hooks/useMedications', () => ({
  useMedications: () => mockMedications(),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isShown: () => true }),
}));
jest.mock('@/pages/Reports/Compare/CompareSinceChart', () => ({
  CompareSinceChart: () => <div data-testid="chart" />,
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    timeFormat: '24h',
    formatDateInUserTimezone: (day: string) => day,
  }),
}));

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => undefined;
});

const ANSWER: CompareSinceMedicationResponse = {
  mode: 'sinceMedication',
  medication: {
    id: 'm1',
    name: 'Lisinopril',
    marks: [
      { date: '2026-06-01', kind: 'start', dose: '10 mg' },
      { date: '2026-08-01', kind: 'change', dose: '20 mg' },
    ],
  },
  outcome: { key: 'systolic', values: {} },
  result: {
    status: 'ok',
    start: '2026-06-01',
    suggestedStart: '2026-06-01',
    line: 140,
    before: {
      from: '2026-03-01',
      to: '2026-05-31',
      days: 92,
      valueDays: 60,
      mean: 148,
    },
    since: {
      from: '2026-06-01',
      to: '2026-08-31',
      days: 92,
      valueDays: 62,
      mean: 131,
    },
    diff: -17,
    low: -20,
    high: -13,
    p: 0.0001,
    changed: true,
    alreadyChanging: true,
  },
};

const idle = { data: undefined, isLoading: false, isError: false };

beforeEach(() => {
  mockAsk.mockReset();
  mockAsk.mockImplementation((query: { b?: string } | null) =>
    query ? { ...idle, data: ANSWER } : idle
  );
  mockMedications.mockReturnValue({
    data: [{ id: 'm1', name: 'Lisinopril', display_name: null }],
    isLoading: false,
  });
});

const show = () =>
  render(
    <CompareSinceMedication
      initialOutcome="systolic"
      today="2026-09-01"
      onChangeTiming={jest.fn()}
    />
  );
const pickMedication = () => {
  fireEvent.keyDown(screen.getByRole('combobox', { name: /^Medication/ }), {
    key: 'Enter',
  });
  fireEvent.click(screen.getByRole('option', { name: 'Lisinopril' }));
};

it('asks nothing until a medication is picked', () => {
  show();
  expect(mockAsk).toHaveBeenLastCalledWith(null);
  expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
});

it('answers around the first dose, naming the other change and claiming no cause', () => {
  show();
  pickMedication();
  expect(mockAsk).toHaveBeenLastCalledWith({
    mode: 'sinceMedication',
    medicationId: 'm1',
    b: 'systolic',
  });
  expect(screen.getByText('Yes, it changed')).toBeInTheDocument();
  expect(
    screen.getByText(/also include: Changed to 20 mg · 2026-08-01/)
  ).toBeInTheDocument();
  expect(screen.getByText(/not that Lisinopril caused it/)).toBeInTheDocument();
  expect(
    screen.getByText(/was already moving this way before that date/)
  ).toBeInTheDocument();
  expect(screen.queryByText(/you started/)).not.toBeInTheDocument();
});

it('compares around another change when its button is pressed', () => {
  show();
  pickMedication();
  fireEvent.click(screen.getByRole('button', { name: /Changed to 20 mg/ }));
  expect(mockAsk).toHaveBeenLastCalledWith(
    expect.objectContaining({ habitStart: '2026-08-01' })
  );
});

it('says what is missing when the person has no medication', () => {
  mockMedications.mockReturnValue({ data: [], isLoading: false });
  show();
  expect(
    screen.getByText('Add a medication and log its doses to use this.')
  ).toBeInTheDocument();
});
