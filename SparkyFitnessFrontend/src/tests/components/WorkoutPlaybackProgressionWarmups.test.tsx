import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import WorkoutPlaybackPage from '@/pages/Diary/WorkoutPlaybackPage';
import type { WorkoutPreset } from '@/types/workout';
import { createWorkoutPlaybackDraftFromPreset } from '@/utils/workoutPlayback';
import { fetchExerciseProgressionStats } from '@/hooks/Exercises/useExerciseEntries';

let mockLocationState: {
  returnTo?: string;
  draft?: unknown;
  ownerId?: string;
} | null = null;

jest.mock('@/hooks/Gyms/useGyms', () => ({
  useGyms: () => ({ data: undefined }),
}));

jest.mock('@/hooks/Exercises/useWorkoutCoaching', () => ({
  useWorkoutCoachingSettings: () => ({ data: undefined }),
  fetchWorkoutCoachingSettings: () =>
    Promise.resolve({ adaptive_suggestions: true }),
  fetchWorkoutCoachingSignals: () =>
    Promise.resolve({ adaptive_suggestions: true, signals: [] }),
}));
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
  useLocation: () => ({
    state: mockLocationState && { ownerId: 'user-1', ...mockLocationState },
  }),
  useSearchParams: () => [new URLSearchParams('date=2026-09-25')],
}));

// The load pass reads the plate inventory for a barbell's empty bar; the
// standard set stands in for it here.
jest.mock('@/hooks/PlateInventory/usePlateInventory', () => ({
  useLoadPlateInventory: () => async () => null,
  usePlateInventory: () => ({ data: null }),
  usePlateMachines: () => undefined,
}));
jest.mock('@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks', () => ({
  useLoadExerciseEquipmentLinks: () => async () => [],
  useExerciseEquipmentLinks: () => ({ data: undefined }),
}));

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'user-1' }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    timezone: 'UTC',
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    getEnergyUnitString: () => 'kcal',
  }),
}));

// GET /api/v2/exercises/:id/stats as the server sends it: camelCase set
// fields, with warm-ups normalized to `warmup`.
const mockStats = {
  bestSet: null,
  lastSet: null,
  recentSessions: [
    {
      entryDate: '2026-09-23',
      sets: [
        { setNumber: 1, setType: 'warmup', reps: 5, weight: 20 },
        { setNumber: 2, setType: 'warmup', reps: 5, weight: 40 },
        { setNumber: 3, setType: 'Working Set', reps: 5, weight: 100 },
        { setNumber: 4, setType: 'Working Set', reps: 5, weight: 100 },
        { setNumber: 5, setType: 'Working Set', reps: 5, weight: 100 },
      ],
    },
  ],
};

jest.mock('@/hooks/Exercises/useExerciseEntries', () => ({
  useCreatePresetSessionMutation: () => ({
    mutateAsync: jest.fn(),
    isPending: false,
  }),
  useUpdatePresetSessionMutation: () => ({
    mutateAsync: jest.fn(),
    isPending: false,
  }),
  useWorkoutLocations: () => ({ data: [] }),
  fetchExerciseProgressionStats: jest.fn(async () => mockStats),
}));

jest.mock('@/utils/workoutSounds', () => ({
  playIntervalCue: jest.fn(),
}));

const squatPreset = {
  id: 'preset-5x5',
  user_id: 'user-1',
  name: 'Day A',
  exercises: [
    {
      exercise_id: 'squat',
      exercise_name: 'Squat',
      modality: 'weight_reps',
      progression_mode: 'fixed',
      rep_goal: 5,
      increment_type: 'weight',
      increment_value: 2.5,
      sets: [
        { set_number: 1, set_type: 'Warm-up', reps: 5, weight: 20 },
        { set_number: 2, set_type: 'Warm-up', reps: 5, weight: 40 },
        { set_number: 3, set_type: 'Working Set', reps: 5, weight: 100 },
        { set_number: 4, set_type: 'Working Set', reps: 5, weight: 100 },
        { set_number: 5, set_type: 'Working Set', reps: 5, weight: 100 },
      ],
    },
  ],
} as unknown as WorkoutPreset;

const weights = () =>
  [1, 2, 3, 4, 5].map(
    (n) => (screen.getByLabelText(`Weight set ${n}`) as HTMLInputElement).value
  );

describe('WorkoutPlaybackPage progression with warm-ups', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('progresses working sets from last time; a small step leaves the warm-ups where they round', async () => {
    mockLocationState = {
      draft: createWorkoutPlaybackDraftFromPreset(squatPreset, '2026-09-25'),
    };
    render(<WorkoutPlaybackPage />);
    await waitFor(() =>
      expect(weights()).toEqual(['20', '40', '102.5', '102.5', '102.5'])
    );
  });

  it('reads the history of this preset only, as mobile does (#4172)', async () => {
    mockLocationState = {
      draft: createWorkoutPlaybackDraftFromPreset(
        { ...squatPreset, id: 12 } as unknown as WorkoutPreset,
        '2026-09-25'
      ),
    };
    render(<WorkoutPlaybackPage />);
    await waitFor(() =>
      expect(weights()).toEqual(['20', '40', '102.5', '102.5', '102.5'])
    );
    expect(fetchExerciseProgressionStats).toHaveBeenCalledWith('squat', 12);
  });

  it('leaves a resumed session as it was saved', async () => {
    const draft = createWorkoutPlaybackDraftFromPreset(
      squatPreset,
      '2026-09-25'
    );
    jest.mocked(fetchExerciseProgressionStats).mockClear();
    mockLocationState = { draft: { ...draft, session_id: 'session-1' } };
    render(<WorkoutPlaybackPage />);
    // Give the async load pass time to commit.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(weights()).toEqual(['20', '40', '100', '100', '100']);
    expect(fetchExerciseProgressionStats).not.toHaveBeenCalled();
  });

  it('still progresses an exercise whose set was tapped while the stats loaded', async () => {
    let resolveStats: (stats: typeof mockStats) => void = () => undefined;
    jest.mocked(fetchExerciseProgressionStats).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStats = resolve;
        })
    );
    mockLocationState = {
      draft: createWorkoutPlaybackDraftFromPreset(squatPreset, '2026-09-25'),
    };
    render(<WorkoutPlaybackPage />);
    // Moving the pointer within the exercise while the load pass waits.
    fireEvent.click(await screen.findByLabelText('Select set 3 for Squat'));
    await act(async () => {
      resolveStats(mockStats);
    });
    await waitFor(() =>
      expect(weights()).toEqual(['20', '40', '102.5', '102.5', '102.5'])
    );
  });

  it('moves saved warm-ups with the working weight, keeping the empty bar (#3835)', async () => {
    // Saved at a 60 kg squat: the bar, then 40 kg (2/3 of 60). Last time was
    // 100 kg, so progression asks for 102.5: the bar stays the bar and the
    // 40 kg warm-up becomes 2/3 of 102.5, rounded to 67.5.
    const savedAtSixty = {
      ...squatPreset,
      exercises: [
        {
          ...squatPreset.exercises[0],
          equipment: ['Barbell'],
          sets: squatPreset.exercises[0]!.sets.map((set) =>
            set.set_type === 'Working Set' ? { ...set, weight: 60 } : set
          ),
        },
      ],
    } as unknown as WorkoutPreset;
    mockLocationState = {
      draft: createWorkoutPlaybackDraftFromPreset(savedAtSixty, '2026-09-25'),
    };
    render(<WorkoutPlaybackPage />);
    await waitFor(() =>
      expect(weights()).toEqual(['20', '67.5', '102.5', '102.5', '102.5'])
    );
  });
});
