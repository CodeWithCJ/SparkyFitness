import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { WORKOUT_SPLITS, type RunnerScheduleResponse } from '@workspace/shared';
import WorkoutSplits from '@/pages/Exercises/WorkoutSplits/WorkoutSplits';
import { useImportWorkoutSplitMutation } from '@/hooks/Exercises/useWorkoutSplits';
import { useRunnerSchedule } from '@/hooks/Exercises/useRunnerStrength';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/hooks/Exercises/useWorkoutSplits', () => ({
  useImportWorkoutSplitMutation: jest.fn(),
}));

jest.mock('@/pages/Exercises/WorkoutSplits/RunnerRoutines', () => () => null);
jest.mock('@/hooks/Exercises/useRunnerStrength', () => ({
  useRunnerSchedule: jest.fn(),
}));

const schedule: RunnerScheduleResponse = {
  hasRunDays: true,
  trainingDays: [2, 4],
  raceDay: '2027-03-14',
  start: '2027-01-04',
  afterRace: false,
  phases: [
    { kind: 'learn', start: '2027-01-04', end: '2027-01-24' },
    { kind: 'build', start: '2027-01-25', end: '2027-02-21' },
    { kind: 'taper', start: '2027-02-22', end: '2027-03-07' },
  ],
};

let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockActingOnBehalf }),
}));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const mutate = jest.fn();

const renderPage = (path = '/exercises/workout-splits') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <WorkoutSplits />
    </MemoryRouter>
  );

const pick = (filter: string, option: string) => {
  fireEvent.keyDown(screen.getByRole('combobox', { name: filter }), {
    key: 'ArrowDown',
  });
  fireEvent.click(screen.getByRole('option', { name: option }));
};

const cardIds = () =>
  screen
    .getAllByTestId(/^workout-split-(?!sessions)/)
    .map((card) => card.getAttribute('data-testid'));

