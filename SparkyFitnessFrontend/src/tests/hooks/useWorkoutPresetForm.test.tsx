import { act, renderHook } from '@testing-library/react';
import { useWorkoutPresetForm } from '@/hooks/Exercises/useWorkoutPresetForm';
import type { WorkoutPreset } from '@/types/workout';
import type { Exercise } from '@/types/exercises';

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ loggingLevel: 'ERROR' }),
}));

jest.mock('@/hooks/use-toast', () => ({
  toast: jest.fn(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: string) => defaultValue,
  }),
}));

const presetWithTimedSet = {
  id: 1,
  name: 'Core',
  description: '',
  is_public: false,
  exercises: [
    {
      id: 7,
      exercise_id: 'exercise-1',
      exercise_name: 'Plank',
      sets: [
        {
          id: 1,
          set_number: 1,
          set_type: 'Working Set',
          reps: null,
          weight: null,
          duration: 355,
          rest_time: null,
          notes: null,
        },
        {
          id: 2,
          set_number: 2,
          set_type: 'Working Set',
          reps: 5,
          weight: 0,
          duration: null,
          rest_time: null,
          notes: null,
        },
      ],
    },
  ],
} as unknown as WorkoutPreset;

describe('useWorkoutPresetForm weight handling', () => {
  it('preserves null weight on time-only sets through load and save', () => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetWithTimedSet, onSave })
    );

    act(() => {
      result.current.handleSubmit();
    });

    const savedSets = onSave.mock.calls[0][0].exercises[0].sets;
    expect(savedSets[0]).toEqual(
      expect.objectContaining({ weight: null, duration: 355 })
    );
    // An explicit 0 is a real value and must not be nulled.
    expect(savedSets[1]).toEqual(expect.objectContaining({ weight: 0 }));
  });

  it('starts a new exercise with an empty weight instead of 0', () => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetWithTimedSet, onSave })
    );

    act(() => {
      result.current.handleAddExercise({
        id: 'exercise-2',
        name: 'Squat',
        category: 'strength',
        images: [],
      } as unknown as Exercise);
    });

    expect(result.current.exercises[1]?.sets[0]?.weight).toBeNull();
  });
});

describe('useWorkoutPresetForm modality seeding', () => {
  const addExercise = (exercise: Partial<Exercise>) => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: null, onSave })
    );

    act(() => {
      result.current.handleAddExercise(exercise as Exercise);
    });

    return result.current.exercises[0];
  };

  it('seeds a blank timed set and stamps the modality for a duration exercise', () => {
    const added = addExercise({
      id: 'exercise-3',
      name: 'Plank',
      category: 'isometric',
      images: [],
    });

    expect(added?.modality).toBe('duration');
    expect(added?.sets[0]).toEqual(
      expect.objectContaining({ reps: null, weight: null, duration: null })
    );
  });

  it('honours an explicit modality over the category', () => {
    const added = addExercise({
      id: 'exercise-4',
      name: 'Pull Up',
      category: 'strength',
      modality: 'reps_only',
      images: [],
    });

    expect(added?.modality).toBe('reps_only');
    expect(added?.sets[0]).toEqual(
      expect.objectContaining({ reps: 10, weight: null })
    );
  });
});

