import { act, renderHook } from '@testing-library/react-native';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import { useLiveExerciseUnits } from '../../src/hooks/useExerciseDisplayUnit';
import type { PresetSessionResponse } from '@workspace/shared';

jest.mock('../../src/services/notifications', () => ({
  scheduleRestNotification: jest.fn(async () => 'n'),
  cancelScheduledNotification: jest.fn(async () => undefined),
  fireRestCompleteCue: jest.fn(),
  COMPLETE_SET_ACTION: 'complete-set',
  addNotificationResponseListener: jest.fn(() => ({ remove: jest.fn() })),
  dismissDeliveredNotification: jest.fn(async () => undefined),
}));
jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(async () => undefined),
}));

const session = {
  type: 'preset',
  id: 'session-1',
  entry_date: '2026-03-20',
  workout_preset_id: null,
  name: 'Push',
  description: null,
  notes: null,
  source: 'sparky',
  total_duration_minutes: 0,
  activity_details: [],
  exercises: [
    {
      id: 'e1',
      exercise_id: 'x1',
      exercise_snapshot: { id: 'x1', name: 'Bench', category: 'Strength' },
      activity_details: [],
      sets: [{ id: 1, set_number: 1, set_type: 'normal', reps: 5, weight: 60 }],
    },
  ],
} as unknown as PresetSessionResponse;

describe('useLiveExerciseUnits', () => {
  beforeEach(() => {
    __resetActiveWorkoutStoreForTests();
    useActiveWorkoutStore.getState().startWorkout(session);
  });

  it('follows the preference until the workout is switched, then toggles back', () => {
    const { result } = renderHook(() => useLiveExerciseUnits('e1', 'kg', 'km'));
    expect(result.current.weightUnit).toBe('kg');
    expect(result.current.switched.weight).toBe(false);

    act(() => result.current.toggle('weight'));
    expect(result.current.weightUnit).toBe('lbs');
    expect(result.current.switched.weight).toBe(true);
    expect(result.current.preferredWeightUnit).toBe('kg');

    act(() => result.current.toggle('weight'));
    expect(result.current.weightUnit).toBe('kg');
    expect(result.current.switched.weight).toBe(false);
  });

  it('never writes the preference', () => {
    const { result } = renderHook(() => useLiveExerciseUnits('e1', 'kg', 'km'));
    act(() => result.current.toggle('weight'));
    expect(useActiveWorkoutStore.getState().weightUnit).toBe('kg');
  });

  it('a switch switches every exercise, including one not in the session yet, and back', () => {
    const { result: other } = renderHook(() =>
      useLiveExerciseUnits('e2', 'kg', 'km')
    );
    const { result } = renderHook(() => useLiveExerciseUnits('e1', 'kg', 'km'));
    act(() => result.current.toggle('weight'));
    expect(other.current.weightUnit).toBe('lbs');
    expect(other.current.switched.weight).toBe(true);
    act(() => result.current.toggle('weight'));
    expect(other.current.weightUnit).toBe('kg');
    expect(result.current.weightUnit).toBe('kg');
  });
});
