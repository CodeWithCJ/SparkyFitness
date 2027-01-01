jest.mock('../../src/services/api/workoutEventsApi', () => ({
  sendWorkoutEvent: jest.fn(),
}));
jest.mock('../../src/services/notifications', () => ({
  scheduleRestNotification: jest.fn(async () => 'notif'),
  cancelScheduledNotification: jest.fn(async () => undefined),
  fireRestCompleteCue: jest.fn(),
  COMPLETE_SET_ACTION: 'complete-set',
  addNotificationResponseListener: jest.fn(() => ({ remove: jest.fn() })),
  dismissDeliveredNotification: jest.fn(async () => undefined),
}));
jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(async () => undefined),
}));
jest.mock('../../src/services/haptics', () => ({
  fireSuccessHaptic: jest.fn(),
  fireSelectionHaptic: jest.fn(),
}));

import {
  HYBRID_RACE_PRESET_DESCRIPTION,
  type PresetSessionResponse,
} from '@workspace/shared';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import { buildActiveWorkoutUpdateBody } from '../../src/utils/activeWorkoutPayload';
import { splitSummaryOf } from '../../src/utils/splitClock';

const START = 1_700_000_000_000;
/** The clock starts after the five second countdown. */
const ORIGIN = START + 5_000;

function exercise(index: number, name: string) {
  const run = name === 'Run';
  return {
    id: `ex-${index}`,
    exercise_id: `lib-${index}`,
    duration_minutes: 0,
    calories_burned: 0,
    entry_date: '2026-03-20',
    notes: null,
    distance: null,
    avg_heart_rate: null,
    source: null,
    exercise_snapshot: {
      name,
      category: run ? 'Cardio' : 'Strength',
      modality: run ? 'duration_distance' : 'weight_distance',
    },
    activity_details: [],
    sets: [
      {
        id: index + 1,
        set_number: 1,
        set_type: null,
        reps: null,
        weight: null,
        duration: null,
        distance: run ? 1 : 0.05,
        rest_time: 0,
        notes: null,
        rpe: null,
        completed_at: null,
      },
    ],
  };
}

const session = (
  names: string[],
  description: string | null = HYBRID_RACE_PRESET_DESCRIPTION
) =>
  ({
    type: 'preset',
    id: 'session-1',
    entry_date: '2026-03-20',
    name: 'Race',
    description,
    activity_details: [],
    exercises: names.map((name, i) => exercise(i, name)),
  }) as unknown as PresetSessionResponse;

const RACE = ['Run', 'Sled Push', 'Run', 'Sled Pull'];

const store = () => useActiveWorkoutStore.getState();
const tap = (setId: string, sec: number) =>
  store().completeSet(setId, ORIGIN + sec * 1000);
const seconds = () => splitSummaryOf(store())?.splits.map((s) => s.seconds);
const runDuration = () => store().session!.exercises[0]!.sets[0]!.duration;

describe('split clock', () => {
  beforeEach(() => {
    __resetActiveWorkoutStoreForTests();
    jest.useFakeTimers().setSystemTime(START);
  });
  afterEach(() => jest.useRealTimers());

  const start = (names = RACE, description?: string | null) => {
    store().startWorkout(session(names, description), {
      workoutFormat: 'for_time',
    });
    jest.setSystemTime(ORIGIN + 1_000_000);
  };

  it('is on for a race and off for other For Time workouts', () => {
    start();
    expect(store().splitClockEnabled).toBe(true);
    expect(store().splitTransitions).toBe(false);
    start(['Sled Push', 'Sled Pull']);
    expect(store().splitClockEnabled).toBe(false);
  });

  it('stays off for a race-shaped workout that was not made as a race', () => {
    start(RACE, null);
    expect(store().splitClockEnabled).toBe(false);
  });

  it('times each part from the tap before it and fills in the run', () => {
    start();
    tap('1', 300);
    tap('2', 420);
    expect(seconds()).toEqual([300, 120]);
    expect(runDuration()).toBe(300);
  });

  it('saves the kind and stops the finish time at the last tap', () => {
    start();
    ['1', '2', '3', '4'].forEach((id, i) => tap(id, (i + 1) * 100));
    const body = buildActiveWorkoutUpdateBody(
      { ...store(), session: store().session! },
      ORIGIN + 900_000
    );
    expect(body.activity_details?.[0]?.detail_data).toMatchObject({
      kind: 'hybrid_race',
      elapsed_seconds: 400,
    });
  });

  it('saves each station as long as its own split, not the runs before it', () => {
    start();
    [300, 420, 720, 800].forEach((sec, i) => tap(String(i + 1), sec));
    const body = buildActiveWorkoutUpdateBody(
      { ...store(), session: store().session! },
      ORIGIN + 900_000
    );
    expect(body.exercises?.map((e) => e.duration_minutes)).toEqual([
      5,
      2,
      5,
      80 / 60,
    ]);
  });

  it('undoes a wrong tap, restoring the earlier part and its clock', () => {
    start();
    tap('1', 300);
    tap('2', 302);
    store().undoSplit();
    expect(seconds()).toEqual([300]);
    expect(store().activeSetId).toBe('2');
    tap('2', 420);
    expect(seconds()).toEqual([300, 120]);
  });

  it('will not clear a middle part while a later one is done', () => {
    start();
    tap('1', 300);
    tap('2', 420);
    tap('3', 720);
    store().clearExerciseCompletions('ex-1');
    expect(seconds()).toEqual([300, 120, 300]);
    store().clearExerciseCompletions('ex-2');
    expect(seconds()).toEqual([300, 120]);
  });

  it('forgets the part starts when every completion is cleared', () => {
    start();
    tap('1', 300);
    tap('2', 420);
    store().clearAllCompletions();
    expect(store().setStartedAt).toEqual({});
    expect(seconds() ?? []).toEqual([]);
  });

  it('keeps the total when a split is edited', () => {
    start();
    tap('1', 300);
    tap('2', 420);
    store().adjustSplit(0, -5);
    expect(seconds()).toEqual([295, 125]);
    expect(runDuration()).toBe(295);
    expect(splitSummaryOf(store())?.totalSeconds).toBe(420);
  });
});
