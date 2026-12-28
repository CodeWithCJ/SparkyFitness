import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import EditExerciseEntryDialog from '@/pages/Diary/EditExerciseEntryDialog';
import type { ExerciseEntry } from '@/types/exercises';

const mockUpdateExerciseEntry = jest.fn();
const mockAssignBike = jest.fn();
const mockSetVo2Estimate = jest.fn();

// The published uuid build is ESM-only and ts-jest doesn't transform
// node_modules; the dialogs only need unique dnd keys.
let uuidSeq = 0;
jest.mock('uuid', () => ({ v4: () => `uuid-${++uuidSeq}` }));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: string) => defaultValue ?? _key,
  }),
  initReactI18next: {
    type: '3rdParty',
    init: () => {},
  },
}));

const KM_PER_MILE = 1.609344;
let mockDistanceUnit: 'km' | 'miles' = 'km';

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    loggingLevel: 'SILENT',
    weightUnit: 'kg',
    distanceUnit: mockDistanceUnit,
    convertDistance: (value: number, from: string, to: string) =>
      from === to
        ? value
        : from === 'km'
          ? value / KM_PER_MILE
          : value * KM_PER_MILE,
    timezone: 'UTC',
    energyUnit: 'kcal',
    getEnergyUnitString: (unit: string) => unit,
  }),
}));

jest.mock('@/utils/logging', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

jest.mock('@/hooks/Exercises/useExerciseEntries', () => ({
  useUpdateExerciseEntryMutation: () => ({
    mutateAsync: mockUpdateExerciseEntry,
    isPending: false,
  }),
  useSetVo2EstimateMutation: () => ({
    mutate: mockSetVo2Estimate,
    isPending: false,
  }),
  exerciseDetailsOptions: (exerciseId: string) => ({
    queryKey: ['exercise', exerciseId],
    queryFn: () => ({ calories_per_hour: 600 }),
  }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    fetchQuery: async () => ({ calories_per_hour: 600 }),
  }),
  useQuery: () => ({ data: undefined, isLoading: false }),
}));

jest.mock('@/components/ExerciseHistoryDisplay', () => ({
  __esModule: true,
  default: () => <div data-testid="history" />,
}));

jest.mock('@/components/ExerciseActivityDetailsEditor', () => ({
  __esModule: true,
  default: () => <div data-testid="activity-details" />,
}));

jest.mock('@/hooks/Shoes/useShoes', () => ({
  useAssignShoeMutation: () => ({ mutateAsync: jest.fn() }),
}));

jest.mock('@/hooks/Bikes/useBikes', () => ({
  useAssignBikeMutation: () => ({ mutateAsync: mockAssignBike }),
}));

jest.mock('@/components/Bikes/BikeSelect', () => ({
  BikeSelect: ({ onChange }: { onChange: (id: string | null) => void }) => (
    <button data-testid="bike-select" onClick={() => onChange('bike-9')} />
  ),
}));

jest.mock('@/components/Shoes/ShoeSelect', () => ({
  ShoeSelect: () => <div data-testid="shoe-select" />,
}));

const cardioSet = {
  id: 7,
  set_number: 1,
  set_type: 'Working Set',
  reps: null,
  weight: null,
  duration: 1800,
  distance: 5.2,
  rest_time: 0,
  notes: null,
  rpe: null,
  completed_at: null,
  is_pr: false,
};

const makeEntry = (overrides?: Partial<ExerciseEntry>): ExerciseEntry =>
  ({
    id: 'entry-1',
    exercise_id: 'ex-1',
    entry_date: '2026-07-26',
    entry_time: null,
    duration_minutes: 30,
    calories_burned: 300,
    distance: 5.2,
    avg_heart_rate: null,
    notes: '',
    image_url: null,
    sets: [cardioSet],
    activity_details: [],
    exercise_snapshot: {
      id: 'ex-1',
      name: 'Running',
      category: 'Cardio',
      modality: 'duration_distance',
    },
    ...overrides,
  }) as unknown as ExerciseEntry;

