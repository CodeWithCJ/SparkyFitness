import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import WorkoutPlaybackPage from '@/pages/Diary/WorkoutPlaybackPage';
import type { WorkoutPreset } from '@/types/workout';
import { createWorkoutPlaybackDraftFromPreset } from '@/utils/workoutPlayback';

let mockLocationState: {
  returnTo?: string;
  draft?: unknown;
  ownerId?: string;
} | null = null;

const mockGyms = [
  {
    id: 'home',
    name: 'Home',
    equipment: ['dumbbell'],
    features: [],
    is_default: true,
  },
];
jest.mock('@/hooks/Gyms/useGyms', () => ({
  useGyms: () => ({ data: mockGyms }),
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
  // Route state as the Diary builds it: a draft for the person on screen.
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
  fetchExerciseProgressionStats: jest.fn(async () => null),
}));

jest.mock('@/utils/workoutSounds', () => ({
  playIntervalCue: jest.fn(),
}));

const preset = {
  id: 'preset-gym',
  user_id: 'user-1',
  name: 'Push',
  exercises: [
    {
      exercise_id: 'bench',
      exercise_name: 'Barbell Bench Press',
      modality: 'weight_reps',
      equipment: ['barbell'],
      sets: [{ set_number: 1, reps: 5, weight: 100, rest_time: 90 }],
    },
    {
      exercise_id: 'floor',
      exercise_name: 'Dumbbell Floor Press',
      modality: 'weight_reps',
      equipment: ['dumbbell'],
      sets: [{ set_number: 1, reps: 5, weight: 30, rest_time: 90 }],
    },
  ],
} as unknown as WorkoutPreset;

const open = () => {
  mockLocationState = {
    draft: createWorkoutPlaybackDraftFromPreset(preset, '2026-09-25'),
  };
  render(<WorkoutPlaybackPage />);
};

describe('WorkoutPlaybackPage at a saved gym', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('marks only what the gym cannot do, and "Keep it" clears the mark', async () => {
    open();
    const notice = await screen.findByText('Not at Home: needs Barbell, Bench');
    expect(screen.getAllByRole('status')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(notice).not.toBeInTheDocument();
    // The exercise stays in the workout.
    expect(screen.getByText('Barbell Bench Press')).toBeInTheDocument();
  });

  it('marks nothing when "No gym" was the last choice', () => {
    window.localStorage.setItem('sparky:workout-gym:user-1', 'none');
    open();
    expect(screen.queryByText(/^Not at/)).not.toBeInTheDocument();
  });
});
