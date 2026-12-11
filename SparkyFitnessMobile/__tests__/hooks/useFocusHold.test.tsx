import { act, renderHook } from '@testing-library/react-native';
import type { PresetSessionResponse } from '@workspace/shared';
import type { Exercise } from '../../src/types/exercise';
import { useFocusHold } from '../../src/hooks/useFocusHold';
import {
  resolveLiveSetId,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { playIntervalCue } from '../../src/services/sounds';

jest.mock('../../src/services/sounds', () => ({
  playIntervalCue: jest.fn(),
  setRestKeepAlive: jest.fn(),
  willBackgroundRestChimeSound: jest.fn(async () => false),
}));
jest.mock('../../src/services/haptics', () => ({
  fireSuccessHaptic: jest.fn(),
  fireSelectionHaptic: jest.fn(),
  fireImpactHaptic: jest.fn(),
}));

function makeSession(duration: number | null): PresetSessionResponse {
  return {
    id: 's',
    exercises: [
      {
        id: 'e1',
        exercise_id: 'x1',
        exercise_snapshot: { name: 'Plank', modality: 'duration' },
        sets: [{ id: 11, set_number: 1, duration }],
      },
    ],
  } as unknown as PresetSessionResponse;
}

describe('useFocusHold', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(1_700_000_000_000);
    useActiveWorkoutStore.setState({
      setTimerStartedAt: {},
      plannedSetValues: {},
      setRenderKeys: {},
    });
    useAppPreferencesStore.setState({ watchHoldCountdown: true });
    (playIntervalCue as jest.Mock).mockClear();
  });
  afterEach(() => jest.useRealTimers());

  function setup(duration: number | null, onFinish = jest.fn()) {
    const hook = renderHook(() =>
      useFocusHold({
        session: makeSession(duration),
        activeSetId: '11',
        enabled: true,
        onFinish,
      })
    );
    return { ...hook, onFinish };
  }

  it('is idle for a timed set until started and exposes the planned length', () => {
    const { result } = setup(45);
    expect(result.current.phase).toBe('idle');
    expect(result.current.setId).toBe('11');
    expect(result.current.targetSec).toBe(45);
  });

  it('runs a 3 second Get ready, then the hold, then cues at zero without logging', () => {
    const { result, onFinish } = setup(10);
    act(() => result.current.start());
    expect(result.current.phase).toBe('getReady');
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(result.current.phase).toBe('running');
    expect(playIntervalCue).toHaveBeenCalledWith('work');
    act(() => {
      jest.advanceTimersByTime(10_000);
    });
    expect(playIntervalCue).toHaveBeenCalledWith('finish');
    // Past zero the hold keeps running until a tap, so it can go longer.
    expect(onFinish).not.toHaveBeenCalled();
    expect(result.current.phase).toBe('running');
    act(() => {
      jest.advanceTimersByTime(7000);
    });
    expect(onFinish).not.toHaveBeenCalled();
    act(() => result.current.tap());
    expect(onFinish).toHaveBeenCalledWith('11');
    expect(result.current.phase).toBe('idle');
  });

  it('cancels Get ready without starting the hold', () => {
    const { result, onFinish } = setup(10);
    act(() => result.current.start());
    expect(result.current.phase).toBe('getReady');
    act(() => result.current.cancel());
    expect(result.current.phase).toBe('idle');
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(result.current.phase).toBe('idle');
    expect(playIntervalCue).not.toHaveBeenCalledWith('work');
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('holds another timed set than the cursor on request, without moving it', () => {
    const session = {
      id: 's',
      exercises: [
        {
          id: 'e0',
          exercise_id: 'x0',
          exercise_snapshot: { name: 'Bench', modality: 'reps_weight' },
          sets: [{ id: 1, set_number: 1 }],
        },
        {
          id: 'e1',
          exercise_id: 'x1',
          exercise_snapshot: { name: 'Plank', modality: 'duration' },
          sets: [{ id: 11, set_number: 1, duration: 30 }],
        },
      ],
    } as unknown as PresetSessionResponse;
    const onFinish = jest.fn();
    const { result } = renderHook(() =>
      useFocusHold({ session, activeSetId: '1', enabled: true, onFinish })
    );
    expect(result.current.setId).toBeNull();
    act(() => result.current.start('11'));
    expect(result.current.phase).toBe('getReady');
    expect(result.current.setId).toBe('11');
    expect(result.current.entryId).toBe('e1');
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(result.current.phase).toBe('running');
    act(() => result.current.tap());
    expect(onFinish).toHaveBeenCalledWith('11');
    expect(result.current.phase).toBe('idle');
    expect(result.current.setId).toBeNull();
  });

  it('keeps Get ready when autosave swaps the set id under it', () => {
    // Temporary id -1 is replaced by 11; the store keeps -1 as the render key.
    useActiveWorkoutStore.setState({ setRenderKeys: { '11': '-1' } });
    const session = makeSession(10);
    let activeSetId = '-1';
    const { result, rerender } = renderHook(() =>
      useFocusHold({
        session,
        activeSetId,
        enabled: true,
        onFinish: jest.fn(),
      })
    );
    // The cursor is on the same set under its old id until the swap lands.
    session.exercises[0].sets[0].id = -1;
    rerender({});
    act(() => result.current.start());
    expect(result.current.phase).toBe('getReady');
    session.exercises[0].sets[0].id = 11;
    activeSetId = '11';
    rerender({});
    expect(result.current.phase).toBe('getReady');
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(result.current.phase).toBe('running');
  });

  it('starts at once when the watch Get ready setting is off', () => {
    useAppPreferencesStore.setState({ watchHoldCountdown: false });
    const { result } = setup(10);
    act(() => result.current.start());
    expect(result.current.phase).toBe('running');
  });

  it('a tap skips Get ready, and a tap on a running hold ends it early and logs', () => {
    const { result, onFinish } = setup(30);
    act(() => result.current.start());
    act(() => result.current.tap());
    expect(result.current.phase).toBe('running');
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    act(() => result.current.tap());
    expect(onFinish).toHaveBeenCalledWith('11');
    expect(result.current.phase).toBe('idle');
  });

  it('runs a stopwatch with no planned length and never logs on its own', () => {
    const { result, onFinish } = setup(null);
    expect(result.current.targetSec).toBeNull();
    useAppPreferencesStore.setState({ watchHoldCountdown: false });
    act(() => result.current.start());
    act(() => {
      jest.advanceTimersByTime(120_000);
    });
    expect(onFinish).not.toHaveBeenCalled();
    expect(result.current.phase).toBe('running');
  });

  it('counts down the planned length when the set has none of its own', () => {
    useAppPreferencesStore.setState({ watchHoldCountdown: false });
    useActiveWorkoutStore.setState({
      plannedSetValues: { '11': { weight: null, reps: null, duration: 30 } },
    });
    const { result, onFinish } = setup(null);
    expect(result.current.targetSec).toBe(30);
    act(() => result.current.start());
    act(() => {
      jest.advanceTimersByTime(30_000);
    });
    expect(playIntervalCue).toHaveBeenCalledWith('finish');
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('does not log a hold the watch started', () => {
    const { result, onFinish } = setup(10);
    act(() => useActiveWorkoutStore.getState().startSetTimer('11'));
    expect(result.current.phase).toBe('running');
    act(() => {
      jest.advanceTimersByTime(20_000);
    });
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('does not log a timer restarted elsewhere on a set it had started', () => {
    useAppPreferencesStore.setState({ watchHoldCountdown: false });
    const onFinish = jest.fn();
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useFocusHold({
          session: makeSession(10),
          activeSetId: '11',
          enabled,
          onFinish,
        }),
      { initialProps: { enabled: true } }
    );
    act(() => result.current.start());
    expect(result.current.phase).toBe('running');

    // The list view takes over, and its stopwatch is stopped and restarted.
    rerender({ enabled: false });
    act(() => {
      useActiveWorkoutStore.getState().clearSetTimer('11');
      jest.advanceTimersByTime(1_000);
      useActiveWorkoutStore.getState().startSetTimer('11');
    });
    rerender({ enabled: true });
    expect(result.current.phase).toBe('running');
    act(() => {
      jest.advanceTimersByTime(20_000);
    });
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('preserves countdown cues and auto-log when recovery remaps an active hold set ID', () => {
    useAppPreferencesStore.setState({
      watchHoldCountdown: false,
      focusHoldAtZero: 'log',
    });
    const session = makeSession(10);
    session.exercises[0]!.sets[0]!.id = -1;
    const onFinish = jest.fn();
    let activeSetId = '-1';
    const { result, rerender } = renderHook(() =>
      useFocusHold({
        session,
        activeSetId,
        enabled: true,
        onFinish,
      })
    );

    act(() => result.current.start());
    expect(result.current.phase).toBe('running');
    const startedAt = useActiveWorkoutStore.getState().setTimerStartedAt['-1'];
    expect(startedAt).toBeDefined();

    // Advance halfway through the hold, then remap temporary set -1 -> server ID 301.
    act(() => {
      jest.advanceTimersByTime(5_000);
    });
    const remappedSession = makeSession(10);
    remappedSession.exercises[0]!.sets[0]!.id = 301;
    session.exercises = remappedSession.exercises;
    activeSetId = '301';
    act(() => {
      useActiveWorkoutStore.setState({
        setRenderKeys: { '301': '-1' },
        setTimerStartedAt: { '301': startedAt! },
      });
    });
    rerender({});
    expect(result.current.phase).toBe('running');
    expect(result.current.setId).toBe('301');

    // Remaining 5 seconds elapse -> cues and auto-logs under server ID 301.
    act(() => {
      jest.advanceTimersByTime(5_000);
    });
    expect(playIntervalCue).toHaveBeenCalledWith('finish');
    expect(onFinish).toHaveBeenCalledWith('301');
  });

  it('plays the finish cue strictly once in keep-counting mode across unrelated session edits and post-zero ID adoption', () => {
    useAppPreferencesStore.setState({
      watchHoldCountdown: false,
      focusHoldAtZero: 'keep',
    });
    let session = makeSession(10);
    session.exercises[0]!.sets[0]!.id = -1;
    const onFinish = jest.fn();
    let activeSetId = '-1';
    const { result, rerender } = renderHook(() =>
      useFocusHold({
        session,
        activeSetId,
        enabled: true,
        onFinish,
      })
    );

    act(() => result.current.start());
    const startedAt = useActiveWorkoutStore.getState().setTimerStartedAt['-1']!;

    // Reach zero -> finish cue plays once, hold keeps counting up.
    act(() => {
      jest.advanceTimersByTime(10_000);
    });
    const finishCallsAtZero = (playIntervalCue as jest.Mock).mock.calls.filter(
      ([cue]) => cue === 'finish'
    ).length;
    expect(finishCallsAtZero).toBe(1);
    expect(onFinish).not.toHaveBeenCalled();

    // Unrelated session mutation at 12s must NOT re-play the finish cue.
    act(() => {
      jest.advanceTimersByTime(2_000);
    });
    session = { ...session, name: 'Updated Session Name' };
    rerender({});
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(
      (playIntervalCue as jest.Mock).mock.calls.filter(
        ([cue]) => cue === 'finish'
      ).length
    ).toBe(1);

    // Post-zero recovery remapping -1 -> 301 at 13s must NOT re-play finish cue,
    // and must still auto-cap at 2 * targetSec (20s) under ID 301.
    const remapped = makeSession(10);
    remapped.exercises[0]!.sets[0]!.id = 301;
    session = remapped;
    activeSetId = '301';
    act(() => {
      useActiveWorkoutStore.setState({
        setRenderKeys: { '301': '-1' },
        setTimerStartedAt: { '301': startedAt },
      });
    });
    rerender({});
    act(() => {
      jest.advanceTimersByTime(7_000);
    });
    expect(
      (playIntervalCue as jest.Mock).mock.calls.filter(
        ([cue]) => cue === 'finish'
      ).length
    ).toBe(1);
    expect(onFinish).toHaveBeenCalledWith('301');
  });

  it('preserves a hold started on a replacement timed exercise after same-modality swap when an earlier PUT rekeys -1 to 301 while keeping old watch alias invalid', () => {
    act(() => {
      useAppPreferencesStore.setState({
        watchHoldCountdown: false,
        focusHoldAtZero: 'log',
      });
    });

    const initialSession: PresetSessionResponse = {
      id: 'swap-hold-session',
      name: 'Core',
      entry_date: '2026-12-09',
      revision: 8,
      exercises: [
        {
          id: 'e1',
          exercise_id: 'x-plank',
          exercise_snapshot: {
            id: 'x-plank',
            name: 'Plank',
            modality: 'duration',
            category: 'strength',
          },
          sets: [
            {
              id: 11,
              set_number: 1,
              set_type: 'working',
              duration: 10,
              weight: null,
              reps: null,
              distance: null,
              rest_time: 60,
              completed_at: null,
              is_pr: false,
            },
          ],
        },
      ],
    } as unknown as PresetSessionResponse;

    act(() => {
      useActiveWorkoutStore.getState().startWorkout(initialSession);
      useActiveWorkoutStore.getState().addSetToExercise('e1');
      useActiveWorkoutStore.getState().updateSetField('-1', { duration: 10 });
    });

    const preSwap = useActiveWorkoutStore.getState();
    const sentRevision = preSwap.sessionRevision;
    const sentEntryIds = preSwap.session!.exercises.map((e) => e.id);
    const sentSetIds = preSwap.session!.exercises.map((e) =>
      e.sets.map((s) => String(s.id))
    );
    const preSwapServerReply: PresetSessionResponse = {
      ...preSwap.session!,
      revision: 9,
      exercises: preSwap.session!.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (s.id === -1 ? { ...s, id: 301 } : s)),
      })),
    };

    // Same-modality swap replaces Plank with Side Plank, keeping temp set -1.
    act(() => {
      useActiveWorkoutStore.getState().replaceExercise('e1', {
        id: 'x-side-plank',
        name: 'Side Plank',
        modality: 'duration',
        category: 'strength',
      } as Exercise);
    });

    const onFinish = jest.fn();
    const { result, rerender } = renderHook(() => {
      const session = useActiveWorkoutStore((s) => s.session);
      const activeSetId = useActiveWorkoutStore((s) => s.activeSetId);
      return useFocusHold({
        session,
        activeSetId,
        enabled: true,
        onFinish,
      });
    });

    // Cursor sits on set 11; start an off-cursor hold on the replacement exercise's temp set -1.
    expect(useActiveWorkoutStore.getState().activeSetId).toBe('11');
    act(() => {
      result.current.start('-1');
    });
    expect(result.current.phase).toBe('running');
    expect(result.current.setId).toBe('-1');

    // Halfway through, the earlier pre-swap PUT returns and grafts -1 -> 301.
    act(() => {
      jest.advanceTimersByTime(5_000);
      useActiveWorkoutStore
        .getState()
        .applyServerSession(
          preSwapServerReply,
          sentRevision,
          sentEntryIds,
          sentSetIds
        );
    });
    rerender({});

    // Old exercise's watch alias stays invalid, yet off-cursor hold resolves -1 -> 301 and keeps its original deadline.
    const stateAfterRemap = useActiveWorkoutStore.getState();
    expect(stateAfterRemap.adoptedTempSetIds['-1']).toBeUndefined();
    expect(resolveLiveSetId(stateAfterRemap, '-1')).toBeNull();
    expect(stateAfterRemap.setRenderKeys['301']).toBe('-1');
    expect(result.current.setId).toBe('301');

    act(() => {
      jest.advanceTimersByTime(4_999);
    });
    expect(playIntervalCue).not.toHaveBeenCalledWith('finish');
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(
      (playIntervalCue as jest.Mock).mock.calls.filter(
        ([cue]) => cue === 'finish'
      )
    ).toHaveLength(1);
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith('301');

    // Also verify the verified-recovery path (`adoptVerifiedServerSetIds` with `swappedEntryIds`) on the real store cursor.
    act(() => {
      useActiveWorkoutStore.getState().addSetToExercise('e1');
      useActiveWorkoutStore.getState().updateSetField('-2', { duration: 10 });
      useActiveWorkoutStore.getState().completeSet('11');
      useActiveWorkoutStore.getState().completeSet('301');
      useActiveWorkoutStore.getState().dismissRest();
    });
    const runKey = useActiveWorkoutStore.getState().runId!;
    expect(useActiveWorkoutStore.getState().activeSetId).toBe('-2');
    onFinish.mockClear();
    (playIntervalCue as jest.Mock).mockClear();

    const { result: recoveryResult, rerender: rerenderRecovery } = renderHook(
      () => {
        const session = useActiveWorkoutStore((s) => s.session);
        const activeSetId = useActiveWorkoutStore((s) => s.activeSetId);
        return useFocusHold({
          session,
          activeSetId,
          enabled: true,
          onFinish,
        });
      }
    );
    act(() => {
      recoveryResult.current.start();
    });
    expect(recoveryResult.current.setId).toBe('-2');

    act(() => {
      jest.advanceTimersByTime(5_000);
      useActiveWorkoutStore
        .getState()
        .adoptVerifiedServerSetIds(
          initialSession.id,
          runKey,
          new Map([['e1:-2', 302]]),
          { swappedEntryIds: new Set(['e1']) }
        );
    });
    rerenderRecovery({});

    const stateAfterRecovery = useActiveWorkoutStore.getState();
    expect(stateAfterRecovery.adoptedTempSetIds['-2']).toBeUndefined();
    expect(resolveLiveSetId(stateAfterRecovery, '-2')).toBeNull();
    expect(stateAfterRecovery.setRenderKeys['302']).toBe('-2');
    expect(recoveryResult.current.setId).toBe('302');

    act(() => {
      jest.advanceTimersByTime(4_999);
    });
    expect(playIntervalCue).not.toHaveBeenCalledWith('finish');
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(
      (playIntervalCue as jest.Mock).mock.calls.filter(
        ([cue]) => cue === 'finish'
      )
    ).toHaveLength(1);
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith('302');
  });
});