const saveEntry = async () => {
  fireEvent.click(screen.getByText('Save Changes'));
  await waitFor(() => expect(mockUpdateExerciseEntry).toHaveBeenCalledTimes(1));
  return mockUpdateExerciseEntry.mock.calls[0][0] as {
    id: string;
    data: {
      distance: number | null;
      duration_minutes: number;
      calories_burned?: number;
      avg_heart_rate: number | null;
      calories_applied: number | null;
      steps: number | null;
      sets: Array<{
        weight?: number | null;
        duration?: number | null;
        distance?: number | null;
        rest_time?: number | null;
      }>;
    };
  };
};

const renderDialog = (entry: ExerciseEntry) =>
  render(
    <EditExerciseEntryDialog
      entry={entry}
      open
      onOpenChange={jest.fn()}
      onSave={jest.fn()}
    />
  );

describe('EditExerciseEntryDialog cardio set write', () => {
  beforeEach(() => {
    mockUpdateExerciseEntry.mockClear();
    mockUpdateExerciseEntry.mockResolvedValue(undefined);
  });

  it('writes the entry-level duration/distance into the single cardio set', async () => {
    renderDialog(makeEntry());

    const { data } = await saveEntry();
    expect(data.sets).toHaveLength(1);
    expect(data.sets[0]).toMatchObject({
      duration: 1800, // 30 min form value
      distance: 5.2,
      rest_time: 0,
    });
    expect(data.distance).toBe(5.2);
    expect(data.duration_minutes).toBe(30);
  });

  it('fabricates one set for a legacy set-less cardio entry', async () => {
    renderDialog(makeEntry({ sets: [] }));

    const { data } = await saveEntry();
    expect(data.sets).toHaveLength(1);
    expect(data.sets[0]).toMatchObject({
      set_type: 'Working Set',
      duration: 1800,
      distance: 5.2,
      rest_time: 0,
    });
  });

  it('leaves multi-set cardio rows untouched (no truncation, no overwrite)', async () => {
    renderDialog(
      makeEntry({
        sets: [
          cardioSet,
          { ...cardioSet, id: 8, set_number: 2, duration: 600, distance: 1.5 },
        ],
      })
    );

    const { data } = await saveEntry();
    expect(data.sets).toHaveLength(2);
    expect(data.sets[0]).toMatchObject({ duration: 1800, distance: 5.2 });
    expect(data.sets[1]).toMatchObject({ duration: 600, distance: 1.5 });
  });

  it('round-trips a strength entry distance instead of wiping it', async () => {
    renderDialog(
      makeEntry({
        distance: 3,
        sets: [
          {
            ...cardioSet,
            duration: null,
            distance: null,
            weight: 100,
            reps: 5,
            rest_time: 90,
          },
        ],
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          modality: 'weight_reps',
        },
      } as unknown as Partial<ExerciseEntry>)
    );

    const { data } = await saveEntry();
    expect(data.distance).toBe(3);
    // No cardio override lands on a strength set: rest survives, distance
    // stays absent on the set.
    expect(data.sets[0]).toMatchObject({ rest_time: 90, distance: null });
  });
  describe('bike or shoe on cardio entries', () => {
    it('offers a bike, not a shoe, on a ride and links the chosen bike on save', async () => {
      renderDialog(
        makeEntry({
          exercise_snapshot: {
            id: 'ex-2',
            name: 'Cycling',
            category: 'Cardio',
            modality: 'duration_distance',
          },
        } as unknown as Partial<ExerciseEntry>)
      );
      expect(screen.queryByTestId('shoe-select')).toBeNull();
      fireEvent.click(screen.getByTestId('bike-select'));
      await saveEntry();
      await waitFor(() =>
        expect(mockAssignBike).toHaveBeenCalledWith({
          exerciseEntryId: 'entry-1',
          bikeId: 'bike-9',
        })
      );
    });

    it('offers a shoe, not a bike, on a run', () => {
      renderDialog(makeEntry());
      expect(screen.getByTestId('shoe-select')).toBeTruthy();
      expect(screen.queryByTestId('bike-select')).toBeNull();
    });
  });
});