describe('useWorkoutPresetForm replace exercise', () => {
  const presetWithWeightRepsSet = {
    id: 1,
    name: 'Push',
    description: '',
    is_public: false,
    exercises: [
      {
        id: 7,
        exercise_id: 'exercise-1',
        exercise_name: 'Bench Press',
        modality: 'weight_reps',
        sets: [
          {
            id: 1,
            set_number: 1,
            set_type: 'Working Set',
            reps: 8,
            weight: 60,
            duration: null,
            rest_time: null,
            notes: null,
          },
          {
            id: 2,
            set_number: 2,
            set_type: 'Working Set',
            reps: 6,
            weight: 70,
            duration: null,
            rest_time: null,
            notes: null,
          },
        ],
      },
    ],
  } as unknown as WorkoutPreset;

  it('preserves the existing sets when the replacement has the same modality', () => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetWithWeightRepsSet, onSave })
    );

    act(() => {
      result.current.handleOpenReplaceExercise(0);
    });
    act(() => {
      // Same 'strength' -> 'weight_reps' modality as the entry being replaced.
      result.current.handleAddExercise({
        id: 'exercise-2',
        name: 'Squat',
        category: 'strength',
        images: [],
      } as unknown as Exercise);
    });

    // Swapped in place, not appended.
    expect(result.current.exercises).toHaveLength(1);
    const replaced = result.current.exercises[0]!;
    expect(replaced.exercise_id).toBe('exercise-2');
    expect(replaced.exercise_name).toBe('Squat');
    expect(replaced.modality).toBe('weight_reps');
    // The already-entered sets must survive the swap — the whole point of
    // replace over remove-then-re-add.
    expect(replaced.sets).toHaveLength(2);
    expect(replaced.sets[0]).toEqual(
      expect.objectContaining({ reps: 8, weight: 60 })
    );
    expect(replaced.sets[1]).toEqual(
      expect.objectContaining({ reps: 6, weight: 70 })
    );
  });

  it('resets to a fresh default set when the replacement changes modality', () => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetWithWeightRepsSet, onSave })
    );

    act(() => {
      result.current.handleOpenReplaceExercise(0);
    });
    act(() => {
      // 'isometric' -> 'duration' differs from the original 'weight_reps':
      // reusing the old reps:8/weight:60 sets would show a blank reps column
      // instead of the duration default, and silently keep weight/reps
      // values the new UI hides but the server would still persist.
      result.current.handleAddExercise({
        id: 'exercise-3',
        name: 'Plank',
        category: 'isometric',
        images: [],
      } as unknown as Exercise);
    });

    expect(result.current.exercises).toHaveLength(1);
    const replaced = result.current.exercises[0]!;
    expect(replaced.exercise_id).toBe('exercise-3');
    expect(replaced.modality).toBe('duration');
    expect(replaced.sets).toHaveLength(1);
    expect(replaced.sets[0]).toEqual(
      expect.objectContaining({ reps: null, weight: null, duration: null })
    );
    // A fresh id, not one of the original two sets.
    expect(replaced.sets[0]?.id).not.toBe('1');
    expect(replaced.sets[0]?.id).not.toBe('2');
  });

  it('does not misroute a plain Add Exercise after a replace was opened then cancelled', () => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetWithTimedSet, onSave })
    );

    act(() => {
      result.current.handleOpenReplaceExercise(0);
    });
    // Cancel the replace: opening plain Add must drop the pending target.
    act(() => {
      result.current.handleOpenAddExercise();
    });
    act(() => {
      result.current.handleAddExercise({
        id: 'exercise-2',
        name: 'Squat',
        category: 'strength',
        images: [],
      } as unknown as Exercise);
    });

    expect(result.current.exercises).toHaveLength(2);
    expect(result.current.exercises[0]?.exercise_id).toBe('exercise-1');
    expect(result.current.exercises[1]?.exercise_id).toBe('exercise-2');
  });
});

describe('useWorkoutPresetForm duplicate exercise', () => {
  it('adds an independent copy of the exercise, with the same sets, right after it', () => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetWithTimedSet, onSave })
    );

    act(() => {
      result.current.handleDuplicateExercise(0);
    });

    expect(result.current.exercises).toHaveLength(2);
    const original = result.current.exercises[0]!;
    const duplicate = result.current.exercises[1]!;
    expect(duplicate.exercise_id).toBe(original.exercise_id);
    expect(duplicate.exercise_name).toBe(original.exercise_name);
    expect(duplicate.sets).toHaveLength(2);
    expect(duplicate.sets[0]).toEqual(
      expect.objectContaining({ duration: 355, weight: null })
    );
    expect(duplicate.sets[1]).toEqual(
      expect.objectContaining({ reps: 5, weight: 0 })
    );
    // Independent identity: editing one must never touch the other.
    expect(duplicate.id).not.toBe(original.id);
    expect(duplicate.sets[0]?.id).not.toBe(original.sets[0]?.id);
  });

  it("does not silently join the original exercise's superset (the web editor has no superset UI)", () => {
    const onSave = jest.fn();
    const presetInSuperset = {
      ...presetWithTimedSet,
      exercises: [{ ...presetWithTimedSet.exercises[0], superset_group: 3 }],
    } as unknown as WorkoutPreset;
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetInSuperset, onSave })
    );

    act(() => {
      result.current.handleDuplicateExercise(0);
    });

    expect(result.current.exercises[0]?.superset_group).toBe(3);
    expect(result.current.exercises[1]?.superset_group).toBeNull();
  });
});

