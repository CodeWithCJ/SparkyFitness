import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import type { ExerciseSessionResponse } from '@workspace/shared';
import ExerciseSummary from '../../src/components/ExerciseSummary';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/hooks/useActiveWorkoutPlan', () => ({
  useActiveWorkoutPlans: () => ({ plans: [] }),
}));
jest.mock('../../src/hooks/useCalorieLink', () => ({
  useClearCalorieLink: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock('../../src/components/LinkSyncedWorkoutSheet', () => () => null);
jest.mock('../../src/components/SwipeableExerciseRow', () => {
  const { Pressable, Text } = require('react-native');
  return ({
    session,
    onPress,
  }: {
    session: { id: string };
    onPress: () => void;
  }) => (
    <Pressable onPress={onPress} testID={`row-${session.id}`}>
      <Text>{session.id}</Text>
    </Pressable>
  );
});

const entry = (id: string, source: string, extra: object = {}) =>
  ({
    type: 'individual',
    id,
    source,
    entry_date: '2026-10-23',
    duration_minutes: 60,
    calories_burned: 300,
    calorie_link_id: 'link-1',
    ...extra,
  }) as unknown as ExerciseSessionResponse;

describe('ExerciseSummary with a linked workout', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  it('shows one row, opens the stored copy, and lists both on request', () => {
    const logged = entry('logged', 'manual', { calories_applied: 0 });
    const synced = entry('synced', 'Garmin', { avg_heart_rate: 128 });
    const onPressWorkout = jest.fn();
    const view = render(
      <ExerciseSummary
        exerciseEntries={[logged, synced]}
        entryDate="2026-10-23"
        onPressWorkout={onPressWorkout}
      />
    );

    expect(view.queryByTestId('row-synced')).toBeNull();
    fireEvent.press(view.getByTestId('row-logged'));
    // The second argument is the copy that recorded the map and heart rate.
    expect(onPressWorkout).toHaveBeenCalledWith(logged, synced);

    fireEvent.press(view.getByTestId('linked-workout-link-1'));
    fireEvent.press(view.getByTestId('linked-copy-synced'));
    expect(onPressWorkout).toHaveBeenLastCalledWith(synced);
    expect(view.getByTestId('linked-workout-more')).toBeTruthy();
  });

  it('opens the recording with the heart rate of the copy chosen for it', () => {
    const logged = entry('logged', 'manual', {
      avg_heart_rate: 140,
      link_supplies: ['exercises', 'heart_rate'],
    });
    const synced = entry('synced', 'Garmin', {
      avg_heart_rate: 160,
      distance: 5,
      link_supplies: ['route'],
    });
    const onPressWorkout = jest.fn();
    const view = render(
      <ExerciseSummary
        exerciseEntries={[logged, synced]}
        entryDate="2026-10-23"
        onPressWorkout={onPressWorkout}
      />
    );

    fireEvent.press(view.getByTestId('row-logged'));
    expect(onPressWorkout).toHaveBeenCalledWith(
      logged,
      expect.objectContaining({ id: 'synced', avg_heart_rate: 140 })
    );
  });
});
