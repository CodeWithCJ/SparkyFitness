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

const mockApiFetch = jest.fn();
jest.mock('../../src/services/api/apiClient', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

import {
  FORM_CHECK_DETAIL_TYPE,
  FORM_CHECK_PROVIDER_NAME,
  formCheckDetailDataSchema,
  type PresetSessionResponse,
} from '@workspace/shared';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
  type StoredSetFormCheck,
} from '../../src/stores/activeWorkoutStore';
import {
  buildActiveWorkoutCreateBody,
  buildActiveWorkoutUpdateBody,
} from '../../src/utils/activeWorkoutPayload';
import { saveMovementGuide } from '../../src/services/api/movementGuidesApi';

function makeSession(
  overrides?: Partial<PresetSessionResponse>
): PresetSessionResponse {
  return {
    id: 'session-1',
    name: 'Squat Day',
    entry_date: '2026-03-20',
    source: 'sparky',
    location: null,
    notes: null,
    description: null,
    finished_at: null,
    revision: 1,
    activity_details: [],
    exercises: [
      {
        id: 'entry-1',
        exercise_id: 'ex-squat',
        duration_minutes: 0,
        calories_burned: 0,
        entry_date: '2026-03-20',
        notes: null,
        distance: null,
        avg_heart_rate: null,
        source: null,
        exercise_snapshot: {
          name: 'Barbell Squat',
          category: 'Strength',
          modality: 'weight_reps',
        },
        activity_details: [],
        sets: [
          {
            id: 101,
            set_number: 1,
            set_type: null,
            reps: 5,
            weight: 100,
            duration: null,
            distance: null,
            rpe: null,
            rir: null,
            side: null,
            notes: null,
            rest_time: null,
            is_pr: false,
          },
        ],
      },
    ],
    ...overrides,
  } as PresetSessionResponse;
}

const SAMPLE_FORM: StoredSetFormCheck = {
  exercise: 'squat',
  view: 'front',
  setResult: {
    reference: 'first_reps',
    reps: [
      {
        lower_ms: 1200,
        lift_ms: 900,
        depth: 0.42,
        speed_vs_first: 1,
        off: [],
      },
    ],
    cues: [],
  },
};

