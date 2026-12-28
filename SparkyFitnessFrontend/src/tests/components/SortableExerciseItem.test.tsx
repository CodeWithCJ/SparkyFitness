import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SortableExerciseItem } from '@/pages/Exercises/SortableExerciseItem';
import type { SortableExerciseItemData } from '@/types/workout';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      _key: string,
      options?: string | ({ defaultValue?: string } & Record<string, unknown>),
      values?: Record<string, unknown>
    ) => {
      if (options == null) return options;
      const text =
        typeof options === 'string' ? options : (options.defaultValue ?? '');
      const params = typeof options === 'string' ? values : options;
      return text.replace(/\{\{(\w+)\}\}/g, (match, k) =>
        params && k in params ? String(params[k]) : match
      );
    },
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    distanceUnit: 'km',
    energyUnit: 'kcal',
    getEnergyUnitString: (unit: string) => unit,
  }),
}));

// Only rendered for non-cardio exercises, and its import chain initializes i18n.
jest.mock('@/components/ExerciseHistoryDisplay', () => ({
  __esModule: true,
  default: () => null,
}));

const createExercise = (
  fields: Record<string, unknown>
): SortableExerciseItemData =>
  ({
    id: 'entry-1',
    exercise_id: 'exercise-1',
    exercise_name: 'Test Exercise',
    ...fields,
  }) as unknown as SortableExerciseItemData;

// Pre-modality servers send only a category.
const createCardioExercise = (duration: number | undefined) =>
  createExercise({
    exercise_name: 'Treadmill Run',
    category: 'cardio',
    sets: [{ set_number: 1, duration }],
  });

const renderItem = (ex: SortableExerciseItemData, onSetChange = jest.fn()) => {
  const view = render(
    <SortableExerciseItem
      ex={ex}
      exerciseIndex={0}
      onRemoveExercise={() => {}}
      onSetChange={onSetChange}
      onDuplicateSet={() => {}}
      onRemoveSet={() => {}}
      weightUnit="kg"
    />
  );
  return { ...view, onSetChange };
};

const durationInput = () =>
  screen
    .getByText(/Duration \(m:ss\)/)
    .closest('div')!
    .querySelector('input') as HTMLInputElement;

describe('SortableExerciseItem cardio duration boundary', () => {
  it('displays per-set duration seconds as m:ss', () => {
    renderItem(createCardioExercise(300));

    expect(durationInput()).toHaveValue('5:00');
  });

  it('stores an entered minute value as seconds on set 0', () => {
    const { onSetChange } = renderItem(createCardioExercise(undefined));

    const input = durationInput();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '5' } });

    expect(onSetChange).toHaveBeenLastCalledWith(0, 0, 'duration', 300);
  });

  it('rounds a fractional minute entry to whole seconds', () => {
    const { onSetChange } = renderItem(createCardioExercise(undefined));

    const input = durationInput();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '1.25' } });

    expect(onSetChange).toHaveBeenLastCalledWith(0, 0, 'duration', 75);
  });

  it('uses the cardio editor when modality says so and the category does not', () => {
    renderItem(
      createExercise({
        category: 'general',
        modality: 'duration_distance',
        sets: [{ set_number: 1, duration: 600 }],
      })
    );

    expect(durationInput()).toHaveValue('10:00');
  });
});

describe('SortableExerciseItem cardio distance (#4344, #4307)', () => {
  const distanceInput = (label: RegExp) =>
    screen
      .getByText(label)
      .closest('div')!
      .querySelector('input') as HTMLInputElement;

  it('shows and stores a target distance in km', () => {
    const { onSetChange } = renderItem(
      createExercise({
        category: 'cardio',
        sets: [{ set_number: 1, duration: 600, distance: 5 }],
      })
    );

    const input = distanceInput(/Distance \(km\)/);
    expect(input).toHaveValue(5);
    fireEvent.change(input, { target: { value: '7.5' } });
    expect(onSetChange).toHaveBeenLastCalledWith(0, 0, 'distance', 7.5);
  });

  it("types in the exercise's own unit and stores km", () => {
    const { onSetChange } = renderItem(
      createExercise({
        category: 'cardio',
        distance_unit: 'm',
        sets: [{ set_number: 1, duration: 600, distance: 2 }],
      })
    );

    const input = distanceInput(/Distance \(m\)/);
    expect(input).toHaveValue(2000);
    fireEvent.change(input, { target: { value: '500' } });
    expect(onSetChange).toHaveBeenLastCalledWith(0, 0, 'distance', 0.5);
  });
});

