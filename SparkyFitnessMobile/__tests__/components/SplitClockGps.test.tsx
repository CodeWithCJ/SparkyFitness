import React from 'react';
import { act, render } from '@testing-library/react-native';
import type { PresetSessionResponse } from '@workspace/shared';
import SplitClock from '../../src/components/SplitClock';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';

jest.mock('../../src/hooks/useHybridRace', () => ({
  useHybridRaceLastAttempt: () => ({ data: undefined }),
}));
jest.mock('../../src/hooks/useRunLegGps', () => ({
  useRunLegGps: () => ({ meters: 0, unavailable: false }),
}));

const session = {
  type: 'preset',
  id: 'session-1',
  name: 'Race',
  exercises: [
    {
      id: 'entry-1',
      exercise_id: 'ex-1',
      exercise_snapshot: {
        id: 'ex-1',
        name: 'Run',
        category: 'cardio',
        modality: 'duration_distance',
      },
      sets: [
        {
          id: 101,
          set_number: 1,
          set_type: 'normal',
          reps: null,
          weight: null,
          duration: null,
          // A live start keeps the plan apart from the set.
          distance: null,
          rest_time: 0,
          notes: null,
          rpe: null,
        },
      ],
    },
  ],
} as unknown as PresetSessionResponse;

describe('SplitClock GPS', () => {
  beforeEach(() => {
    __resetActiveWorkoutStoreForTests();
  });

  it('offers GPS on a run whose distance is only planned', () => {
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(session, {
        workoutFormat: 'for_time',
        plannedSetValues: [
          [{ weight: null, reps: null, duration: null, distance: 1 }],
        ],
      });
      useActiveWorkoutStore.setState({ splitClockEnabled: true });
    });
    const view = render(<SplitClock />);
    expect(view.queryByTestId('split-clock-gps')).not.toBeNull();
  });
});