describe('formCheckWorkout', () => {
  beforeEach(async () => {
    await __resetActiveWorkoutStoreForTests();
    mockApiFetch.mockReset();
  });

  it('attaches form_check to standard workout update payload', () => {
    const store = useActiveWorkoutStore.getState();
    store.startWorkout(makeSession(), { runId: 'run-1' });
    useActiveWorkoutStore.getState().setFormCheckForSet('101', SAMPLE_FORM);

    const state = useActiveWorkoutStore.getState();
    const body = buildActiveWorkoutUpdateBody({
      ...state,
      session: state.session!,
    });

    expect(body.activity_details).toHaveLength(1);
    const detail = body.activity_details![0]!;
    expect(detail.provider_name).toBe(FORM_CHECK_PROVIDER_NAME);
    expect(detail.detail_type).toBe(FORM_CHECK_DETAIL_TYPE);
    const parsed = formCheckDetailDataSchema.safeParse(detail.detail_data);
    expect(parsed.success).toBe(true);
  });

  it('omits invalid form_check without blocking workout save', () => {
    const store = useActiveWorkoutStore.getState();
    store.startWorkout(makeSession(), { runId: 'run-2' });
    useActiveWorkoutStore.getState().setFormCheckForSet('101', {
      ...SAMPLE_FORM,
      exercise: '', // invalid min(1)
    });

    const state = useActiveWorkoutStore.getState();
    const body = buildActiveWorkoutUpdateBody({
      ...state,
      session: state.session!,
    });

    expect(body.exercises).toHaveLength(1);
    expect(body.activity_details).toBeUndefined();
  });

  it('preserves wod_score alongside form_check on interval workouts', () => {
    const store = useActiveWorkoutStore.getState();
    store.startWorkout(makeSession(), {
      runId: 'run-3',
      workoutFormat: 'amrap',
    });
    useActiveWorkoutStore.getState().setFormCheckForSet('101', SAMPLE_FORM);

    const state = useActiveWorkoutStore.getState();
    const body = buildActiveWorkoutUpdateBody({
      ...state,
      session: state.session!,
    });

    expect(body.activity_details?.map((d) => d.detail_type)).toEqual([
      'wod_score',
      'form_check',
    ]);
  });

  it('includes form_check in offline create body', () => {
    const store = useActiveWorkoutStore.getState();
    store.startWorkout(makeSession(), {
      runId: 'run-4',
      pendingCreate: { entryDate: '2026-03-20' },
    });
    useActiveWorkoutStore.getState().setFormCheckForSet('101', SAMPLE_FORM);

    const state = useActiveWorkoutStore.getState();
    const createBody = buildActiveWorkoutCreateBody({
      ...state,
      session: state.session!,
    });

    expect(createBody?.activity_details?.map((d) => d.detail_type)).toEqual([
      'form_check',
    ]);
  });

  it('seeds formChecks on reopen and keeps them when adding a set', () => {
    const reopened = makeSession({
      activity_details: [
        {
          provider_name: FORM_CHECK_PROVIDER_NAME,
          detail_type: FORM_CHECK_DETAIL_TYPE,
          detail_data: {
            version: 1,
            exercises: [
              {
                exercise_entry_id: 'entry-1',
                exercise: 'squat',
                view: 'front',
                sets: [
                  {
                    set_id: 101,
                    set_number: 1,
                    ...SAMPLE_FORM.setResult,
                  },
                ],
              },
            ],
          },
        },
      ],
    });
    useActiveWorkoutStore.getState().startWorkout(reopened, { runId: 'run-5' });
    expect(useActiveWorkoutStore.getState().formChecks['101']).toEqual(
      SAMPLE_FORM
    );

    useActiveWorkoutStore.getState().addOtherSideSet('101');
    expect(useActiveWorkoutStore.getState().formChecks['101']).toEqual(
      SAMPLE_FORM
    );
  });

  it('prunes formChecks when a set is deleted or exercise is swapped', () => {
    const session = makeSession({
      exercises: [
        {
          ...makeSession().exercises[0]!,
          sets: [
            { ...makeSession().exercises[0]!.sets[0]!, id: 101, set_number: 1 },
            { ...makeSession().exercises[0]!.sets[0]!, id: 102, set_number: 2 },
          ],
        },
      ],
    });
    useActiveWorkoutStore.getState().startWorkout(session, { runId: 'run-6' });
    useActiveWorkoutStore.getState().setFormCheckForSet('101', SAMPLE_FORM);
    useActiveWorkoutStore.getState().setFormCheckForSet('102', SAMPLE_FORM);

    useActiveWorkoutStore.getState().deleteSet('102');
    expect(useActiveWorkoutStore.getState().formChecks['102']).toBeUndefined();
    expect(useActiveWorkoutStore.getState().formChecks['101']).toEqual(
      SAMPLE_FORM
    );

    useActiveWorkoutStore.getState().replaceExercise('entry-1', {
      id: 'ex-deadlift',
      name: 'Barbell Deadlift',
      category: 'Strength',
      modality: 'weight_reps',
    } as never);
    expect(useActiveWorkoutStore.getState().formChecks['101']).toBeUndefined();
  });

  it('remaps temp set IDs to server set IDs in applyServerSession', () => {
    const tempSession = makeSession({
      exercises: [
        {
          ...makeSession().exercises[0]!,
          sets: [
            { ...makeSession().exercises[0]!.sets[0]!, id: -1, set_number: 1 },
          ],
        },
      ],
    });
    useActiveWorkoutStore
      .getState()
      .startWorkout(tempSession, { runId: 'run-7' });
    useActiveWorkoutStore.getState().setFormCheckForSet('-1', SAMPLE_FORM);

    const serverSession = makeSession({
      exercises: [
        {
          ...makeSession().exercises[0]!,
          sets: [
            { ...makeSession().exercises[0]!.sets[0]!, id: 505, set_number: 1 },
          ],
        },
      ],
    });
    const rev = useActiveWorkoutStore.getState().sessionRevision;
    useActiveWorkoutStore
      .getState()
      .applyServerSession(serverSession, rev, ['entry-1'], [['-1']]);

    const state = useActiveWorkoutStore.getState();
    expect(state.formChecks['-1']).toBeUndefined();
    expect(state.formChecks['505']).toEqual(SAMPLE_FORM);
  });

  it('retries saveMovementGuide without form field on HTTP 400', async () => {
    mockApiFetch
      .mockRejectedValueOnce(
        Object.assign(new Error('Bad Request'), { statusCode: 400 })
      )
      .mockResolvedValueOnce({ id: 'guide-1' });

    const body = {
      exercise_id: 'ex-1',
      source: 'camera' as const,
      view: 'front' as const,
      guide: {
        kind: 'camera' as const,
        joint: 'knee' as const,
        view: 'front' as const,
        sideRule: 'either' as const,
        range: { min: 0.2, max: 0.9 },
        reps: 8,
        form: {
          exercise: 'squat' as const,
          views: {
            front: {
              sampleCount: 8,
              depth: { median: 0.4, spread: 0.05 },
              kneeRatio: { median: 1.0, spread: 0.1 },
            },
          },
        },
      },
    };

    const res = await saveMovementGuide(body);
    expect(res).toEqual({ id: 'guide-1' });
    expect(mockApiFetch).toHaveBeenCalledTimes(2);
    const secondCallBody = (
      mockApiFetch.mock.calls[1]![0] as { body: typeof body }
    ).body;
    expect('form' in secondCallBody.guide).toBe(false);
  });

  it('groups front and side sets on the same exercise into separate form_check entries', () => {
    const session = makeSession({
      exercises: [
        {
          ...makeSession().exercises[0]!,
          sets: [
            { ...makeSession().exercises[0]!.sets[0]!, id: 101, set_number: 1 },
            { ...makeSession().exercises[0]!.sets[0]!, id: 102, set_number: 2 },
          ],
        },
      ],
    });
    useActiveWorkoutStore.getState().startWorkout(session, { runId: 'run-8' });
    useActiveWorkoutStore
      .getState()
      .setFormCheckForSet('101', { ...SAMPLE_FORM, view: 'front' });
    useActiveWorkoutStore
      .getState()
      .setFormCheckForSet('102', { ...SAMPLE_FORM, view: 'side' });

    const state = useActiveWorkoutStore.getState();
    const body = buildActiveWorkoutUpdateBody({
      ...state,
      session: state.session!,
    });
    const detail = body.activity_details?.find(
      (d) => d.detail_type === FORM_CHECK_DETAIL_TYPE
    );
    const parsed = formCheckDetailDataSchema.parse(detail?.detail_data);
    expect(parsed.exercises).toHaveLength(2);
    expect(parsed.exercises.map((e) => e.view)).toEqual(['front', 'side']);
    expect(parsed.exercises[0]?.sets.map((s) => s.set_number)).toEqual([1]);
    expect(parsed.exercises[1]?.sets.map((s) => s.set_number)).toEqual([2]);
  });
});
