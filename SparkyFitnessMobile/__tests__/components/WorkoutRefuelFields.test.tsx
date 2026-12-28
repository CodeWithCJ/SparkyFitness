import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import WorkoutRefuelFields from '../../src/components/WorkoutRefuelFields';
import { workoutRefuelLabel } from '../../src/utils/workoutRefuelLabel';
import i18n from '../../src/localization/i18n';

const show = (
  props: Partial<React.ComponentProps<typeof WorkoutRefuelFields>> = {}
) => {
  const onSave = jest.fn();
  const screen = render(
    <WorkoutRefuelFields
      rules={{ calorie_goal_adjustment_mode: 'adaptive' }}
      percentage={0}
      weightUnit="lbs"
      energyUnit="kcal"
      onSave={onSave}
      {...props}
    />
  );
  return { onSave, screen };
};

describe('WorkoutRefuelFields', () => {
  it('shows the effect before it is on, and turns on at 50%', () => {
    const { onSave, screen } = show();
    expect(screen.getByTestId('workout-refuel-effect')).toHaveTextContent(
      /50% adds 200 kcal.*0\.22 lbs less a week/
    );
    fireEvent(screen.getByLabelText('Workout refuel'), 'valueChange', true);
    expect(onSave).toHaveBeenCalledWith(50);
  });

  it('changes the percentage and turns off at 0', () => {
    const { onSave, screen } = show({ percentage: 50 });
    fireEvent.press(screen.getByText('75%'));
    expect(onSave).toHaveBeenLastCalledWith(75);
    fireEvent(screen.getByLabelText('Workout refuel'), 'valueChange', false);
    expect(onSave).toHaveBeenLastCalledWith(0);
  });

  it('says when the setting does nothing', () => {
    const { screen } = show({
      rules: { calorie_goal_adjustment_mode: 'fixed' },
    });
    expect(screen.getByTestId('workout-refuel-status')).toBeTruthy();
    expect(screen.queryByTestId('workout-refuel-effect')).toBeNull();
  });
});

it('labels a day only when workouts added something', () => {
  const day = { percentage: 50, workoutKcal: 400, addedKcal: 200 };
  expect(workoutRefuelLabel(day, 'kcal', i18n.t)).toBe(
    '+200 kcal from your workouts'
  );
  expect(workoutRefuelLabel(undefined, 'kcal', i18n.t)).toBeNull();
});
