import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { RunnerScheduleResponse } from '@workspace/shared';
import WorkoutSplitImportScreen from '../../src/screens/WorkoutSplitImportScreen';
import { useImportWorkoutSplit } from '../../src/hooks/useImportWorkoutSplit';
import { useRunnerSchedule } from '../../src/hooks/useRunnerSchedule';

const metrics = {
  insets: { top: 0, bottom: 0, left: 0, right: 0 },
  frame: { x: 0, y: 0, width: 390, height: 844 },
};

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useImportWorkoutSplit', () => ({
  useImportWorkoutSplit: jest.fn(),
}));
jest.mock('../../src/hooks/useRunnerSchedule', () => ({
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

const dispatch = jest.fn();
const goBack = jest.fn();
const importSplitAsync = jest.fn();

const renderScreen = (
  splitId: string,
  trainer?: { venue: 'gym'; sessionMinutes: 40; focus: 'core' }
) => {
  const props = {
    navigation: { dispatch, getState: () => ({ key: 'stack-key' }), goBack },
    route: {
      key: 'WorkoutSplitImport',
      name: 'WorkoutSplitImport',
      params: { splitId, trainer },
    },
  } as unknown as React.ComponentProps<typeof WorkoutSplitImportScreen>;
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <WorkoutSplitImportScreen {...props} />
    </SafeAreaProvider>
  );
};

const accept = () =>
  fireEvent(
    screen.getByLabelText('Accept the medical disclaimer'),
    'valueChange',
    true
  );

describe('WorkoutSplitImportScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useImportWorkoutSplit).mockReturnValue({
      importSplitAsync,
      isPending: false,
    });
    jest.mocked(useRunnerSchedule).mockReturnValue({
      data: schedule,
      isError: false,
    } as ReturnType<typeof useRunnerSchedule>);
    importSplitAsync.mockResolvedValue({
      planId: 7,
      presetIds: {},
      addedExerciseCount: 0,
    });
  });

  it('does not add until the disclaimer is accepted', () => {
    renderScreen('linear_5x5');
    fireEvent.press(screen.getByText('Add program'));
    expect(importSplitAsync).not.toHaveBeenCalled();
  });

  it('adds with the shown names, then opens the workout plans', async () => {
    renderScreen('linear_5x5');
    accept();
    fireEvent.press(screen.getByLabelText('Monday'));
    await act(async () => {
      fireEvent.press(screen.getByText('Add program'));
    });

    expect(importSplitAsync).toHaveBeenCalledWith({
      splitId: 'linear_5x5',
      body: {
        planName: 'Linear 5x5 (Garage gym)',
        sessionNames: { workout_a: 'Workout A', workout_b: 'Workout B' },
        activate: true,
        trainingDays: [1],
      },
    });
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' })
    );
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'REPLACE',
        payload: expect.objectContaining({ name: 'WorkoutPlans' }),
        target: 'stack-key',
      })
    );
  });

  it('sends the edited name and the active switch', async () => {
    renderScreen('linear_5x5');
    fireEvent.changeText(screen.getByLabelText('Plan name'), '  My 5x5  ');
    fireEvent(
      screen.getByLabelText('Make it my active plan'),
      'valueChange',
      false
    );
    accept();
    await act(async () => {
      fireEvent.press(screen.getByText('Add program'));
    });

    expect(importSplitAsync).toHaveBeenCalledWith({
      splitId: 'linear_5x5',
      body: expect.objectContaining({ planName: 'My 5x5', activate: false }),
    });
  });

  it('suggests days and dates for a runner and leaves the days to the server', async () => {
    renderScreen('runner_strength_2_home');
    const dates = within(screen.getByTestId('runner-schedule'));
    expect(
      dates.getByText('Before the race: Mon, Feb 22 to Sun, Mar 7')
    ).toBeTruthy();
    expect(dates.getByText(/No strength in race week/)).toBeTruthy();
    accept();
    await act(async () => {
      fireEvent.press(screen.getByText('Add program'));
    });

    expect(importSplitAsync).toHaveBeenCalledWith({
      splitId: 'runner_strength_2_home',
      body: {
        planName: 'Strength for runners, 2 days (At home)',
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
    });
  });

  it('sends a runner’s picked days and lifting experience', async () => {
    renderScreen('runner_strength_2');
    fireEvent.press(screen.getByLabelText('Tuesday'));
    fireEvent(
      screen.getByLabelText('I am new to lifting'),
      'valueChange',
      false
    );
    accept();
    await act(async () => {
      fireEvent.press(screen.getByText('Add program'));
    });

    const { body } = importSplitAsync.mock.calls[0][0];
    expect(body.trainingDays).toEqual([4]);
    expect(body.runner.newToLifting).toBe(false);
  });

  it('stays on the screen when the import fails', async () => {
    importSplitAsync.mockRejectedValue(new Error('502'));
    renderScreen('linear_5x5');
    accept();
    await act(async () => {
      fireEvent.press(screen.getByText('Add program'));
    });

    expect(dispatch).not.toHaveBeenCalled();
    expect(Toast.show).not.toHaveBeenCalled();
  });

  it('says so for an unknown program', () => {
    renderScreen('nope');
    expect(screen.getByText('This program is not available.')).toBeTruthy();
    fireEvent.press(screen.getByText('Go back'));
    expect(goBack).toHaveBeenCalled();
  });

  it('sends the program finder\u2019s answers with the program', async () => {
    const trainer = {
      venue: 'gym',
      sessionMinutes: 40,
      focus: 'core',
    } as const;
    renderScreen('push_pull_legs_3', trainer);
    accept();
    await act(async () => {
      fireEvent.press(screen.getByText('Add program'));
    });

    expect(importSplitAsync).toHaveBeenCalledWith({
      splitId: 'push_pull_legs_3',
      body: expect.objectContaining({ trainer }),
    });
  });

  it('sends no answers when the program is added as it is', async () => {
    renderScreen('linear_5x5');
    accept();
    await act(async () => {
      fireEvent.press(screen.getByText('Add program'));
    });

    expect(importSplitAsync.mock.calls[0][0].body.trainer).toBeUndefined();
  });
});
