import { act } from '@testing-library/react-native';
import type { PresetSessionResponse } from '@workspace/shared';
import { buildWatchWorkoutStartPayload } from '../../src/hooks/useStartLiveWorkout';
import { queryClient } from '../../src/hooks/queryClient';
import { featureChoicesQueryKey } from '../../src/hooks/queryKeys';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';

jest.mock('../../modules/watch-connectivity', () => ({
  __esModule: true,
  default: { isSupported: jest.fn(() => true), isPaired: jest.fn(() => true) },
}));

function sessionWith(modality: string, set: Record<string, unknown>) {
  return {
    type: 'preset',
    id: 'session-1',
    name: 'Day',
    exercises: [
      {
        id: 'entry-1',
        exercise_id: 'ex-1',
        exercise_snapshot: { id: 'ex-1', name: 'Thing', modality },
        sets: [
          {
            id: 101,
            set_number: 1,
            set_type: 'normal',
            reps: null,
            weight: null,
            duration: null,
            distance: null,
            rest_time: 60,
            notes: null,
            rpe: null,
            ...set,
          },
        ],
      },
    ],
  } as unknown as PresetSessionResponse;
}

function firstSet(session: PresetSessionResponse) {
  act(() => {
    useActiveWorkoutStore.getState().startWorkout(session);
  });
  const payload = buildWatchWorkoutStartPayload(
    session,
    ((_key: string, opts?: { defaultValue?: string }) =>
      opts?.defaultValue ?? '') as never,
    Date.now()
  );
  return payload.exercises[0].sets[0];
}

describe('buildWatchWorkoutStartPayload set kinds', () => {
  beforeEach(() => {
    __resetActiveWorkoutStoreForTests();
  });

  it("sends the set's own rest apart from the rest before it", () => {
    const set = firstSet(sessionWith('weight_reps', { rest_time: 90 }));
    expect(set).toMatchObject({ restAfterSeconds: 90 });
  });

  it("names the other side of a pair and keeps every set's own rest", () => {
    const session = sessionWith('weight_reps', { rest_time: 90 });
    const base = (session.exercises[0] as any).sets[0];
    (session.exercises[0] as any).sets = [
      { ...base, id: 101, set_number: 1, side: 'left' },
      { ...base, id: 102, set_number: 2, side: 'right' },
      { ...base, id: 103, set_number: 3, side: 'left' },
    ];
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(session);
    });
    const payload = buildWatchWorkoutStartPayload(
      session,
      ((_key: string, opts?: { defaultValue?: string }) =>
        opts?.defaultValue ?? '') as never,
      Date.now()
    );
    const sets = payload.exercises[0].sets;
    // The watch skips the rest only when the next set it moves on to is the
    // named partner, so the configured rest stays on every set.
    expect(sets.map((s) => s.restAfterSeconds)).toEqual([90, 90, 90]);
    expect(sets.map((s) => s.sideSwitchSetId)).toEqual(['102', null, null]);
    expect(sets.map((s) => s.restSeconds)).toEqual([90, 0, 90]);
  });

  it('takes no rest between the parts of a split clock workout', () => {
    const session = sessionWith('weight_reps', { rest_time: 90 });
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.setState({
        workoutFormat: 'for_time',
        splitClockEnabled: true,
      });
    });
    const payload = buildWatchWorkoutStartPayload(
      session,
      ((_key: string, opts?: { defaultValue?: string }) =>
        opts?.defaultValue ?? '') as never,
      Date.now()
    );
    expect(payload.splitClock).toBe(true);
    expect(payload.exercises[0].sets[0]).toMatchObject({
      restSeconds: 0,
      restAfterSeconds: 0,
    });
  });

  it('marks a carry and sends its distance in km', () => {
    const set = firstSet(
      sessionWith('weight_distance', { weight: 40, distance: 0.03 })
    );
    expect(set).toMatchObject({
      carry: true,
      targetWeightKg: 40,
      targetDistanceKm: 0.03,
      targetReps: null,
    });
    expect(set.timed).toBeUndefined();
  });

  it('marks a loaded hold as timed and weighted', () => {
    const set = firstSet(
      sessionWith('weight_duration', { weight: 20, duration: 45 })
    );
    expect(set).toMatchObject({
      timed: true,
      weighted: true,
      targetWeightKg: 20,
      targetDurationSec: 45,
      targetReps: null,
    });
    expect(set.carry).toBeUndefined();
  });

  it('leaves an ordinary set unmarked', () => {
    const set = firstSet(sessionWith('weight_reps', { weight: 60, reps: 5 }));
    expect(set.carry).toBeUndefined();
    expect(set.weighted).toBeUndefined();
    expect(set.timed).toBeUndefined();
  });

  it('sanitizes NaN and infinite numeric fields in the start payload', () => {
    const session = sessionWith('weight_reps', {
      weight: NaN,
      reps: Infinity,
      rest_time: NaN,
    });
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.setState({
        timeCapSeconds: NaN,
        startedAt: NaN,
      });
    });
    const payload = buildWatchWorkoutStartPayload(
      session,
      ((_key: string, opts?: { defaultValue?: string }) =>
        opts?.defaultValue ?? '') as never,
      Date.now()
    );
    const set = payload.exercises[0].sets[0];
    expect(set.targetWeightKg).toBeNull();
    expect(set.targetReps).toBeNull();
    expect(Number.isFinite(set.restSeconds)).toBe(true);
    expect(Number.isFinite(set.restAfterSeconds)).toBe(true);
    expect(payload.timeCapSeconds).toBeNull();
    expect(payload.startedAt).toBeNull();
  });
});

describe('buildWatchWorkoutStartPayload rep counting', () => {
  const build = (name: string) => {
    const session = sessionWith('weight_reps', {});
    (session.exercises[0] as any).exercise_snapshot.name = name;
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(session);
    });
    return buildWatchWorkoutStartPayload(
      session,
      ((key: string) => key) as never,
      Date.now()
    ).exercises[0];
  };

  beforeEach(() => {
    __resetActiveWorkoutStoreForTests();
    queryClient.clear();
  });

  it('says nothing while the feature is off', () => {
    expect(build('Dumbbell Curl')).not.toHaveProperty('countReps');
  });

  it('asks the watch to count only moves where the wrist moves', () => {
    queryClient.setQueryData(featureChoicesQueryKey, {
      feature_choices: { mobile: { repCounting: true } },
    });
    expect(build('Dumbbell Curl').countReps).toBe(true);
    expect(build('Leg Press')).not.toHaveProperty('countReps');
  });
});