describe('useWorkoutPresetForm workout_format and time_cap_seconds', () => {
  it('initializes and saves workout_format and time_cap_seconds from initialPreset', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const intervalPreset = {
      ...presetWithTimedSet,
      workout_format: 'amrap',
      time_cap_seconds: 1200,
    } as unknown as WorkoutPreset;

    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: intervalPreset, onSave })
    );

    expect(result.current.workoutFormat).toBe('amrap');
    expect(result.current.timeCapSeconds).toBe(1200);

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        workout_format: 'amrap',
        time_cap_seconds: 1200,
      })
    );
  });

  it('allows updating workout_format and time_cap_seconds', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: presetWithTimedSet, onSave })
    );

    expect(result.current.workoutFormat).toBe('standard');
    expect(result.current.timeCapSeconds).toBeNull();

    act(() => {
      result.current.setWorkoutFormat('for_time');
      result.current.setTimeCapSeconds(900);
    });

    expect(result.current.workoutFormat).toBe('for_time');
    expect(result.current.timeCapSeconds).toBe(900);

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        workout_format: 'for_time',
        time_cap_seconds: 900,
      })
    );
  });
});

describe('useWorkoutPresetForm exercise image', () => {
  it('saves the first image path when the exercise carries its images as stored JSON text', () => {
    const onSave = jest.fn();
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: null, onSave })
    );

    act(() => {
      result.current.handleAddExercise({
        id: 'exercise-2',
        name: 'Squat',
        category: 'strength',
        images: '["Barbell_Squat/0.jpg","Barbell_Squat/1.jpg"]',
      } as unknown as Exercise);
    });
    act(() => {
      result.current.setName('Legs');
    });
    act(() => {
      result.current.handleSubmit();
    });

    expect(onSave.mock.calls[0][0].exercises[0].image_url).toBe(
      'Barbell_Squat/0.jpg'
    );
  });

  it('drops a stray "[" stored by an earlier save when the preset is saved again', () => {
    const onSave = jest.fn();
    const preset = {
      ...presetWithTimedSet,
      exercises: presetWithTimedSet.exercises.map((exercise) => ({
        ...exercise,
        image_url: '[',
      })),
    } as WorkoutPreset;
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: preset, onSave })
    );

    act(() => {
      result.current.handleSubmit();
    });

    expect(onSave.mock.calls[0][0].exercises[0].image_url).toBe('');
  });
});

describe('useWorkoutPresetForm machine links (#3990)', () => {
  const MACHINE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  it('keeps a linked machine, lets it change and sends null for a new exercise', () => {
    const onSave = jest.fn();
    const preset = {
      ...presetWithTimedSet,
      exercises: [
        { ...presetWithTimedSet.exercises[0]!, machine_id: MACHINE_ID },
      ],
    } as WorkoutPreset;
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: preset, onSave })
    );

    act(() => {
      result.current.handleAddExercise({
        id: 'exercise-2',
        name: 'Squat',
        category: 'strength',
        images: [],
      } as unknown as Exercise);
    });
    act(() => {
      result.current.handleSubmit();
    });
    let saved = onSave.mock.calls[0][0].exercises;
    expect(saved[0].machine_id).toBe(MACHINE_ID);
    expect(saved[1].machine_id).toBeNull();

    act(() => {
      result.current.handleExerciseFieldChange(0, 'machine_id', null);
    });
    act(() => {
      result.current.handleSubmit();
    });
    saved = onSave.mock.calls[1][0].exercises;
    expect(saved[0].machine_id).toBeNull();
  });
});

describe('useWorkoutPresetForm replace clears the equipment (#3990)', () => {
  it('drops the replaced exercise machine link and own text', () => {
    const preset = {
      ...presetWithTimedSet,
      exercises: [
        {
          ...presetWithTimedSet.exercises[0]!,
          machine_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          equipment_brand: 'Red band',
        },
      ],
    } as WorkoutPreset;
    const { result } = renderHook(() =>
      useWorkoutPresetForm({ initialPreset: preset, onSave: jest.fn() })
    );

    act(() => {
      result.current.handleOpenReplaceExercise(0);
    });
    act(() => {
      result.current.handleAddExercise({
        id: 'exercise-2',
        name: 'Squat',
        category: 'strength',
        images: [],
      } as unknown as Exercise);
    });

    expect(result.current.exercises[0]?.exercise_id).toBe('exercise-2');
    expect(result.current.exercises[0]?.machine_id).toBeNull();
    expect(result.current.exercises[0]?.equipment_brand).toBeNull();
  });
});