describe('EditExerciseEntryDialog untouched fields', () => {
  beforeEach(() => {
    mockUpdateExerciseEntry.mockClear();
    mockUpdateExerciseEntry.mockResolvedValue(undefined);
    mockDistanceUnit = 'km';
  });

  // A synced workout stores values with more precision than the form shows.
  // Saving without touching them must send the stored values, or the server
  // records the rounding as the user's edit.
  const syncedEntry = () =>
    makeEntry({
      distance: 5.234,
      duration_minutes: 30.4567,
      avg_heart_rate: null,
      steps: null,
    } as unknown as Partial<ExerciseEntry>);

  it('sends the stored values for fields the user left alone', async () => {
    renderDialog(syncedEntry());

    const { data } = await saveEntry();
    expect(data.distance).toBe(5.234);
    expect(data.duration_minutes).toBe(30.4567);
    expect(data.avg_heart_rate).toBeNull();
    expect(data.steps).toBeNull();
  });

  it('sends the input for a field the user changed', async () => {
    renderDialog(syncedEntry());

    fireEvent.change(screen.getByDisplayValue('5.23'), {
      target: { value: '6' },
    });
    const { data } = await saveEntry();
    expect(data.distance).toBe(6);
    expect(data.duration_minutes).toBe(30.4567);
  });

  it('sends the counted calories typed in the advanced section', async () => {
    renderDialog(makeEntry());

    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText(/Calories counted in daily total/), {
      target: { value: '0' },
    });
    const { data } = await saveEntry();
    expect(data.calories_applied).toBe(0);
    expect(data.calories_burned).toBe(300);
  });

  it('clears the override with null when the field is blank', async () => {
    renderDialog(makeEntry({ calories_applied: 120 }));

    const { data } = await saveEntry();
    expect(data.calories_applied).toBe(120);

    mockUpdateExerciseEntry.mockClear();
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText(/Calories counted in daily total/), {
      target: { value: '' },
    });
    const cleared = await saveEntry();
    expect(cleared.data.calories_applied).toBeNull();
  });

  it('writes the stored values into the single cardio set too', async () => {
    renderDialog(syncedEntry());

    const { data } = await saveEntry();
    expect(data.sets[0]).toMatchObject({
      duration: Math.round(30.4567 * 60),
      distance: 5.234,
    });
  });

  it('keeps the stored distance when the form shows it in miles', async () => {
    mockDistanceUnit = 'miles';
    renderDialog(syncedEntry());

    const { data } = await saveEntry();
    expect(data.distance).toBe(5.234);
  });

  it('converts a distance the user changed in miles', async () => {
    mockDistanceUnit = 'miles';
    renderDialog(syncedEntry());

    fireEvent.change(screen.getByDisplayValue('3.25'), {
      target: { value: '4' },
    });
    const { data } = await saveEntry();
    expect(data.distance).toBeCloseTo(4 * KM_PER_MILE, 6);
  });

  it('still derives an empty duration from the sets', async () => {
    renderDialog(
      makeEntry({
        duration_minutes: null,
        distance: null,
        sets: [
          { ...cardioSet, duration: null, distance: null, rest_time: 90 },
          {
            ...cardioSet,
            id: 8,
            set_number: 2,
            duration: null,
            distance: null,
            rest_time: 90,
          },
        ],
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          modality: 'weight_reps',
        },
      } as unknown as Partial<ExerciseEntry>)
    );

    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(3);
  });
});