describe('SortableExerciseItem set table columns', () => {
  it('shows reps and weight for a weight_reps exercise', () => {
    renderItem(
      createExercise({
        category: 'strength',
        modality: 'weight_reps',
        sets: [{ set_number: 1, reps: 10, weight: 60 }],
      })
    );

    expect(screen.getByText('Reps')).toBeInTheDocument();
    expect(screen.getByText('weight')).toBeInTheDocument();
    expect(screen.getByText('Duration (s)')).toBeInTheDocument();
  });

  it('hides the weight column for a reps_only exercise', () => {
    renderItem(
      createExercise({
        category: 'strength',
        modality: 'reps_only',
        sets: [{ set_number: 1, reps: 12, weight: null }],
      })
    );

    expect(screen.getByText('Reps')).toBeInTheDocument();
    expect(screen.queryByText('weight')).not.toBeInTheDocument();
  });

  it('hides the reps and weight columns for a duration exercise', () => {
    const { container } = renderItem(
      createExercise({
        category: 'isometric',
        modality: 'duration',
        sets: [{ set_number: 1, reps: null, weight: null, duration: 45 }],
      })
    );

    expect(screen.queryByText('Reps')).not.toBeInTheDocument();
    expect(screen.queryByText('weight')).not.toBeInTheDocument();
    expect(screen.getByText('Duration (s)')).toBeInTheDocument();
    // RPE, duration, rest — no reps or weight input in the row.
    expect(container.querySelectorAll('input')).toHaveLength(3);
  });

  it('shows a legacy isometric hold stored in reps as the duration', () => {
    const { container } = renderItem(
      createExercise({
        category: 'isometric',
        modality: 'duration',
        sets: [{ set_number: 1, reps: 45, weight: null, duration: null }],
      })
    );

    expect(container.querySelector('input[step="1"]')).toHaveValue(45);
  });
});

