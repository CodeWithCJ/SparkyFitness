import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type { TrainingCalendarResponse } from '@workspace/shared';
import TrainingCalendar from '@/pages/Exercises/TrainingCalendar/TrainingCalendar';
import { useCustomRunPrograms } from '@/hooks/Exercises/useRunProgram';
import { useTrainingCalendar } from '@/hooks/Reports/useReports';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@workspace/shared', () => ({
  ...jest.requireActual('@workspace/shared'),
  todayInZone: () => '2026-10-14',
}));
jest.mock('@/hooks/Reports/useReports', () => ({
  useTrainingCalendar: jest.fn(),
}));
jest.mock('@/hooks/Exercises/useRunProgram', () => ({
  useCustomRunPrograms: jest.fn(),
}));
jest.mock('@/pages/Exercises/TrainingCalendar/BetterWeek', () => ({
  __esModule: true,
  default: ({ hasTips }: { hasTips: boolean }) => (
    <div data-testid="better-week">{String(hasTips)}</div>
  ),
}));
let mockUser = { activeUserId: 'u1', isActingOnBehalf: false };
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => mockUser,
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    firstDayOfWeek: 1,
    distanceUnit: 'km',
    convertDistance: (value: number) => value,
  }),
}));

const planned = (day: string, overrides: object) => ({
  id: day,
  day,
  source: 'workoutPlan',
  sport: 'strength',
  label: 'Leg day',
  programId: null,
  workoutNumber: null,
  plannedMinutes: 45,
  plannedLoad: null,
  status: 'upcoming',
  completedMinutes: 0,
  completedLoad: 0,
  entryIds: [],
  ...overrides,
});
const data = {
  today: '2026-10-14',
  planned: [
    planned('2026-10-16', {}),
    planned('2026-10-17', {
      source: 'runProgram',
      sport: 'running',
      label: null,
      programId: 'custom:00000000-0000-4000-8000-000000000001',
      workoutNumber: 4,
      plannedMinutes: 75,
    }),
  ],
  completed: [
    {
      id: 'e1',
      day: '2026-10-14',
      name: 'Evening ride',
      sport: 'cycling',
      minutes: 30,
      distanceKm: 12.34,
      plannedItemId: null,
    },
  ],
  conflicts: [
    {
      kind: 'legsBeforeLongRun',
      level: 'warning',
      day: '2026-10-16',
      days: ['2026-10-16', '2026-10-17'],
      itemIds: [],
    },
  ],
} as unknown as TrainingCalendarResponse;

const refetch = jest.fn();
const setup = (state: object = {}) => {
  (useTrainingCalendar as jest.Mock).mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    refetch,
    ...state,
  });
  return render(
    <MemoryRouter>
      <TrainingCalendar />
    </MemoryRouter>
  );
};
const dayButton = (name: RegExp) => screen.getByRole('button', { name });
const detail = () => within(screen.getByTestId('training-day-detail'));

describe('TrainingCalendar page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    mockUser = { activeUserId: 'u1', isActingOnBehalf: false };
    (useCustomRunPrograms as jest.Mock).mockReturnValue({
      programs: [
        { id: '00000000-0000-4000-8000-000000000001', name: 'My plan' },
      ],
    });
  });

  it('asks for the month grid and opens on today', () => {
    setup();
    expect(useTrainingCalendar).toHaveBeenCalledWith(
      '2026-09-28',
      expect.stringMatching(/^2026-11-/),
      'u1'
    );
    expect(detail().getByText('Evening ride')).toBeInTheDocument();
    expect(
      detail().getByText('Cycling · 30 min · 12.3 km')
    ).toBeInTheDocument();
  });

  it('marks the clash on the leg day and explains it on both days', () => {
    setup();
    expect(screen.getByTestId('calendar-tip-2026-10-16')).toBeInTheDocument();
    expect(screen.queryByTestId('calendar-tip-2026-10-17')).toBeNull();
    fireEvent.click(
      dayButton(/October 16; Strength, Upcoming; Heavy legs before a long run/)
    );
    expect(detail().getByText('Leg day')).toBeInTheDocument();
    expect(
      detail().getByText(/Fri, Oct 16 is a heavy leg day and Sat, Oct 17/)
    ).toBeInTheDocument();
    fireEvent.click(dayButton(/October 17/));
    expect(detail().getByText('My plan · workout 4')).toBeInTheDocument();
    expect(
      detail().getByText('Heavy legs before a long run')
    ).toBeInTheDocument();
  });

  it('hides a kind of tip for this person only, and brings it back', () => {
    const first = setup();
    fireEvent.click(dayButton(/October 16/));
    fireEvent.click(screen.getByText('Hide tips like this'));
    expect(screen.queryByTestId('calendar-tip-2026-10-16')).toBeNull();
    first.unmount();

    const second = setup();
    expect(screen.queryByTestId('calendar-tip-2026-10-16')).toBeNull();
    fireEvent.click(screen.getByText('Show hidden tips'));
    expect(screen.getByTestId('calendar-tip-2026-10-16')).toBeInTheDocument();
    fireEvent.click(dayButton(/October 16/));
    fireEvent.click(screen.getByText('Hide tips like this'));
    second.unmount();

    mockUser = { activeUserId: 'u2', isActingOnBehalf: true };
    setup();
    expect(screen.getByTestId('calendar-tip-2026-10-16')).toBeInTheDocument();
    expect(useCustomRunPrograms).toHaveBeenLastCalledWith(false);
  });

  it('offers a better week to the owner only', () => {
    const own = setup();
    expect(screen.getByTestId('better-week')).toHaveTextContent('true');
    own.unmount();
    mockUser = { activeUserId: 'u1', isActingOnBehalf: true };
    setup();
    expect(screen.queryByTestId('better-week')).toBeNull();
  });

  it('works with a server that sends no clashes, and offers a retry', () => {
    setup({ data: undefined, isError: true });
    fireEvent.click(screen.getByText('Try again'));
    expect(refetch).toHaveBeenCalled();
    expect(screen.queryByText('Nothing planned or logged.')).toBeNull();
  });
});
