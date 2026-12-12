import { applyWatchWorkoutEdit } from '../../src/hooks/useWatchWorkoutEdit';
import { fetchExerciseById } from '../../src/services/api/exerciseApi';
import { useActiveWorkoutStore } from '../../src/stores/activeWorkoutStore';

jest.mock('../../modules/watch-connectivity', () => ({
  __esModule: true,
  default: { isSupported: jest.fn(() => true), addListener: jest.fn() },
}));
jest.mock('../../src/services/api/exerciseApi', () => ({
  fetchExerciseById: jest.fn(),
}));

const actions = {
  addSetToExercise: jest.fn(),
  deleteSet: jest.fn(),
  updateSetField: jest.fn(),
  addOtherSideSet: jest.fn(),
  removeExercise: jest.fn(),
  doExerciseNow: jest.fn(),
  addExercise: jest.fn(),
};

let nextId = 0;
const edit = (
  fields: Partial<Parameters<typeof applyWatchWorkoutEdit>[0]> & {
    action: Parameters<typeof applyWatchWorkoutEdit>[0]['action'];
  }
) =>
  applyWatchWorkoutEdit({
    sessionId: 'sess-1',
    clientId: `c${nextId++}`,
    ...fields,
  });

describe('applyWatchWorkoutEdit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useActiveWorkoutStore.setState({
      sessionId: 'sess-1',
      completedSetIds: {},
      watchArmedAt: null,
      ...actions,
    });
  });

  it('adds a set to the named exercise', async () => {
    await edit({ action: 'addSet', exerciseEntryId: 'entry-1' });
    expect(actions.addSetToExercise).toHaveBeenCalledWith('entry-1');
  });

  it('deletes a set and an exercise', async () => {
    await edit({ action: 'deleteSet', setId: '12' });
    await edit({ action: 'deleteExercise', exerciseEntryId: 'entry-2' });
    expect(actions.deleteSet).toHaveBeenCalledWith('12');
    expect(actions.removeExercise).toHaveBeenCalledWith('entry-2');
  });

  it('does an upcoming exercise now', async () => {
    await edit({
      action: 'doExerciseNow',
      exerciseEntryId: 'entry-3',
      anchorEntryId: 'entry-1',
    });
    expect(actions.doExerciseNow).toHaveBeenCalledWith('entry-3', 'entry-1');
  });

  it('changes a set type', async () => {
    await edit({ action: 'setSetType', setId: '12', setType: 'warmup' });
    expect(actions.updateSetField).toHaveBeenCalledWith('12', {
      set_type: 'warmup',
    });
  });

  it('puts a weight and reps typed on the watch on the phone before the set is logged', async () => {
    await edit({ action: 'setValues', setId: '12', weightKg: 50, reps: 8 });
    expect(actions.updateSetField).toHaveBeenCalledWith('12', {
      weight: 50,
      reps: 8,
    });
  });

  it('carries only the fields the wearer edited', async () => {
    await edit({ action: 'setValues', setId: '13', reps: 10 });
    expect(actions.updateSetField).toHaveBeenCalledWith('13', { reps: 10 });
  });

  it('ignores a value edit queued from an earlier arm of the same workout', async () => {
    useActiveWorkoutStore.setState({ watchArmedAt: 100_000 });
    await edit({
      action: 'setValues',
      setId: '17',
      weightKg: 60,
      armedAt: 50_000,
    });
    expect(actions.updateSetField).not.toHaveBeenCalled();
    // A workout re-armed a moment later is still another arm.
    await edit({
      action: 'setValues',
      setId: '17',
      weightKg: 60,
      armedAt: 99_000,
    });
    expect(actions.updateSetField).not.toHaveBeenCalled();
    // The same arm, off only by rounding.
    await edit({
      action: 'setValues',
      setId: '17',
      weightKg: 60,
      armedAt: 100_001,
    });
    expect(actions.updateSetField).toHaveBeenCalledWith('17', { weight: 60 });
  });

  it('keeps what a set was logged with', async () => {
    useActiveWorkoutStore.setState({ completedSetIds: { '14': 1 } });
    await edit({ action: 'setValues', setId: '14', weightKg: 60 });
    expect(actions.updateSetField).not.toHaveBeenCalled();
  });

  it('drops a late copy of an older edit but keeps a newer one', async () => {
    await edit({ action: 'setValues', setId: '15', weightKg: 60, at: 2000 });
    await edit({ action: 'setValues', setId: '15', weightKg: 55, at: 1000 });
    await edit({ action: 'setValues', setId: '15', weightKg: 65, at: 3000 });
    expect(actions.updateSetField).toHaveBeenCalledTimes(2);
    expect(actions.updateSetField).toHaveBeenLastCalledWith('15', {
      weight: 65,
    });
  });

  it('judges each field on its own time, so an older reps edit still lands', async () => {
    await edit({ action: 'setValues', setId: '16', weightKg: 60, at: 2000 });
    await edit({ action: 'setValues', setId: '16', reps: 5, at: 1000 });
    expect(actions.updateSetField).toHaveBeenLastCalledWith('16', { reps: 5 });
  });

  it('sets a set to the left, right or both sides', async () => {
    await edit({ action: 'setSetSide', setId: '12', side: 'left' });
    await edit({ action: 'setSetSide', setId: '12', side: 'right' });
    await edit({ action: 'setSetSide', setId: '12', side: 'both' });
    expect(actions.updateSetField).toHaveBeenNthCalledWith(1, '12', {
      side: 'left',
    });
    expect(actions.updateSetField).toHaveBeenNthCalledWith(2, '12', {
      side: 'right',
    });
    expect(actions.updateSetField).toHaveBeenNthCalledWith(3, '12', {
      side: null,
    });
  });

  it('adds the other side of a set', async () => {
    await edit({ action: 'addOtherSide', setId: '12' });
    expect(actions.addOtherSideSet).toHaveBeenCalledWith('12');
  });

  it('applies a repeated side edit once', async () => {
    const payload = {
      sessionId: 'sess-1',
      clientId: 'dup-side',
      action: 'addOtherSide' as const,
      setId: '12',
    };
    await applyWatchWorkoutEdit(payload);
    await applyWatchWorkoutEdit(payload);
    expect(actions.addOtherSideSet).toHaveBeenCalledTimes(1);
  });

  it('loads and adds an exercise', async () => {
    const exercise = { id: 'ex-1', name: 'Bench Press' };
    (fetchExerciseById as jest.Mock).mockResolvedValue(exercise);
    await edit({ action: 'addExercise', exerciseId: 'ex-1' });
    expect(fetchExerciseById).toHaveBeenCalledWith('ex-1');
    expect(actions.addExercise).toHaveBeenCalledWith(exercise);
  });

  it('forwards watch-minted exerciseEntryId when adding an exercise', async () => {
    const exercise = { id: 'ex-row', name: 'Barbell Row' };
    const watchEntryId = '55555555-5555-4555-8555-555555555555';
    (fetchExerciseById as jest.Mock).mockResolvedValue(exercise);
    await edit({
      action: 'addExercise',
      exerciseId: 'ex-row',
      exerciseEntryId: watchEntryId,
    });
    expect(fetchExerciseById).toHaveBeenCalledWith('ex-row');
    expect(actions.addExercise).toHaveBeenCalledWith(exercise, watchEntryId);
  });

  it('ignores an edit for a workout that is not live', async () => {
    await applyWatchWorkoutEdit({
      sessionId: 'other',
      clientId: 'x1',
      action: 'addSet',
      exerciseEntryId: 'entry-1',
    });
    expect(actions.addSetToExercise).not.toHaveBeenCalled();
  });

  it('applies a copy delivered twice only once', async () => {
    const payload = {
      sessionId: 'sess-1',
      clientId: 'dup-1',
      action: 'addSet' as const,
      exerciseEntryId: 'entry-1',
    };
    await applyWatchWorkoutEdit(payload);
    await applyWatchWorkoutEdit(payload);
    expect(actions.addSetToExercise).toHaveBeenCalledTimes(1);
  });

  it('does not add an exercise if the workout ended while it loaded', async () => {
    (fetchExerciseById as jest.Mock).mockImplementation(async () => {
      useActiveWorkoutStore.setState({ sessionId: null });
      return { id: 'ex-1', name: 'Bench Press' };
    });
    await edit({ action: 'addExercise', exerciseId: 'ex-1' });
    expect(actions.addExercise).not.toHaveBeenCalled();
  });

  it('lets a later delivery add the exercise after a failed lookup', async () => {
    (fetchExerciseById as jest.Mock)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ id: 'ex-1', name: 'Bench Press' });
    const payload = {
      sessionId: 'sess-1',
      clientId: 'retry-1',
      action: 'addExercise' as const,
      exerciseId: 'ex-1',
    };
    await applyWatchWorkoutEdit(payload);
    expect(actions.addExercise).not.toHaveBeenCalled();
    await applyWatchWorkoutEdit(payload);
    expect(actions.addExercise).toHaveBeenCalledTimes(1);
  });

  it('ignores a second delivery while the exercise is still loading', async () => {
    let resolve: (value: unknown) => void = () => {};
    (fetchExerciseById as jest.Mock).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const payload = {
      sessionId: 'sess-1',
      clientId: 'slow-1',
      action: 'addExercise' as const,
      exerciseId: 'ex-1',
    };
    const first = applyWatchWorkoutEdit(payload);
    await applyWatchWorkoutEdit(payload);
    resolve({ id: 'ex-1', name: 'Bench Press' });
    await first;
    expect(fetchExerciseById).toHaveBeenCalledTimes(1);
    expect(actions.addExercise).toHaveBeenCalledTimes(1);
  });
});