describe('SortableExerciseItem replace/duplicate exercise actions', () => {
  it('fires the replace and duplicate handlers with the entry index when clicked', () => {
    const onReplaceExercise = jest.fn();
    const onDuplicateExercise = jest.fn();
    render(
      <SortableExerciseItem
        ex={createExercise({
          category: 'strength',
          modality: 'weight_reps',
          sets: [{ set_number: 1, reps: 10, weight: 60 }],
        })}
        exerciseIndex={2}
        onRemoveExercise={() => {}}
        onSetChange={() => {}}
        onDuplicateSet={() => {}}
        onRemoveSet={() => {}}
        onReplaceExercise={onReplaceExercise}
        onDuplicateExercise={onDuplicateExercise}
        weightUnit="kg"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Replace exercise' }));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate exercise' }));

    expect(onReplaceExercise).toHaveBeenCalledWith(2);
    expect(onDuplicateExercise).toHaveBeenCalledWith(2);
  });

  it('omits the replace and duplicate buttons when their handlers are not provided', () => {
    renderItem(
      createExercise({
        category: 'strength',
        modality: 'weight_reps',
        sets: [{ set_number: 1, reps: 10, weight: 60 }],
      })
    );

    expect(
      screen.queryByRole('button', { name: 'Replace exercise' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Duplicate exercise' })
    ).not.toBeInTheDocument();
  });

  describe('per-set ramp and progression increment units', () => {
    const renderPresetItem = (
      fields: Record<string, unknown>,
      weightUnit: string
    ) => {
      const onExerciseFieldChange = jest.fn();
      render(
        <SortableExerciseItem
          ex={createExercise({
            category: 'strength',
            modality: 'weight_reps',
            sets: [{ set_number: 1, reps: 5, weight: 80 }],
            ...fields,
          })}
          exerciseIndex={0}
          onRemoveExercise={() => {}}
          onSetChange={() => {}}
          onDuplicateSet={() => {}}
          onRemoveSet={() => {}}
          onExerciseFieldChange={onExerciseFieldChange}
          weightUnit={weightUnit}
        />
      );
      return onExerciseFieldChange;
    };

    it('stores a pound ramp as kg and a negative one as a back-off', () => {
      const onExerciseFieldChange = renderPresetItem({}, 'lbs');
      const input = screen.getByLabelText('Add per set (this workout, lbs)');

      fireEvent.change(input, { target: { value: '10' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'ramp_increment',
        expect.closeTo(4.5359, 3)
      );

      fireEvent.change(input, { target: { value: '-10' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'ramp_increment',
        expect.closeTo(-4.5359, 3)
      );

      fireEvent.change(input, { target: { value: '' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'ramp_increment',
        null
      );
    });

    it('shows stored kg increments in the lifter unit', () => {
      renderPresetItem(
        {
          ramp_increment: 4.54,
          progression_mode: 'rep_goal',
          increment_type: 'weight',
          increment_value: 2.27,
        },
        'lbs'
      );
      expect(
        screen.getByLabelText('Add per set (this workout, lbs)')
      ).toHaveValue(10);
      expect(screen.getByPlaceholderText('+5')).toHaveValue(5);
    });

    it('stores a weight progression increment typed in pounds as kg', () => {
      const onExerciseFieldChange = renderPresetItem(
        { progression_mode: 'rep_goal', increment_type: 'weight' },
        'lbs'
      );
      fireEvent.change(screen.getByPlaceholderText('+5'), {
        target: { value: '5' },
      });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'increment_value',
        expect.closeTo(2.268, 3)
      );
    });

    // Presets have no exercise-level notes column; notes live on each set (#3110).
    it('has no exercise-level notes field', () => {
      renderPresetItem({}, 'kg');
      expect(
        screen.queryByText(/Exercise Notes \/ Cues/)
      ).not.toBeInTheDocument();
      expect(
        screen.queryByPlaceholderText(/Seat setting 4/)
      ).not.toBeInTheDocument();
    });

    it('stores failure handling and AMRAP bonus settings (#3834)', () => {
      const onExerciseFieldChange = renderPresetItem(
        {
          progression_mode: 'fixed',
          increment_type: 'weight',
          amrap_bonus_reps: 10,
        },
        'kg'
      );
      const failures = screen.getByLabelText('Misses before deload');
      const percent = screen.getByLabelText('Deload %');
      // The percentage only applies once failures are allowed.
      expect(percent).toBeDisabled();

      fireEvent.change(failures, { target: { value: '1' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'failures_allowed',
        1
      );
      expect(percent).toBeEnabled();
      fireEvent.change(percent, { target: { value: '15' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'deload_percent',
        15
      );
      // Held within what the server takes; empty switches it off.
      fireEvent.change(failures, { target: { value: '9' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'failures_allowed',
        5
      );
      fireEvent.change(failures, { target: { value: '' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'failures_allowed',
        null
      );

      // On leaving the field it shows the value that will be saved.
      fireEvent.change(failures, { target: { value: '9' } });
      fireEvent.blur(failures);
      expect(failures).toHaveValue(5);

      expect(screen.getByLabelText('AMRAP bonus at reps')).toHaveValue(10);
      fireEvent.change(screen.getByLabelText('Increment multiple'), {
        target: { value: '3' },
      });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'amrap_bonus_multiplier',
        3
      );
    });

    it('offers failure handling for weight progression only', () => {
      renderPresetItem(
        { progression_mode: 'step_load', increment_type: 'reps' },
        'kg'
      );
      expect(
        screen.queryByLabelText('Misses before deload')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByLabelText('AMRAP bonus at reps')
      ).not.toBeInTheDocument();
    });

    it('switches to double progression with a weight increment', () => {
      const onExerciseFieldChange = renderPresetItem(
        {
          progression_mode: 'fixed',
          increment_type: 'reps',
          increment_value: 1,
        },
        'lbs'
      );
      fireEvent.change(screen.getByDisplayValue('Fixed Target'), {
        target: { value: 'double_progression' },
      });
      expect(onExerciseFieldChange).toHaveBeenCalledWith(
        0,
        'increment_type',
        'weight'
      );
      expect(onExerciseFieldChange).toHaveBeenCalledWith(
        0,
        'progression_mode',
        'double_progression'
      );
      // The typed amount is now pounds, stored as kg.
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'increment_value',
        expect.closeTo(0.4536, 3)
      );
      expect(screen.queryByText('Increment Type')).not.toBeInTheDocument();
    });

    it('starts from the default range when switching from a total rep goal', () => {
      const onExerciseFieldChange = renderPresetItem(
        {
          progression_mode: 'rep_goal',
          increment_type: 'weight',
          rep_goal: 24,
        },
        'kg'
      );
      fireEvent.change(screen.getByDisplayValue('Total Rep Goal'), {
        target: { value: 'double_progression' },
      });
      expect(onExerciseFieldChange).toHaveBeenCalledWith(0, 'rep_goal', null);
      expect(screen.getByLabelText('Top of the range')).toHaveValue(null);
      expect(onExerciseFieldChange).toHaveBeenCalledWith(
        0,
        'rep_range_min',
        null
      );
    });

    it('holds a kept fixed target of 1 at 2 when switching to Double', () => {
      const onExerciseFieldChange = renderPresetItem(
        { progression_mode: 'fixed', increment_type: 'weight', rep_goal: 1 },
        'kg'
      );
      fireEvent.change(screen.getByDisplayValue('Fixed Target'), {
        target: { value: 'double_progression' },
      });
      expect(onExerciseFieldChange).toHaveBeenCalledWith(0, 'rep_goal', 2);
      expect(screen.getByLabelText('Top of the range')).toHaveValue(2);
    });

    it('stores a double progression increment as weight whatever type is stored', () => {
      const onExerciseFieldChange = renderPresetItem(
        {
          progression_mode: 'double_progression',
          increment_type: 'reps',
          rep_goal: 12,
        },
        'lbs'
      );
      fireEvent.change(screen.getByPlaceholderText('+5'), {
        target: { value: '10' },
      });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'increment_value',
        expect.closeTo(4.536, 3)
      );
      // The type goes with it, or the server reads 4.536 as reps and refuses.
      expect(onExerciseFieldChange).toHaveBeenCalledWith(
        0,
        'increment_type',
        'weight'
      );
    });

    it('stores the rep range and rep step of a double progression', () => {
      const onExerciseFieldChange = renderPresetItem(
        {
          progression_mode: 'double_progression',
          increment_type: 'weight',
          rep_goal: 12,
          rep_range_min: 8,
        },
        'kg'
      );
      const bottom = screen.getByLabelText('Bottom of the range');
      const top = screen.getByLabelText('Top of the range');
      expect(bottom).toHaveValue(8);
      expect(top).toHaveValue(12);
      expect(
        screen.getByText(
          'Reps go up at most to the top of the range. RPE and RIR are saved for your reports but do not change these suggestions.'
        )
      ).toBeInTheDocument();
      // Deloads use the same settings, with their own rule for a miss.
      expect(screen.getByText('Misses before deload')).toHaveAttribute(
        'title',
        'Misses in a row before a deload (0 = after the first miss, empty = just hold the weight). Missed: a set below the bottom, or no more reps than last time at this weight. A deload takes 5% off if left empty, and the reps keep climbing.'
      );

      fireEvent.change(bottom, { target: { value: '6' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'rep_range_min',
        6
      );
      fireEvent.change(top, { target: { value: '15' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(0, 'rep_goal', 15);
      // The bottom stays at least one rep under the top.
      fireEvent.change(bottom, { target: { value: '20' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'rep_range_min',
        14
      );
      fireEvent.blur(bottom);
      expect(bottom).toHaveValue(14);
      fireEvent.change(top, { target: { value: '7' } });
      fireEvent.blur(top);
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'rep_range_min',
        6
      );
      expect(bottom).toHaveValue(6);
      // A top with no room for a range is held at 2, the bottom under it.
      fireEvent.change(top, { target: { value: '1' } });
      fireEvent.blur(top);
      expect(onExerciseFieldChange).toHaveBeenCalledWith(0, 'rep_goal', 2);
      expect(top).toHaveValue(2);
      expect(bottom).toHaveValue(1);

      const step = screen.getByLabelText('Rep step / session');
      fireEvent.change(step, { target: { value: '2' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(0, 'rep_step', 2);
      // Held within what the server takes; empty means the default of 1.
      fireEvent.change(step, { target: { value: '20' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(0, 'rep_step', 10);
      fireEvent.change(step, { target: { value: '' } });
      expect(onExerciseFieldChange).toHaveBeenLastCalledWith(
        0,
        'rep_step',
        null
      );
    });

    it('omits the ramp where the edit cannot be saved', () => {
      renderItem(
        createExercise({
          category: 'strength',
          modality: 'weight_reps',
          sets: [{ set_number: 1, reps: 5, weight: 80 }],
        })
      );
      expect(screen.queryByLabelText(/Add per set/)).not.toBeInTheDocument();
    });
  });
});