describe('EditExerciseEntryDialog calories after changing sets', () => {
  beforeEach(() => {
    mockUpdateExerciseEntry.mockClear();
    mockUpdateExerciseEntry.mockResolvedValue(undefined);
    mockDistanceUnit = 'km';
  });

  const strengthEntry = () =>
    makeEntry({
      duration_minutes: 2,
      calories_burned: 20,
      distance: null,
      sets: [{ ...cardioSet, duration: null, distance: null, rest_time: 120 }],
      exercise_snapshot: {
        id: 'ex-1',
        name: 'Bench Press',
        category: 'Strength',
        modality: 'weight_reps',
      },
    } as unknown as Partial<ExerciseEntry>);

  it('lets the server re-estimate when a set is added', async () => {
    renderDialog(strengthEntry());

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.calories_burned).toBeUndefined();
    expect(data.duration_minutes).toBeGreaterThan(2);
  });

  it('sends the stored calories when the sets are untouched', async () => {
    renderDialog(strengthEntry());

    const { data } = await saveEntry();
    expect(data.calories_burned).toBe(20);
    expect(data.duration_minutes).toBe(2);
  });

  it('derives zero duration when every set is removed', async () => {
    const { container } = renderDialog(strengthEntry());

    fireEvent.click(
      container.ownerDocument
        .querySelector('svg.lucide-trash-2')!
        .closest('button')!
    );
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(0);
    expect(data.calories_burned).toBeUndefined();
  });

  it('clears deleted-set metadata when a new set is added after removing every set', async () => {
    const entry = strengthEntry();
    const { container } = renderDialog({
      ...entry,
      sets: entry.sets!.map((set) => ({
        ...set,
        notes: 'Deleted personal record',
        is_pr: true,
        completed_at: '2026-11-01T17:00:00Z',
      })),
    });
    fireEvent.click(
      container.ownerDocument
        .querySelector('svg.lucide-trash-2')!
        .closest('button')!
    );
    fireEvent.click(screen.getByText('Add Set'));

    const { data } = await saveEntry();
    expect(data.sets).toHaveLength(1);
    expect(data.sets[0]).toMatchObject({
      notes: null,
      is_pr: false,
      completed_at: null,
    });
  });

  it('recalculates the total when a two-set cardio entry drops to one set', async () => {
    const { container } = renderDialog(
      makeEntry({
        sets: [
          cardioSet,
          { ...cardioSet, id: 8, set_number: 2, duration: 600, distance: 1.5 },
        ],
      })
    );

    fireEvent.click(
      container.ownerDocument
        .querySelectorAll('svg.lucide-trash-2')[1]!
        .closest('button')!
    );
    const { data } = await saveEntry();
    expect(data.calories_burned).toBeUndefined();
    expect(data.duration_minutes).toBe(30);
    expect(data.sets).toHaveLength(1);
    expect(data.sets[0]).toMatchObject({ duration: 1800 });
  });

  it('keeps an explicitly entered zero-calorie override', async () => {
    renderDialog(strengthEntry());

    fireEvent.click(screen.getByText('Add Set'));
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByDisplayValue('20'), {
      target: { value: '0' },
    });
    const { data } = await saveEntry();
    expect(data.calories_burned).toBe(0);
  });

  it('sends a stored zero back when the sets are untouched', async () => {
    renderDialog(
      makeEntry({
        calories_burned: 0,
        sets: [
          { ...cardioSet, duration: null, distance: null, rest_time: 120 },
        ],
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          modality: 'weight_reps',
        },
      } as unknown as Partial<ExerciseEntry>)
    );

    const { data } = await saveEntry();
    expect(data.calories_burned).toBe(0);
  });

  it('sends an explicitly cleared rep field as null over JSON', async () => {
    renderDialog(
      makeEntry({
        sets: [
          {
            ...cardioSet,
            weight: 40,
            reps: 8,
            duration: null,
            distance: null,
            rest_time: 120,
          },
        ],
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          modality: 'weight_reps',
        },
      } as unknown as Partial<ExerciseEntry>)
    );
    fireEvent.change(screen.getByDisplayValue('8'), { target: { value: '' } });
    const { data } = await saveEntry();
    expect(JSON.parse(JSON.stringify(data)).sets[0]).toHaveProperty(
      'reps',
      null
    );
  });

  it('keeps the stored duration when added strength sets carry no timing', async () => {
    renderDialog(
      makeEntry({
        duration_minutes: 45,
        calories_burned: 200,
        sets: [{ ...cardioSet, duration: null, distance: null, rest_time: 0 }],
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'Strength',
          modality: 'weight_reps',
        },
      } as unknown as Partial<ExerciseEntry>)
    );

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(45);
    expect(data.calories_burned).toBeUndefined();
  });

  const strengthRestEntry = (overrides?: Partial<ExerciseEntry>) =>
    makeEntry({
      duration_minutes: 5.4,
      calories_burned: 29,
      distance: null,
      sets: [
        {
          ...cardioSet,
          id: 7,
          set_number: 1,
          reps: 12,
          weight: 40,
          duration: null,
          distance: null,
          rest_time: 75,
        },
        {
          ...cardioSet,
          id: 8,
          set_number: 2,
          reps: 12,
          weight: 45,
          duration: null,
          distance: null,
          rest_time: 75,
        },
        {
          ...cardioSet,
          id: 9,
          set_number: 3,
          reps: 12,
          weight: 45,
          duration: null,
          distance: null,
          rest_time: 75,
        },
      ],
      exercise_snapshot: {
        id: 'ex-1',
        name: 'Leg Extension',
        category: 'Strength',
        modality: 'weight_reps',
      },
      ...overrides,
    } as unknown as Partial<ExerciseEntry>);

  it('keeps an independently recorded strength duration when editing a set weight with rest timers', async () => {
    renderDialog(strengthRestEntry());

    const weightInput = screen.getByDisplayValue('40');
    fireEvent.change(weightInput, { target: { value: '50' } });
    fireEvent.blur(weightInput);
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(5.4);
    expect(data.sets[0]).toMatchObject({ weight: 50 });
    expect(data.calories_burned).toBeUndefined();
  });

  it('keeps an independently recorded strength duration when adding a rep-based set with rest timers', async () => {
    renderDialog(strengthRestEntry());

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(5.4);
    expect(data.sets).toHaveLength(4);
    expect(data.calories_burned).toBeUndefined();
  });

  it('keeps a diverged live-session preset duration when adding a set', async () => {
    const liveSets = strengthRestEntry().sets!.map((set, index) => ({
      ...set,
      completed_at: `2026-12-10T14:0${index}:00Z`,
    }));
    renderDialog(
      strengthRestEntry({
        exercise_preset_entry_id: 'preset-session-1',
        source: 'Sparky',
        avg_heart_rate: 138,
        sets: liveSets, // 3 * 75s = 3.75 min vs 5.4 min recorded
      } as unknown as Partial<ExerciseEntry>)
    );

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(5.4);
    expect(data.sets).toHaveLength(4);
    expect(data.calories_burned).toBeUndefined();
  });

  it('re-derives duration when adding a set on a web-logged preset entry whose rest timers equal recorded duration', async () => {
    const matchingRestSets = strengthRestEntry().sets!.map((set) => ({
      ...set,
      rest_time: 108, // 3 * 108s = 5.4 min, equal to initial duration_minutes
    }));
    renderDialog(
      strengthRestEntry({
        exercise_preset_entry_id: 'preset-session-1',
        source: 'Workout Preset',
        sets: matchingRestSets,
      } as unknown as Partial<ExerciseEntry>)
    );

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(7.2);
    expect(data.sets).toHaveLength(4);
    expect(data.calories_burned).toBeUndefined();
  });

  it('re-derives duration when adding a set on a manual entry with typed avg heart rate whose rest timers equal recorded duration', async () => {
    const matchingRestSets = strengthRestEntry().sets!.map((set) => ({
      ...set,
      rest_time: 108, // 3 * 108s = 5.4 min, equal to initial duration_minutes
    }));
    renderDialog(
      strengthRestEntry({
        source: 'Manual',
        avg_heart_rate: 138,
        sets: matchingRestSets,
      } as unknown as Partial<ExerciseEntry>)
    );

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(7.2);
    expect(data.sets).toHaveLength(4);
    expect(data.calories_burned).toBeUndefined();
  });

  it('re-derives set-derived duration when adding a set on a Workout Plan entry', async () => {
    const matchingRestSets = strengthRestEntry().sets!.map((set) => ({
      ...set,
      rest_time: 108, // 3 * 108s = 5.4 min, equal to initial duration_minutes
    }));
    renderDialog(
      strengthRestEntry({
        source: 'Workout Plan',
        sets: matchingRestSets,
      } as unknown as Partial<ExerciseEntry>)
    );

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(7.2);
    expect(data.sets).toHaveLength(4);
    expect(data.calories_burned).toBeUndefined();
  });

  it('preserves recorded duration when adding a set on an external synced entry even when rest timers equal duration', async () => {
    const matchingRestSets = strengthRestEntry().sets!.map((set) => ({
      ...set,
      rest_time: 108, // 3 * 108s = 5.4 min, equal to initial duration_minutes
    }));
    renderDialog(
      strengthRestEntry({
        source: 'Health Connect',
        sets: matchingRestSets,
      } as unknown as Partial<ExerciseEntry>)
    );

    fireEvent.click(screen.getByText('Add Set'));
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(5.4);
    expect(data.sets).toHaveLength(4);
    expect(data.calories_burned).toBeUndefined();
  });

  it('keeps an independently recorded manual duration when only rest_time changes on a timed set', async () => {
    renderDialog(
      makeEntry({
        duration_minutes: 10,
        calories_burned: 45,
        distance: null,
        sets: [
          {
            ...cardioSet,
            id: 7,
            set_number: 1,
            reps: null,
            weight: null,
            duration: 60,
            distance: null,
            rest_time: 90,
          },
        ],
        exercise_snapshot: {
          id: 'ex-1',
          name: 'Plank',
          category: 'Strength',
          modality: 'duration',
        },
      } as unknown as Partial<ExerciseEntry>)
    );

    fireEvent.change(screen.getByDisplayValue('90'), {
      target: { value: '120' },
    });
    const { data } = await saveEntry();
    expect(data.duration_minutes).toBe(10);
    expect(data.sets[0]).toMatchObject({ rest_time: 120 });
    expect(data.calories_burned).toBeUndefined();
  });
});

