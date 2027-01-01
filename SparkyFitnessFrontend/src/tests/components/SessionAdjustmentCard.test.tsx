import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type {
  SessionAdjustmentChange,
  SessionAdjustmentResponse,
} from '@workspace/shared';
import SessionAdjustmentCard from '@/components/SessionAdjustmentCard';
import { useSessionAdjustment } from '@/hooks/Exercises/useSessionAdjustment';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback: unknown, options?: Record<string, unknown>) =>
      typeof fallback === 'string'
        ? fallback.replace(/{{(\w+)}}/g, (_m, name) =>
            String(options?.[name] ?? '')
          )
        : ((fallback as { defaultValue?: string })?.defaultValue ?? key),
  }),
}));
jest.mock('@/hooks/Exercises/useSessionAdjustment', () => ({
  useSessionAdjustment: jest.fn(),
}));

const change = (
  position: number,
  overrides: Partial<SessionAdjustmentChange> = {}
): SessionAdjustmentChange => ({
  position,
  exercise_id: `e${position}`,
  exercise_name: `Lift ${position}`,
  kind: 'skip',
  reason: 'muscle_tired',
  muscle: 'calves',
  cause: 'running',
  replacement: null,
  sets: null,
  planned_sets: null,
  run: null,
  ...overrides,
});

const answer = (overrides: Partial<SessionAdjustmentResponse> = {}) =>
  jest.mocked(useSessionAdjustment).mockReturnValue({
    data: {
      available: true,
      changes: [change(2), change(3)],
      fits_time: null,
      estimated_minutes: 45,
      ...overrides,
    },
  } as ReturnType<typeof useSessionAdjustment>);

const onAccepted = jest.fn();
const accepted = () =>
  ((onAccepted.mock.lastCall?.[0] ?? []) as SessionAdjustmentChange[]).map(
    (c) => c.position
  );
function Host() {
  const [accepted, setAccepted] = useState<SessionAdjustmentChange[]>([]);
  return (
    <SessionAdjustmentCard
      target={{ workout_preset_id: 1 }}
      accepted={accepted}
      onAcceptedChange={(changes) => {
        onAccepted(changes);
        setAccepted(changes);
      }}
    />
  );
}

describe('SessionAdjustmentCard', () => {
  beforeEach(() => jest.clearAllMocks());

  it('changes nothing until the person takes the suggestions', () => {
    answer();
    render(<Host />);
    expect(screen.getByText('Skip Lift 2')).toBeInTheDocument();
    expect(
      screen.getAllByText('Calves: still tired from running')
    ).toHaveLength(2);
    expect(accepted()).toEqual([]);
    fireEvent.click(screen.getByText('Use this'));
    expect(accepted()).toEqual([2, 3]);
  });

  it('says how many sets are left', () => {
    answer({
      changes: [change(2, { kind: 'fewer_sets', sets: 2, planned_sets: 4 })],
    });
    render(<Host />);
    expect(screen.getByText('Lift 2: 2 sets instead of 4')).toBeInTheDocument();
  });

  it.each([
    ['long', 0, "Keeps your legs fresh for today's long run"],
    ['long', 1, "Keeps your legs fresh for tomorrow's long run"],
    ['hard', 1, "Keeps your legs fresh for tomorrow's hard run"],
    ['hard', 2, 'Keeps your legs fresh for the hard run in two days'],
  ] as const)('names the %s run %i days ahead', (kind, days_ahead, text) => {
    answer({
      changes: [
        change(0, {
          kind: 'fewer_sets',
          reason: 'run_ahead',
          muscle: null,
          cause: null,
          run: { kind, days_ahead },
          sets: 2,
          planned_sets: 4,
        }),
      ],
    });
    render(<Host />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('says when a low Recovery score is the reason', () => {
    answer({
      changes: [
        change(0, {
          kind: 'fewer_sets',
          reason: 'low_readiness',
          muscle: null,
          cause: null,
          sets: 3,
          planned_sets: 4,
          run: null,
        }),
      ],
    });
    render(<Host />);
    expect(
      screen.getByText('Your seven-night recovery trend is low')
    ).toBeInTheDocument();
  });

  it('undoes one change and keeps the other', () => {
    answer();
    render(<Host />);
    fireEvent.click(screen.getByText('Use this'));
    fireEvent.click(screen.getByLabelText('Undo change to Lift 2'));
    expect(accepted()).toEqual([3]);
  });

  it('keeps the plan', () => {
    answer();
    render(<Host />);
    fireEvent.click(screen.getByText('Keep my plan'));
    expect(screen.queryByText('Skip Lift 2')).not.toBeInTheDocument();
    expect(accepted()).toEqual([]);
  });

  it('asks again with the time, dropping what was accepted', () => {
    answer({ fits_time: false });
    render(<Host />);
    fireEvent.click(screen.getByText('Use this'));
    fireEvent.click(screen.getByText('Short on time?'));
    fireEvent.click(screen.getByText('20 min'));
    expect(useSessionAdjustment).toHaveBeenLastCalledWith(
      { workout_preset_id: 1 },
      20
    );
    expect(accepted()).toEqual([]);
    expect(
      screen.getByText('Even shortened, this takes about 45 minutes.')
    ).toBeInTheDocument();
  });

  it('offers only the shorter workout when nothing needs changing', () => {
    answer({ changes: [] });
    render(<Host />);
    expect(screen.queryByText('Suggested for today')).not.toBeInTheDocument();
    expect(screen.getByText('Short on time?')).toBeInTheDocument();
  });

  it('shows nothing without an answer or when it is not available', () => {
    jest
      .mocked(useSessionAdjustment)
      .mockReturnValue({} as ReturnType<typeof useSessionAdjustment>);
    const { container, rerender } = render(<Host />);
    expect(container).toBeEmptyDOMElement();
    answer({ available: false, changes: [] });
    rerender(<Host />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps accepted changes in view when suggestions become unavailable', () => {
    answer();
    const { rerender } = render(<Host />);
    fireEvent.click(screen.getByText('Use this'));
    answer({ available: false, changes: [] });
    rerender(<Host />);
    expect(screen.getByText('Changed for this workout')).toBeInTheDocument();
    expect(screen.getAllByText('Undo')).toHaveLength(2);
  });
});