describe('WorkoutSplits', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockActingOnBehalf = false;
    (useImportWorkoutSplitMutation as jest.Mock).mockReturnValue({
      mutate,
      isPending: false,
    });
    (useRunnerSchedule as jest.Mock).mockReturnValue({
      data: schedule,
      isError: false,
    });
  });

  it('lists every program', () => {
    renderPage();
    expect(cardIds()).toHaveLength(WORKOUT_SPLITS.length);
    expect(screen.getByText('Linear 5x5')).toBeInTheDocument();
  });

  it('shows only what the chosen venue can do, plus the smaller ones', () => {
    renderPage();
    pick('Where I train', 'At home');
    expect(cardIds()).toEqual([
      'workout-split-full_body_3_home',
      'workout-split-upper_lower_4_home',
      'workout-split-push_pull_legs_3_home',
      'workout-split-runner_strength_2_home',
    ]);

    pick('Where I train', 'Garage gym');
    expect(cardIds()).toContain('workout-split-linear_5x5');
    expect(cardIds()).toContain('workout-split-full_body_3_home');
    expect(cardIds()).not.toContain('workout-split-body_part_5');
  });

  it('combines the filters and says when nothing matches', () => {
    renderPage();
    pick('Where I train', 'At home');
    pick('Goal', 'Gain strength');
    expect(screen.getByText(/No program matches/)).toBeInTheDocument();
  });

  it('shows a split’s sessions with their targets', () => {
    renderPage();
    const card = screen.getByTestId('workout-split-linear_5x5');
    fireEvent.click(
      within(card).getByRole('button', { name: 'Show sessions' })
    );
    const sessions = screen.getByTestId('workout-split-sessions-linear_5x5');
    expect(within(sessions).getByText('Workout A')).toBeInTheDocument();
    expect(within(sessions).getAllByText('Barbell Squat')).toHaveLength(2);
    expect(within(sessions).getAllByText('5 x 5').length).toBeGreaterThan(0);
  });

  it('adds a program only after the disclaimer is accepted, with the shown names', () => {
    renderPage();
    const card = screen.getByTestId('workout-split-linear_5x5');
    fireEvent.click(
      within(card).getByRole('button', { name: 'Add to my workouts' })
    );

    const add = screen.getByRole('button', { name: 'Add program' });
    expect(add).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(add).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Fri' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
    fireEvent.click(add);

    expect(mutate).toHaveBeenCalledWith(
      {
        splitId: 'linear_5x5',
        body: {
          planName: 'Linear 5x5 (Garage gym)',
          sessionNames: { workout_a: 'Workout A', workout_b: 'Workout B' },
          activate: true,
          trainingDays: [1, 5],
        },
      },
      expect.any(Object)
    );
  });

  it('closes and opens the exercises page when the import succeeds', () => {
    mutate.mockImplementation((_vars, options) => options.onSuccess());
    renderPage();
    const card = screen.getByTestId('workout-split-linear_5x5');
    fireEvent.click(
      within(card).getByRole('button', { name: 'Add to my workouts' })
    );
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Add program' }));

    expect(mockNavigate).toHaveBeenCalledWith('/exercises');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  describe('strength for runners', () => {
    const openAdd = () => {
      renderPage('/exercises/workout-splits?goal=running');
      fireEvent.click(
        within(screen.getByTestId('workout-split-runner_strength_2')).getByRole(
          'button',
          { name: 'Add to my workouts' }
        )
      );
      return screen.getByRole('dialog');
    };

    it('opens on the running programs from the run program page', () => {
      renderPage('/exercises/workout-splits?goal=running');
      expect(cardIds()).toEqual([
        'workout-split-runner_strength_2',
        'workout-split-runner_strength_2_garage',
        'workout-split-runner_strength_2_home',
      ]);
    });

    it('shows the suggested days and the dates, and leaves the days to the server', () => {
      const dialog = openAdd();
      for (const day of ['Tue', 'Thu']) {
        expect(
          within(dialog).getByRole('button', { name: day })
        ).toHaveAttribute('aria-pressed', 'true');
      }
      const dates = within(within(dialog).getByTestId('runner-schedule'));
      expect(
        dates.getByText(/Before the race: Mon, Feb 22 to Sun, Mar 7/)
      ).toBeInTheDocument();
      expect(dates.getByText(/No strength in race week/)).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole('checkbox'));
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Add program' })
      );
      expect(mutate).toHaveBeenCalledWith(
        {
          splitId: 'runner_strength_2',
          body: {
            planName: 'Strength for runners, 2 days (Gym)',
            sessionNames: { runner_a: 'Strength A', runner_b: 'Strength B' },
            activate: true,
            runner: {
              newToLifting: true,
              phases: {
                learn: { name: 'First weeks', note: expect.any(String) },
                build: { name: 'Full program', note: expect.any(String) },
                taper: { name: 'Before the race', note: expect.any(String) },
              },
            },
          },
        },
        expect.any(Object)
      );
    });

    it('sends picked days and earlier lifting experience', () => {
      const dialog = openAdd();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Tue' }));
      fireEvent.click(
        within(dialog).getByRole('switch', { name: 'I am new to lifting' })
      );
      fireEvent.click(within(dialog).getByRole('checkbox'));
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Add program' })
      );
      const { body } = mutate.mock.calls[0]?.[0] ?? {};
      expect(body.trainingDays).toEqual([4]);
      expect(body.runner.newToLifting).toBe(false);
    });

    it('says when only one session fits beside the runs', () => {
      (useRunnerSchedule as jest.Mock).mockReturnValue({
        data: { ...schedule, trainingDays: [2] },
        isError: false,
      });
      expect(
        within(openAdd()).getByText(/Only one session fits/)
      ).toBeInTheDocument();
    });
  });

  it('does not offer programs while acting on behalf of someone', () => {
    mockActingOnBehalf = true;
    renderPage();
    expect(screen.queryByTestId('workout-splits-list')).not.toBeInTheDocument();
    expect(
      screen.getByText(/Switch back to your own account/)
    ).toBeInTheDocument();
  });
});
