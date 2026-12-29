import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { BreathingPacer } from '@/pages/CheckIn/BreathingPacer';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockCreate = jest.fn((_body: unknown) => Promise.resolve());
const mockSave = jest.fn();
const mockDelete = jest.fn();
const mockSaved = [
  { id: 'p1', name: 'Evening', inhale: 3, hold_in: 0, exhale: 7, hold_out: 0 },
];
jest.mock('@/hooks/CheckIn/useMindfulness', () => ({
  useBreathingPatterns: () => ({ data: mockSaved }),
  useCreateMindfulnessSessionMutation: () => ({ mutateAsync: mockCreate }),
  useSaveBreathingPatternMutation: () => ({
    mutate: mockSave,
    isPending: false,
  }),
  useDeleteBreathingPatternMutation: () => ({ mutate: mockDelete }),
}));

const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const wait = (seconds: number) =>
  act(() => {
    jest.advanceTimersByTime(seconds * 1000);
  });

describe('BreathingPacer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    render(<BreathingPacer selectedDate="2026-12-28" visible />);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('paces a typed pattern and logs it with the session', async () => {
    press('Custom');
    type('Inhale (sec)', '2');
    type('Exhale (sec)', '3');
    press('Begin Breathing');
    expect(screen.getByText('Inhale')).toBeInTheDocument();
    wait(2);
    expect(screen.getByText('Exhale')).toBeInTheDocument();
    wait(3);
    expect(screen.getByText('Inhale')).toBeInTheDocument();
    await act(async () => press(/^Complete/));

    expect(mockCreate).toHaveBeenCalledWith({
      entry_date: '2026-12-28',
      duration_seconds: 5,
      session_type: 'breathwork',
      provider: 'manual',
      breath_pattern: {
        key: 'custom',
        name: null,
        inhale: 2,
        hold_in: 0,
        exhale: 3,
        hold_out: 0,
      },
    });
  });

  it('cannot start or save without an inhale', () => {
    press('Custom');
    type('Pattern name', 'Mine');
    type('Inhale (sec)', '');
    expect(
      screen.getByRole('button', { name: 'Begin Breathing' })
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save pattern' })).toBeDisabled();
  });

  it('edits a saved pattern in the custom form and saves it by name', () => {
    press('Evening');
    expect(screen.getByText('Evening 3-7')).toBeInTheDocument();
    press('Edit pattern');
    type('Hold after exhale (sec)', '1');
    press('Save pattern');
    expect(mockSave).toHaveBeenCalledWith(
      { name: 'Evening', inhale: 3, hold_in: 0, exhale: 7, hold_out: 1 },
      expect.anything()
    );
  });

  it('deletes a saved pattern after asking', () => {
    press('Evening');
    press('Delete pattern');
    expect(mockDelete).not.toHaveBeenCalled();
    press('Delete');
    expect(mockDelete).toHaveBeenCalledWith('p1');
  });
});
