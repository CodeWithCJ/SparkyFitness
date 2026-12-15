import { renderHook, act } from '@testing-library/react-native';
import { useHydrateWorkoutExerciseSettings } from '../../src/hooks/useHydrateWorkoutExerciseSettings';
import { hydrateExerciseSettings } from '../../src/utils/hydrateExerciseSettings';
import {
  useActiveWorkoutStore,
  __resetActiveWorkoutStoreForTests,
} from '../../src/stores/activeWorkoutStore';

jest.mock('../../src/utils/hydrateExerciseSettings', () => ({
  hydrateExerciseSettings: jest.fn(() => Promise.resolve()),
}));

function sessionWith(
  snapshots: { id: string; load_convention?: 'per_side' | 'total' }[]
) {
  return {
    id: 'session-1',
    name: 'Workout',
    entry_date: '2026-12-11',
    exercises: snapshots.map((snapshot, index) => ({
      id: `entry-${index}`,
      exercise_id: snapshot.id,
      exercise_snapshot: { name: 'Exercise', ...snapshot },
      sets: [],
    })),
  };
}

describe('useHydrateWorkoutExerciseSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetActiveWorkoutStoreForTests();
  });

  it('asks about an exercise whose snapshot has no setting, once', () => {
    useActiveWorkoutStore.setState({
      session: sessionWith([
        { id: 'ex-missing' },
        { id: 'ex-known', load_convention: 'total' },
      ]) as never,
    });

    const { rerender } = renderHook(() => useHydrateWorkoutExerciseSettings());
    rerender({});

    expect(hydrateExerciseSettings).toHaveBeenCalledTimes(1);
    expect(hydrateExerciseSettings).toHaveBeenCalledWith({ id: 'ex-missing' });
  });

  it('asks about an exercise added later', () => {
    useActiveWorkoutStore.setState({
      session: sessionWith([
        { id: 'ex-known', load_convention: 'total' },
      ]) as never,
    });
    renderHook(() => useHydrateWorkoutExerciseSettings());
    expect(hydrateExerciseSettings).not.toHaveBeenCalled();

    act(() => {
      useActiveWorkoutStore.setState({
        session: sessionWith([
          { id: 'ex-known', load_convention: 'total' },
          { id: 'ex-new' },
        ]) as never,
      });
    });

    expect(hydrateExerciseSettings).toHaveBeenCalledWith({ id: 'ex-new' });
  });

  it('does nothing with no workout running', () => {
    renderHook(() => useHydrateWorkoutExerciseSettings());
    expect(hydrateExerciseSettings).not.toHaveBeenCalled();
  });
});
