import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ExerciseEntryDisplay from '@/pages/Diary/ExerciseEntryDisplay';
import type { ExerciseEntry } from '@/types/exercises';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    distanceUnit: 'km',
    convertDistance: (value: number) => value,
    timeFormat: '24h',
  }),
}));

const makeEntry = (overrides?: Partial<ExerciseEntry>): ExerciseEntry =>
  ({
    id: 'entry-1',
    exercise_id: 'ex-1',
    entry_date: '2026-07-26',
    entry_time: null,
    duration_minutes: 30,
    calories_burned: 300,
    distance: null,
    avg_heart_rate: null,
    notes: '',
    image_url: null,
    sets: [],
    activity_details: [],
    exercise_snapshot: {
      id: 'ex-1',
      name: 'Running',
      category: 'Cardio',
      modality: 'duration_distance',
    },
    ...overrides,
  }) as unknown as ExerciseEntry;

const renderCard = (entry: ExerciseEntry) =>
  render(
    <ExerciseEntryDisplay
      exerciseEntry={entry}
      currentUserId="user-1"
      handleEdit={jest.fn()}
      handleDelete={jest.fn()}
      handleEditExerciseDatabase={jest.fn()}
      setExerciseToPlay={jest.fn()}
      setIsPlaybackModalOpen={jest.fn()}
      energyUnit="kcal"
      convertEnergy={(value) => value}
      getEnergyUnitString={() => 'kcal'}
    />
  );

describe('ExerciseEntryDisplay cardio distance', () => {
  it('shows the entry distance in the stats row and the set distance in the chip', () => {
    renderCard(
      makeEntry({
        distance: 4.988966,
        sets: [
          {
            id: 7,
            set_number: 1,
            set_type: 'Working Set',
            reps: null,
            weight: null,
            duration: 1800,
            distance: 4.988966,
            rest_time: 0,
            notes: null,
            rpe: null,
            completed_at: null,
            is_pr: false,
          },
        ],
      } as unknown as Partial<ExerciseEntry>)
    );

    // Stats row (entry-level) and set chip both surface the logged distance.
    expect(screen.getByText('4.99 km')).toBeInTheDocument();
    expect(screen.getByText('1: 1800s · 4.99 km')).toBeInTheDocument();
  });

  it('compares a set with what its template planned (#4344)', () => {
    renderCard(
      makeEntry({
        sets: [
          {
            id: 7,
            set_number: 1,
            duration: 1500,
            distance: 5,
            rpe: null,
            planned: { duration: 1530, distance: 5, pace: 306, rpe: 8 },
          },
        ],
      } as unknown as Partial<ExerciseEntry>)
    );

    expect(
      screen.getByText('Pace 5:06 /km → 5:00 /km (-0:06)')
    ).toBeInTheDocument();
    expect(screen.getByText('RPE 8 → not logged')).toBeInTheDocument();
  });

  it('renders no distance segment when the entry has none', () => {
    renderCard(makeEntry());

    expect(screen.queryByText(/km/)).not.toBeInTheDocument();
  });
});

describe('ExerciseEntryDisplay workout effort', () => {
  it("shows the person's rating beside the name", () => {
    renderCard(makeEntry({ workout_effort: 7 }));

    expect(screen.getByText('Effort 7/10')).toBeInTheDocument();
  });

  it('shows nothing when the workout was not rated', () => {
    renderCard(makeEntry({ workout_effort: null }));

    expect(screen.queryByText(/Effort/)).not.toBeInTheDocument();
  });
});

describe('ExerciseEntryDisplay calorie burn deduplication', () => {
  it('shows a muted not-counted badge when the server excluded the entry', () => {
    renderCard(
      makeEntry({ calorie_counted: false, deduplicated_by: 'garmin-1' })
    );

    expect(screen.getByText('Not counted')).toBeInTheDocument();
    expect(
      screen.getByLabelText(
        'Excluded from daily burn because it overlaps with another workout.'
      )
    ).toBeInTheDocument();
  });

  it('shows no badge when the entry counts', () => {
    renderCard(makeEntry({ calorie_counted: true }));

    expect(screen.queryByText('Not counted')).not.toBeInTheDocument();
  });
});

describe('ExerciseEntryDisplay recorded strength duration', () => {
  it('shows recorded duration_minutes instead of summing preset rest timers', () => {
    renderCard(
      makeEntry({
        duration_minutes: 6,
        sets: [
          {
            id: 1,
            set_number: 1,
            set_type: 'Working Set',
            reps: 10,
            weight: 25,
            duration: null,
            distance: null,
            rest_time: 90,
            notes: null,
            rpe: null,
            completed_at: null,
            is_pr: false,
          },
          {
            id: 2,
            set_number: 2,
            set_type: 'Working Set',
            reps: 10,
            weight: 25,
            duration: null,
            distance: null,
            rest_time: 90,
            notes: null,
            rpe: null,
            completed_at: null,
            is_pr: false,
          },
        ],
        exercise_snapshot: {
          id: 'ex-2',
          name: 'Incline Chest Press Machine',
          category: 'Strength',
          modality: 'weight_reps',
        },
      } as unknown as Partial<ExerciseEntry>)
    );

    expect(screen.getByText('6m')).toBeInTheDocument();
    expect(screen.queryByText('3m')).not.toBeInTheDocument();
  });
});
