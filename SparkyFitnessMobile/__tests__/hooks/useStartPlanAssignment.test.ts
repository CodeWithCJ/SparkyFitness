import { renderHook } from '@testing-library/react-native';
import { useStartPlanAssignment } from '../../src/hooks/useStartPlanAssignment';
import { useStartLiveWorkout } from '../../src/hooks/useStartLiveWorkout';
import type {
  WorkoutPlanAssignment,
  WorkoutPlanTemplate,
} from '../../src/types/workoutPlans';

jest.mock('../../src/hooks/useStartLiveWorkout', () => ({
  useStartLiveWorkout: jest.fn(),
}));
jest.mock('../../src/hooks/useWorkoutPresets', () => ({
  useWorkoutPresets: () => ({ presets: [] }),
}));

it('passes cardio targets from a plan assignment into the live workout', async () => {
  const startLiveWorkout = jest.fn();
  jest.mocked(useStartLiveWorkout).mockReturnValue({
    startLiveWorkout,
    isStarting: false,
  });
  const assignment: WorkoutPlanAssignment = {
    id: '1',
    template_id: 'plan',
    day_of_week: 1,
    sort_order: 0,
    exercise_id: 'run',
    modality: 'duration_distance',
    sets: [
      {
        id: 1,
        set_number: 1,
        set_type: 'normal',
        reps: null,
        weight: null,
        duration: 1800,
        distance: 5,
        target_pace: 360,
        target_rpe: 6,
        rest_time: null,
        notes: null,
      },
    ],
  };
  const plan: WorkoutPlanTemplate = {
    id: 'plan',
    user_id: 'owner',
    plan_name: 'Running',
    start_date: '2026-12-28',
    is_active: true,
    schedule_type: 'weekly',
    assignments: [assignment],
  };
  const { result } = renderHook(() =>
    useStartPlanAssignment({ navigate: jest.fn() })
  );
  await result.current(plan, assignment);
  expect(
    startLiveWorkout.mock.calls[0]?.[0].exercises[0].sets[0].planned
  ).toEqual({ duration: 1800, distance: 5, pace: 360, rpe: 6 });
});