describe('EditExerciseEntryDialog VO2 max estimate switch', () => {
  const renderEntry = (overrides?: Partial<ExerciseEntry>) =>
    render(
      <EditExerciseEntryDialog
        entry={makeEntry(overrides)}
        open
        onOpenChange={() => {}}
        onSave={() => {}}
      />
    );

  beforeEach(() => {
    mockSetVo2Estimate.mockClear();
  });

  it('is on for a run and leaves it out when switched off', () => {
    renderEntry();
    const toggle = screen.getByRole('switch', {
      name: 'Use in VO₂ max estimate',
    });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(mockSetVo2Estimate).toHaveBeenCalledWith(
      { entryId: 'entry-1', excluded: true },
      expect.any(Object)
    );
    expect(toggle).not.toBeChecked();
  });

  it('shows a run that was left out as off', () => {
    renderEntry({ exclude_from_vo2_estimate: true });
    expect(
      screen.getByRole('switch', { name: 'Use in VO₂ max estimate' })
    ).not.toBeChecked();
  });

  it('is not shown for a ride', () => {
    renderEntry({
      exercise_snapshot: {
        id: 'ex-2',
        name: 'Road Cycling',
        category: 'Cardio',
        modality: 'duration_distance',
      },
    } as Partial<ExerciseEntry>);
    expect(
      screen.queryByRole('switch', { name: 'Use in VO₂ max estimate' })
    ).not.toBeInTheDocument();
  });

  it("follows the server's sport when the name does not say run", () => {
    renderEntry({
      exercise_snapshot: {
        id: 'ex-3',
        name: 'Morning activity',
        category: 'Cardio',
        modality: 'duration_distance',
      },
      activity_sport: 'running',
    } as Partial<ExerciseEntry>);
    expect(
      screen.getByRole('switch', { name: 'Use in VO₂ max estimate' })
    ).toBeInTheDocument();
  });
});
