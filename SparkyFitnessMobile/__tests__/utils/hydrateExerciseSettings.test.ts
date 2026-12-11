import { hydrateExerciseSettings } from '../../src/utils/hydrateExerciseSettings';
import { fetchExerciseById } from '../../src/services/api/exerciseApi';
import { useActiveWorkoutStore } from '../../src/stores/activeWorkoutStore';

jest.mock('../../src/services/api/exerciseApi', () => ({
  fetchExerciseById: jest.fn(),
}));

describe('hydrateExerciseSettings', () => {
  const refresh = jest.fn();
  let original: ReturnType<
    typeof useActiveWorkoutStore.getState
  >['refreshExerciseSettings'];

  beforeEach(() => {
    jest.clearAllMocks();
    original = useActiveWorkoutStore.getState().refreshExerciseSettings;
    useActiveWorkoutStore.setState({ refreshExerciseSettings: refresh });
  });

  afterEach(() => {
    useActiveWorkoutStore.setState({ refreshExerciseSettings: original });
  });

  it('asks the server for an exercise that arrived without its setting', async () => {
    const full = { id: 'ex-1', load_convention: 'per_side' };
    jest.mocked(fetchExerciseById).mockResolvedValue(full as never);

    await hydrateExerciseSettings({ id: 'ex-1' });

    expect(fetchExerciseById).toHaveBeenCalledWith('ex-1');
    expect(refresh).toHaveBeenCalledWith(full, { onlyIfMissing: true });
  });

  it('does not ask when the exercise already carries the setting', async () => {
    await hydrateExerciseSettings({ id: 'ex-1', load_convention: 'total' });

    expect(fetchExerciseById).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('keeps the workout as it is when the server cannot be reached', async () => {
    jest.mocked(fetchExerciseById).mockRejectedValue(new Error('offline'));

    await expect(hydrateExerciseSettings({ id: 'ex-1' })).resolves.toBe(
      undefined
    );
    expect(refresh).not.toHaveBeenCalled();
  });
});
