import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import WorkoutPlaybackPage from '@/pages/Diary/WorkoutPlaybackPage';
import type { WorkoutPreset } from '@/types/workout';
import { createWorkoutPlaybackDraftFromPreset } from '@/utils/workoutPlayback';

let mockLocationState: {
  returnTo?: string;
  draft?: unknown;
  ownerId?: string;
} | null = null;

jest.mock('@/hooks/Gyms/useGyms', () => ({
  useGyms: () => ({ data: undefined }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
  useLocation: () => ({
    state: mockLocationState && { ownerId: 'user-1', ...mockLocationState },
  }),
  useSearchParams: () => [new URLSearchParams('date=2026-11-29')],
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

type MockSet = {
  setNumber: number;
  setType: string;
  reps: number;
  weight: number;
};

// GreySkull-style sessions: a warm-up, then 3 x 5 with the last set AMRAP.
const greyskullSession = (
  entryDate: string,
  weight: number,
  reps: [number, number, number]
): { entryDate: string; sets: MockSet[] } => ({
  entryDate,
  sets: [
    { setNumber: 1, setType: 'warmup', reps: 5, weight: 40 },
    { setNumber: 2, setType: 'Working Set', reps: reps[0], weight },
    { setNumber: 3, setType: 'Working Set', reps: reps[1], weight },
    { setNumber: 4, setType: 'AMRAP', reps: reps[2], weight },
  ],
});

let mockRecentSessions: { entryDate: string; sets: MockSet[] }[] = [];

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
  fetchExerciseProgressionStats: jest.fn(async () => ({
    bestSet: null,
    lastSet: null,
    recentSessions: mockRecentSessions,
  })),
}));

jest.mock('@/utils/workoutSounds', () => ({
  playIntervalCue: jest.fn(),
}));

let mockSignals: unknown[] = [];
jest.mock('@/hooks/Exercises/useWorkoutCoaching', () => ({
  useWorkoutCoachingSettings: () => ({ data: undefined }),
  fetchWorkoutCoachingSettings: async () => ({
    adaptive_suggestions: true,
    variation_suggestions: true,
  }),
  fetchWorkoutCoachingSignals: jest.fn(async () => ({
    signals: mockSignals,
  })),
}));

// "Too easy" twice in a row: adaptive coaching would add one increment.
const tooEasySignal = {
  exercise_id: 'bench',
  last_performed_date: '2026-11-27',
  days_since_last_performed: 2,
  last_difficulty: 'too_easy',
  last_pain: null,
  too_easy_streak: 2,
  too_hard_streak: 0,
  pain_streak: 0,
  avg_rpe: null,
  avg_rir: null,
  sessions_in_variation_window: 1,
};

const presetWith = (settings: Record<string, number | null>) =>
  ({
    id: 'preset-gslp',
    user_id: 'user-1',
    name: 'GreySkull A',
    exercises: [
      {
        exercise_id: 'bench',
        exercise_name: 'Bench Press',
        modality: 'weight_reps',
        progression_mode: 'fixed',
        rep_goal: 5,
        increment_type: 'weight',
        increment_value: 2.5,
        ...settings,
        sets: [
          { set_number: 1, set_type: 'Warm-up', reps: 5, weight: 40 },
          { set_number: 2, set_type: 'Working Set', reps: 5, weight: 60 },
          { set_number: 3, set_type: 'Working Set', reps: 5, weight: 60 },
          { set_number: 4, set_type: 'AMRAP', reps: 5, weight: 60 },
        ],
      },
    ],
  }) as unknown as WorkoutPreset;

const weightsOf = (count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      (screen.getByLabelText(`Weight set ${i + 1}`) as HTMLInputElement).value
  );

const repsOf = (count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      (screen.getByLabelText(`Reps set ${i + 1}`) as HTMLInputElement).value
  );

// A one-exercise preset with its own settings and sets.
const presetSets = (
  settings: Record<string, number | string | null>,
  sets: Record<string, number | string>[]
) =>
  ({
    id: 'preset-sets',
    user_id: 'user-1',
    name: 'Drop set check',
    exercises: [
      {
        exercise_id: 'press',
        exercise_name: 'Press',
        modality: 'weight_reps',
        progression_mode: 'fixed',
        rep_goal: 5,
        increment_type: 'weight',
        increment_value: 2.5,
        ...settings,
        sets,
      },
    ],
  }) as unknown as WorkoutPreset;

const weights = () =>
  [1, 2, 3, 4].map(
    (n) => (screen.getByLabelText(`Weight set ${n}`) as HTMLInputElement).value
  );

const start = (preset: WorkoutPreset) => {
  mockLocationState = {
    draft: createWorkoutPlaybackDraftFromPreset(preset, '2026-11-29'),
  };
  render(<WorkoutPlaybackPage />);
};

describe('WorkoutPlaybackPage failure deloads and AMRAP bonus (#3834)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockSignals = [];
  });

  it('deloads the working sets once the misses exceed the failures allowed', async () => {
    mockRecentSessions = [
      greyskullSession('2026-11-27', 62.5, [5, 5, 3]),
      greyskullSession('2026-11-25', 62.5, [5, 5, 4]),
    ];
    start(presetWith({ failures_allowed: 1, deload_percent: 10 }));
    // 62.5 x 0.9 = 56.25, rounded down to 55. The saved warm-up (40 before
    // 60, so 2/3) follows it (#3835): 36.7, rounded to 37.5.
    await waitFor(() => expect(weights()).toEqual(['37.5', '55', '55', '55']));
  });

  it('holds the weight while the misses are within the failures allowed', async () => {
    mockRecentSessions = [
      greyskullSession('2026-11-27', 62.5, [5, 5, 3]),
      greyskullSession('2026-11-25', 60, [5, 5, 8]),
    ];
    start(presetWith({ failures_allowed: 1 }));
    // Held at last time's 62.5 (#4172: as on mobile, not the preset's 60);
    // the saved warm-up keeps its 2/3 share (41.7, rounded to 42.5).
    await waitFor(() =>
      expect(weights()).toEqual(['42.5', '62.5', '62.5', '62.5'])
    );
  });

  it('does not let a "too easy" signal raise the weight during a hold', async () => {
    mockRecentSessions = [greyskullSession('2026-11-27', 60, [5, 5, 3])];
    mockSignals = [tooEasySignal];
    start(presetWith({ failures_allowed: 1 }));
    // Without the hold, coaching would add 2.5 kg to last time's 60.
    await waitFor(() => expect(weights()).toEqual(['40', '60', '60', '60']));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(weights()).toEqual(['40', '60', '60', '60']);
  });

  it('adds the bonus increment after a big AMRAP set', async () => {
    mockRecentSessions = [greyskullSession('2026-11-27', 62.5, [5, 5, 11])];
    start(presetWith({ amrap_bonus_reps: 10 }));
    // The warm-up keeps its 2/3 share of the working weight (#3835).
    await waitFor(() =>
      expect(weights()).toEqual(['45', '67.5', '67.5', '67.5'])
    );
  });

  it('deloads each working set from a working set, never a drop set', async () => {
    // Last time: one working set at 100 kg, then a 60 kg drop set; today
    // has two working sets.
    mockRecentSessions = [
      {
        entryDate: '2026-11-27',
        sets: [
          { setNumber: 1, setType: 'Working Set', reps: 4, weight: 100 },
          { setNumber: 2, setType: 'Drop Set', reps: 8, weight: 60 },
        ],
      },
    ];
    start(
      presetSets({ failures_allowed: 0 }, [
        { set_number: 1, set_type: 'Working Set', reps: 5, weight: 100 },
        { set_number: 2, set_type: 'Working Set', reps: 5, weight: 100 },
      ])
    );
    // Both from 100 kg (90), not the second from the 60 kg drop set (52.5).
    await waitFor(() => expect(weightsOf(2)).toEqual(['90', '90']));
  });

  it('spreads a rep progression over working sets, not a drop set', async () => {
    mockRecentSessions = [
      {
        entryDate: '2026-11-27',
        sets: [
          { setNumber: 1, setType: 'Working Set', reps: 5, weight: 60 },
          { setNumber: 2, setType: 'Working Set', reps: 5, weight: 60 },
          { setNumber: 3, setType: 'Working Set', reps: 5, weight: 60 },
          { setNumber: 4, setType: 'Drop Set', reps: 8, weight: 40 },
        ],
      },
    ];
    start(
      presetSets(
        {
          progression_mode: 'step_load',
          rep_goal: 15,
          increment_type: 'reps',
          increment_value: 2,
        },
        [
          { set_number: 1, set_type: 'Working Set', reps: 5, weight: 60 },
          { set_number: 2, set_type: 'Working Set', reps: 5, weight: 60 },
          { set_number: 3, set_type: 'Working Set', reps: 5, weight: 60 },
          { set_number: 4, set_type: 'Drop Set', reps: 8, weight: 40 },
        ]
      )
    );
    // 15 met, new total 17 over the three working sets; the drop set keeps 8.
    await waitFor(() => expect(repsOf(4)).toEqual(['6', '6', '5', '8']));
  });

  it('keeps the usual increase with the options left empty', async () => {
    mockRecentSessions = [greyskullSession('2026-11-27', 62.5, [5, 5, 11])];
    start(presetWith({}));
    // The warm-up keeps its 2/3 share of the working weight (#3835).
    await waitFor(() => expect(weights()).toEqual(['42.5', '65', '65', '65']));
  });
});
