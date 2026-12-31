import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type {
  TrainingBreak,
  TrainingBreaksResponse,
  TrainingBreakStatus,
} from '@workspace/shared';
import TimeOffCard from '@/pages/Exercises/TimeOff/TimeOffCard';

const mockMutate = jest.fn();
let mockData: TrainingBreaksResponse | undefined;
let mockActingOnBehalf = false;
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    isActingOnBehalf: mockActingOnBehalf,
    activeUserId: 'u1',
  }),
}));
jest.mock('@/hooks/Exercises/useTrainingBreaks', () => ({
  useTrainingBreaks: () => ({ data: mockData }),
  useTrainingBreakMutation: () => ({ mutate: mockMutate, isPending: false }),
}));
jest.mock('@/hooks/Exercises/useRunProgram', () => ({
  useRunProgram: () => ({ program: null }),
}));
jest.mock('@/hooks/Integrations/useGarminProgramSent', () => ({
  useGarminProgramSentThrough: () => null,
}));

const status = (
  over: Partial<TrainingBreakStatus> = {}
): TrainingBreakStatus => ({
  phase: 'none',
  break_id: null,
  quiet: false,
  check_due: false,
  back_on: null,
  plan: null,
  lift_ease: null,
  handled_on: null,
  ...over,
});
const item = (over: Partial<TrainingBreak> = {}): TrainingBreak => ({
  id: 'b1',
  reason: 'away',
  start_date: '2026-12-10',
  end_date: '2026-12-16',
  activity: 'none',
  checked_on: null,
  cleared_on: null,
  return_choice: null,
  resolved_on: null,
  return_program_id: null,
  return_run_target: null,
  ...over,
});
const data = (over: Partial<TrainingBreaksResponse> = {}) => ({
  today: '2026-12-12',
  breaks: [item()],
  status: status({ phase: 'off', break_id: 'b1', quiet: true }),
  ask_break_for: null,
  ...over,
});

const show = (variant: 'diary' | 'page' = 'diary') =>
  render(
    <MemoryRouter>
      <TimeOffCard variant={variant} />
    </MemoryRouter>
  );

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockActingOnBehalf = false;
  mockData = data();
});

describe('TimeOffCard', () => {
  it('shows nothing to someone acting on behalf of the person', () => {
    mockActingOnBehalf = true;
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
  });

  it('is one line while off, with a way back', () => {
    show();
    expect(screen.getByText(/Time off until .*16/)).toBeInTheDocument();
    expect(screen.queryByText('Take time off')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("I'm back"));
    expect(mockMutate).toHaveBeenCalledWith({
      type: 'checkIn',
      id: 'b1',
      stillOff: false,
    });
  });

  it('starts time off, and offers no easy training while sick', () => {
    mockData = data({ breaks: [], status: status() });
    show();
    fireEvent.click(screen.getByText('Take time off'));
    fireEvent.click(screen.getByText('Easy only'));
    fireEvent.click(screen.getByText('Sick'));
    expect(screen.queryByText('Easy only')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Take time off' }).at(-1)!
    );
    expect(mockMutate).toHaveBeenCalledWith(
      {
        type: 'start',
        body: {
          reason: 'sick',
          start_date: '2026-12-12',
          end_date: null,
          activity: 'none',
        },
      },
      expect.anything()
    );
  });

  it('asks "Taking a break?" once for a quiet spell', () => {
    mockData = data({
      breaks: [],
      status: status(),
      ask_break_for: '2026-12-07',
    });
    const { unmount } = show();
    fireEvent.click(screen.getByText('No'));
    unmount();
    show();
    expect(screen.queryByText('Taking a break?')).not.toBeInTheDocument();
  });

  it('removes past time off on the program page', () => {
    mockData = data({ today: '2026-12-30', status: status() });
    show('page');
    fireEvent.click(screen.getByLabelText('Remove this time off'));
    expect(mockMutate).toHaveBeenCalledWith({ type: 'delete', id: 'b1' });
  });
});
