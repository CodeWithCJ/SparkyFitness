import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import CardioSetTargets from '../../src/components/CardioSetTargets';
import type { WorkoutCardSet } from '../../src/utils/workoutSession';

jest.mock('uniwind', () => ({
  useCSSVariable: jest.fn((names: string | string[]) =>
    Array.isArray(names) ? names.map(() => '#000') : '#000'
  ),
}));

const planned = { duration: 720, distance: 2.414016, pace: 298.258, rpe: 8 };

const renderTargets = (
  set: Partial<WorkoutCardSet>,
  props: Partial<React.ComponentProps<typeof CardioSetTargets>> = {}
) =>
  render(
    <CardioSetTargets
      set={{
        id: 101,
        set_number: 1,
        weight: null,
        reps: null,
        duration: null,
        distance: null,
        ...set,
      }}
      mode="live"
      distanceUnit="miles"
      accountDistanceUnit="miles"
      exerciseName="Run"
      {...props}
    />
  );

describe('CardioSetTargets', () => {
  it('uses the available field width for minutes and seconds at large text sizes', () => {
    const size = jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 320, height: 800, scale: 3, fontScale: 3.2 });
    try {
      const row = renderTargets(
        { target_pace: 300 },
        {
          mode: 'edit',
          distanceUnit: 'km',
          accountDistanceUnit: 'km',
          onCommitTargets: jest.fn(),
        }
      );
      const input = row.getByLabelText(
        'Target pace in minutes and seconds per km for Run'
      );
      expect(input.props.value).toBe('5:00');
      expect(input.props.className.split(/\s+/)).toContain('w-full');
    } finally {
      size.mockRestore();
    }
  });

  it('draws nothing for a set without a plan', () => {
    expect(renderTargets({}).toJSON()).toBeNull();
  });

  it('shows the plan during a workout and takes the RPE it felt like', () => {
    const onCommitField = jest.fn();
    const { getByText, getByLabelText } = renderTargets(
      { planned },
      { onCommitField }
    );
    expect(getByText('Target: 1.5 mi · 12:00 · 8:00 /mi · RPE 8')).toBeTruthy();

    const rpe = getByLabelText('Your RPE from 1 to 10 for Run');
    fireEvent.changeText(rpe, '7.5');
    expect(onCommitField).toHaveBeenLastCalledWith('101', { rpe: 7.5 });
    fireEvent.changeText(rpe, '75');
    expect(onCommitField).toHaveBeenCalledTimes(1);
  });

  it('compares planned with actual on a logged workout', () => {
    const { getByText } = renderTargets(
      { planned, duration: 708, distance: 2.414016 },
      { mode: 'view' }
    );
    expect(getByText('Time 12:00 → 11:48 (-0:12)')).toBeTruthy();
    expect(getByText('Pace 8:00 /mi → 7:52 /mi (-0:08)')).toBeTruthy();
    expect(getByText('RPE 8 → not logged')).toBeTruthy();
  });

  it('shows the pace and RPE of a preset being viewed', () => {
    const { getByText } = renderTargets(
      { target_pace: 300, target_rpe: 8, duration: 720 },
      { mode: 'view', distanceUnit: 'm', accountDistanceUnit: 'km' }
    );
    expect(getByText('Target: 5:00 /km · RPE 8')).toBeTruthy();
  });

  it('edits the targets in the preset form, pace stored per km', () => {
    const onCommitTargets = jest.fn();
    const { getByLabelText } = renderTargets(
      {},
      { mode: 'edit', onCommitTargets }
    );
    const pace = getByLabelText(
      'Target pace in minutes and seconds per mi for Run'
    );
    fireEvent.changeText(pace, '800');
    expect(onCommitTargets.mock.lastCall[1].targetPace).toBeCloseTo(298.26, 1);
    fireEvent.changeText(pace, '');
    expect(onCommitTargets).toHaveBeenLastCalledWith('101', {
      targetPace: null,
    });

    fireEvent.changeText(
      getByLabelText('Target RPE from 1 to 10 for Run'),
      '8'
    );
    expect(onCommitTargets).toHaveBeenLastCalledWith('101', { targetRpe: 8 });
  });
});
