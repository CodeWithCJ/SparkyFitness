import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { pressAction } from './helpers/nativeHeaderTestUtils';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { CommonActions } from '@react-navigation/native';
import ExerciseFormScreen, {
  buildCreatePayload,
  buildEditPayload,
  splitCsvList,
  joinCsvList,
  splitLines,
  joinLines,
} from '../../src/screens/ExerciseFormScreen';
import { useCreateExercise, useUpdateExercise } from '../../src/hooks';
import type { Exercise } from '../../src/types/exercise';

jest.mock('../../src/components/ExerciseEquipmentLinkPicker', () => ({
  __esModule: true,
  default: () => null,
}));
const mockLinkSave = jest.fn(async () => undefined);
const mockLinkCopyTo = jest.fn(async () => undefined);
jest.mock('../../src/hooks/useExerciseEquipmentLinks', () => ({
  useExerciseEquipmentLinkChoice: () => ({
    choice: 'automatic',
    setChoice: jest.fn(),
    save: mockLinkSave,
    copyTo: mockLinkCopyTo,
  }),
}));

jest.mock('../../src/hooks', () => ({
  useCreateExercise: jest.fn(),
  useUpdateExercise: jest.fn(),
}));

// The account's "share new exercises publicly" default (#2435).
let mockShareExercisesPublic = false;
jest.mock('../../src/hooks/useFoodLoggingPreferences', () => ({
  useFoodLoggingPreferences: () => ({
    quantityMode: 'current',
    shareFoodsPublic: false,
    shareExercisesPublic: mockShareExercisesPublic,
  }),
}));
afterEach(() => {
  mockShareExercisesPublic = false;
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) =>
    Array.isArray(keys) ? keys.map(() => '#111827') : '#111827',
}));

jest.mock('../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ options, onSelect, renderTrigger, value }: any) => (
      <View>
        {renderTrigger?.({
          onPress: () => {},
          selectedOption: options.find((option: any) => option.value === value),
        })}
        {options.map((option: any) => (
          <Pressable key={option.value} onPress={() => onSelect(option.value)}>
            <Text>{`opt-${option.value}`}</Text>
          </Pressable>
        ))}
      </View>
    ),
  };
});

const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  replace: jest.fn(),
  dispatch: jest.fn(),
  navigate: jest.fn(),
} as any;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const mockUseCreateExercise = useCreateExercise as jest.MockedFunction<
  typeof useCreateExercise
>;
const mockUseUpdateExercise = useUpdateExercise as jest.MockedFunction<
  typeof useUpdateExercise
>;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

const baseExercise: Exercise = {
  id: 'ex-1',
  name: 'Bench Press',
  category: 'strength',
  equipment: ['barbell', 'bench'],
  primary_muscles: ['chest'],
  secondary_muscles: ['triceps'],
  calories_per_hour: 360,
  source: 'custom',
  images: [],
  tags: [],
  instructions: ['Lie on bench', 'Press up'],
  description: 'Standard barbell bench press',
  level: 'intermediate',
  force: 'push',
  mechanic: 'compound',
  userId: 'user-1',
  isCustom: true,
};

describe('ExerciseFormScreen — helpers', () => {
  it('splitCsvList trims, dedupes, and drops empties', () => {
    expect(splitCsvList(' barbell, bench, barbell ,, ')).toEqual([
      'barbell',
      'bench',
    ]);
  });

  it('joinCsvList round-trips', () => {
    expect(joinCsvList(['barbell', 'bench'])).toBe('barbell, bench');
  });

  it('splitLines drops blanks and trims', () => {
    expect(splitLines('Step 1\n  Step 2  \n\n')).toEqual(['Step 1', 'Step 2']);
  });

  it('joinLines uses newlines', () => {
    expect(joinLines(['a', 'b'])).toBe('a\nb');
  });
});

describe('ExerciseFormScreen — buildCreatePayload', () => {
  const blankState = {
    name: '',
    category: 'strength',
    modality: 'weight_reps',
    modalityManuallySet: false,
    caloriesPerHourText: '',
    description: '',
    equipment: [] as string[],
    primaryMuscles: [] as string[],
    secondaryMuscles: [] as string[],
    instructions: '',
    level: null,
    force: null,
    mechanic: null,
  };

  it('omits empty advanced fields', () => {
    expect(buildCreatePayload('Lunges', blankState, undefined)).toEqual({
      name: 'Lunges',
      category: 'strength',
      modality: 'weight_reps',
      description: null,
    });
  });

  it('always carries the effective modality', () => {
    expect(
      buildCreatePayload(
        'Plank',
        { ...blankState, modality: 'duration' },
        undefined
      )
    ).toMatchObject({ modality: 'duration' });
  });

  it('includes equipment, muscles, instructions, level, force, and mechanic when set', () => {
    const state = {
      ...blankState,
      caloriesPerHourText: '350',
      description: 'Notes',
      equipment: ['barbell', 'bench'],
      primaryMuscles: ['chest'],
      secondaryMuscles: ['triceps', 'shoulders'],
      instructions: 'Lie on bench\nPress up',
      level: 'intermediate',
      force: 'push',
      mechanic: 'compound',
    };

    expect(buildCreatePayload('Bench Press', state, 350)).toEqual({
      name: 'Bench Press',
      category: 'strength',
      modality: 'weight_reps',
      description: 'Notes',
      calories_per_hour: 350,
      equipment: ['barbell', 'bench'],
      primary_muscles: ['chest'],
      secondary_muscles: ['triceps', 'shoulders'],
      instructions: ['Lie on bench', 'Press up'],
      level: 'intermediate',
      force: 'push',
      mechanic: 'compound',
    });
  });

  it('defaults missing category to "general"', () => {
    expect(
      buildCreatePayload('Lunges', { ...blankState, category: null }, undefined)
    ).toMatchObject({ category: 'general' });
  });
});

describe('ExerciseFormScreen — buildEditPayload', () => {
  it('returns an empty object when nothing changed', () => {
    const state = {
      name: baseExercise.name,
      category: baseExercise.category,
      modality: 'weight_reps',
      modalityManuallySet: true,
      caloriesPerHourText: String(baseExercise.calories_per_hour),
      description: baseExercise.description ?? '',
      equipment: baseExercise.equipment ?? [],
      primaryMuscles: baseExercise.primary_muscles ?? [],
      secondaryMuscles: baseExercise.secondary_muscles ?? [],
      instructions: joinLines(baseExercise.instructions),
      level: baseExercise.level ?? null,
      force: baseExercise.force ?? null,
      mechanic: baseExercise.mechanic ?? null,
    };

    expect(
      buildEditPayload(baseExercise, state, baseExercise.calories_per_hour)
    ).toEqual({});
  });

  it('preserves the stored category when its picker label is normalized', () => {
    const exercise: Exercise = {
      ...baseExercise,
      category: ' Mobility ',
      modality: 'duration',
    };
    const state = {
      name: exercise.name,
      category: 'mobility',
      modality: 'duration',
      modalityManuallySet: true,
      caloriesPerHourText: String(exercise.calories_per_hour),
      description: exercise.description ?? '',
      equipment: exercise.equipment ?? [],
      primaryMuscles: exercise.primary_muscles ?? [],
      secondaryMuscles: exercise.secondary_muscles ?? [],
      instructions: joinLines(exercise.instructions),
      level: exercise.level ?? null,
      force: exercise.force ?? null,
      mechanic: exercise.mechanic ?? null,
    };
    expect(
      buildEditPayload(exercise, state, exercise.calories_per_hour)
    ).toEqual({});
    expect(
      buildEditPayload(
        exercise,
        { ...state, category: 'cardio' },
        exercise.calories_per_hour
      )
    ).toEqual({
      category: 'cardio',
    });
  });

  it('includes only fields that changed', () => {
    const state = {
      name: 'Bench Press Variation',
      category: baseExercise.category,
      modality: 'weight_reps',
      modalityManuallySet: true,
      caloriesPerHourText: '400',
      description: baseExercise.description ?? '',
      equipment: baseExercise.equipment ?? [],
      primaryMuscles: ['chest', 'shoulders'],
      secondaryMuscles: baseExercise.secondary_muscles ?? [],
      instructions: joinLines(baseExercise.instructions),
      level: baseExercise.level ?? null,
      force: baseExercise.force ?? null,
      mechanic: baseExercise.mechanic ?? null,
    };

    const payload = buildEditPayload(baseExercise, state, 400);

    expect(payload).toEqual({
      name: 'Bench Press Variation',
      calories_per_hour: 400,
      primary_muscles: ['chest', 'shoulders'],
    });
  });

  it('sends an empty string description to clear (not preserve) it', () => {
    const state = {
      name: baseExercise.name,
      category: baseExercise.category,
      modality: 'weight_reps',
      modalityManuallySet: true,
      caloriesPerHourText: String(baseExercise.calories_per_hour),
      description: '   ',
      equipment: baseExercise.equipment ?? [],
      primaryMuscles: baseExercise.primary_muscles ?? [],
      secondaryMuscles: baseExercise.secondary_muscles ?? [],
      instructions: joinLines(baseExercise.instructions),
      level: baseExercise.level ?? null,
      force: baseExercise.force ?? null,
      mechanic: baseExercise.mechanic ?? null,
    };

    const payload = buildEditPayload(
      baseExercise,
      state,
      baseExercise.calories_per_hour
    );
    expect(payload).toEqual({ description: '' });
  });

  it('sends modality only when it differs from the stored-or-derived value', () => {
    const state = {
      name: baseExercise.name,
      category: baseExercise.category,
      modality: 'weight_reps',
      modalityManuallySet: true,
      caloriesPerHourText: String(baseExercise.calories_per_hour),
      description: baseExercise.description ?? '',
      equipment: baseExercise.equipment ?? [],
      primaryMuscles: baseExercise.primary_muscles ?? [],
      secondaryMuscles: baseExercise.secondary_muscles ?? [],
      instructions: joinLines(baseExercise.instructions),
      level: baseExercise.level ?? null,
      force: baseExercise.force ?? null,
      mechanic: baseExercise.mechanic ?? null,
    };

    // Matches the category-derived value → not sent (unrelated edits never
    // imply a modality choice).
    expect(
      buildEditPayload(baseExercise, state, baseExercise.calories_per_hour)
    ).toEqual({});

    // A real change is sent alone.
    expect(
      buildEditPayload(
        baseExercise,
        { ...state, modality: 'duration' },
        baseExercise.calories_per_hour
      )
    ).toEqual({ modality: 'duration' });

    // Diff is against the STORED modality when the exercise has one.
    expect(
      buildEditPayload(
        { ...baseExercise, modality: 'duration' },
        { ...state, modality: 'duration' },
        baseExercise.calories_per_hour
      )
    ).toEqual({});
  });
});

describe('ExerciseFormScreen — health activity type (#1750)', () => {
  const editState = {
    name: baseExercise.name,
    category: baseExercise.category,
    modality: 'weight_reps',
    modalityManuallySet: true,
    healthActivityType: 'automatic',
    caloriesPerHourText: String(baseExercise.calories_per_hour),
    description: baseExercise.description ?? '',
    equipment: baseExercise.equipment ?? [],
    primaryMuscles: baseExercise.primary_muscles ?? [],
    secondaryMuscles: baseExercise.secondary_muscles ?? [],
    instructions: joinLines(baseExercise.instructions),
    level: baseExercise.level ?? null,
    force: baseExercise.force ?? null,
    mechanic: baseExercise.mechanic ?? null,
  };

  it('sends a picked type on create and leaves Automatic out', () => {
    expect(
      buildCreatePayload(
        'Walking into Mordor',
        { ...editState, healthActivityType: 'walking' },
        undefined
      ).health_activity_type
    ).toBe('walking');
    expect(
      buildCreatePayload(
        'Walking into Mordor',
        { ...editState, healthActivityType: 'automatic' },
        undefined
      )
    ).not.toHaveProperty('health_activity_type');
  });

  it('sends a change on edit, and automatic to clear a stored override', () => {
    expect(
      buildEditPayload(
        baseExercise,
        { ...editState, healthActivityType: 'walking' },
        baseExercise.calories_per_hour
      )
    ).toEqual({ health_activity_type: 'walking' });
    expect(
      buildEditPayload(
        { ...baseExercise, health_activity_type: 'walking' },
        editState,
        baseExercise.calories_per_hour
      )
    ).toEqual({ health_activity_type: 'automatic' });
    expect(
      buildEditPayload(
        { ...baseExercise, health_activity_type: 'walking' },
        { ...editState, healthActivityType: 'walking' },
        baseExercise.calories_per_hour
      )
    ).toEqual({});
  });

  it('sends a picked distance unit, and null to follow the account again (#4307)', () => {
    const calories = baseExercise.calories_per_hour;
    const inMeters = { ...baseExercise, distance_unit: 'm' as const };
    expect(
      buildCreatePayload('Row', { ...editState, distanceUnit: 'm' }, undefined)
        .distance_unit
    ).toBe('m');
    expect(
      buildCreatePayload(
        'Row',
        { ...editState, distanceUnit: 'account' },
        undefined
      )
    ).not.toHaveProperty('distance_unit');
    expect(
      buildEditPayload(
        baseExercise,
        { ...editState, distanceUnit: 'm' },
        calories
      )
    ).toEqual({ distance_unit: 'm' });
    expect(
      buildEditPayload(
        inMeters,
        { ...editState, distanceUnit: 'account' },
        calories
      )
    ).toEqual({ distance_unit: null });
    expect(
      buildEditPayload(inMeters, { ...editState, distanceUnit: 'm' }, calories)
    ).toEqual({});
  });
});

describe('ExerciseFormScreen — create mode', () => {
  const navigation = mockNavigation;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCreateExercise.mockReturnValue({
      createExerciseAsync: jest
        .fn()
        .mockResolvedValue({ id: 'ex-new', name: 'Lunges' }),
      isPending: false,
    } as any);
    mockUseUpdateExercise.mockReturnValue({
      updateExerciseAsync: jest.fn(),
      isPending: false,
    } as any);
  });

  it('shows error toast when name is missing', async () => {
    const route = {
      key: 'ExerciseForm-key',
      name: 'ExerciseForm' as const,
      params: { mode: 'create-exercise' as const },
    };
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <ExerciseFormScreen navigation={navigation} route={route as any} />
      </SafeAreaProvider>
    );

    pressAction(screen, navigation, 'Save');

    await waitFor(() => {
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text1: 'Missing name' })
      );
    });
  });

  it('announces each picker as a button with its field and value', () => {
    const route = {
      key: 'ExerciseForm-key',
      name: 'ExerciseForm' as const,
      params: { mode: 'create-exercise' as const },
    };
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <ExerciseFormScreen navigation={navigation} route={route as any} />
      </SafeAreaProvider>
    );
    expect(
      screen.getByRole('button', { name: /^Health activity type: Automatic/ })
    ).toBeTruthy();
  });

  describe('sharing a new exercise (#2435)', () => {
    const SHARE = 'Share this exercise publicly';
    const route = {
      key: 'ExerciseForm-key',
      name: 'ExerciseForm' as const,
      params: { mode: 'create-exercise' as const },
    };
    const renderCreate = (createExerciseAsync: jest.Mock) => {
      mockUseCreateExercise.mockReturnValue({
        createExerciseAsync,
        isPending: false,
      } as any);
      const screen = render(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <ExerciseFormScreen navigation={navigation} route={route as any} />
        </SafeAreaProvider>
      );
      fireEvent.changeText(
        screen.getByPlaceholderText('e.g. Bulgarian Split Squat'),
        'Rowing'
      );
      return screen;
    };

    it.each([false, true])(
      'starts the switch from the account default (%s) and sends it',
      async (accountDefault) => {
        mockShareExercisesPublic = accountDefault;
        const createExerciseAsync = jest.fn().mockResolvedValue(baseExercise);
        const screen = renderCreate(createExerciseAsync);
        expect(screen.getByLabelText(SHARE).props.value).toBe(accountDefault);
        pressAction(screen, navigation, 'Save');
        await waitFor(() => {
          expect(createExerciseAsync).toHaveBeenCalledWith(
            expect.objectContaining({ shared_with_public: accountDefault })
          );
        });
      }
    );

    it('lets the switch override the account default for this exercise', async () => {
      mockShareExercisesPublic = true;
      const createExerciseAsync = jest.fn().mockResolvedValue(baseExercise);
      const screen = renderCreate(createExerciseAsync);
      fireEvent(screen.getByLabelText(SHARE), 'valueChange', false);
      pressAction(screen, navigation, 'Save');
      await waitFor(() => {
        expect(createExerciseAsync).toHaveBeenCalledWith(
          expect.objectContaining({ shared_with_public: false })
        );
      });
    });

    it('ignores another Save while the bar or machine is still saving', async () => {
      let finishLink!: () => void;
      mockLinkCopyTo.mockImplementationOnce(
        () =>
          new Promise<undefined>((resolve) => {
            finishLink = () => resolve(undefined);
          })
      );
      const createExerciseAsync = jest.fn().mockResolvedValue(baseExercise);
      const screen = renderCreate(createExerciseAsync);
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      try {
        pressAction(screen, navigation, 'Save');
        await waitFor(() => expect(mockLinkCopyTo).toHaveBeenCalled());
        // Well past the double-tap window: the exercise is saved, its link
        // not yet, and a second press must not create another exercise.
        now.mockReturnValue(1_010_000);
        pressAction(screen, navigation, 'Save');
        expect(createExerciseAsync).toHaveBeenCalledTimes(1);
        await act(async () => finishLink());
      } finally {
        now.mockRestore();
      }
    });

    it('locks the switch while the exercise is being saved', () => {
      mockUseCreateExercise.mockReturnValue({
        createExerciseAsync: jest.fn(),
        isPending: true,
      } as any);
      const screen = render(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <ExerciseFormScreen navigation={navigation} route={route as any} />
        </SafeAreaProvider>
      );
      expect(screen.getByLabelText(SHARE).props.disabled).toBe(true);
    });

    it('is not offered when editing an exercise', () => {
      mockUseUpdateExercise.mockReturnValue({
        updateExerciseAsync: jest.fn(),
        isPending: false,
      } as any);
      const screen = render(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <ExerciseFormScreen
            navigation={navigation}
            route={
              {
                key: 'ExerciseForm-key',
                name: 'ExerciseForm',
                params: { mode: 'edit-exercise', exercise: baseExercise },
              } as any
            }
          />
        </SafeAreaProvider>
      );
      expect(screen.queryByLabelText(SHARE)).toBeNull();
    });
  });

  it('follows the category-derived modality until the picker is touched', async () => {
    const createExerciseAsync = jest.fn().mockResolvedValue(baseExercise);
    mockUseCreateExercise.mockReturnValue({
      createExerciseAsync,
      isPending: false,
    } as any);
    const route = {
      key: 'ExerciseForm-key',
      name: 'ExerciseForm' as const,
      params: { mode: 'create-exercise' as const },
    };
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <ExerciseFormScreen navigation={navigation} route={route as any} />
      </SafeAreaProvider>
    );

    expect(screen.getByText('Tracking Type')).toBeTruthy();

    // Untouched: picking a cardio category re-derives the modality.
    fireEvent.press(screen.getByText('opt-cardio'));
    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Bulgarian Split Squat'),
      'Rowing'
    );
    pressAction(screen, navigation, 'Save');
    await waitFor(() => {
      expect(createExerciseAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'cardio',
          modality: 'duration_distance',
        })
      );
    });
  });

  it('pins a manual modality pick across later category changes', async () => {
    const createExerciseAsync = jest.fn().mockResolvedValue(baseExercise);
    mockUseCreateExercise.mockReturnValue({
      createExerciseAsync,
      isPending: false,
    } as any);
    const route = {
      key: 'ExerciseForm-key',
      name: 'ExerciseForm' as const,
      params: { mode: 'create-exercise' as const },
    };
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <ExerciseFormScreen navigation={navigation} route={route as any} />
      </SafeAreaProvider>
    );

    fireEvent.press(screen.getByText('opt-duration'));
    fireEvent.press(screen.getByText('opt-cardio'));
    fireEvent.changeText(
      screen.getByPlaceholderText('e.g. Bulgarian Split Squat'),
      'Plank Intervals'
    );
    pressAction(screen, navigation, 'Save');
    await waitFor(() => {
      expect(createExerciseAsync).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'cardio', modality: 'duration' })
      );
    });
  });
});

describe('ExerciseFormScreen — edit mode', () => {
  const navigation = mockNavigation;

  const updateExerciseAsync = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    updateExerciseAsync.mockResolvedValue({
      ...baseExercise,
      name: 'Bench Press 2',
    });
    mockUseCreateExercise.mockReturnValue({
      createExerciseAsync: jest.fn(),
      isPending: false,
    } as any);
    mockUseUpdateExercise.mockReturnValue({
      updateExerciseAsync,
      isPending: false,
    } as any);
  });

  it('skips the network call and just goes back when nothing changed', async () => {
    const route = {
      key: 'ExerciseForm-key',
      name: 'ExerciseForm' as const,
      params: {
        mode: 'edit-exercise' as const,
        exercise: baseExercise,
        returnKey: 'ExerciseDetail-key',
      },
    };
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <ExerciseFormScreen navigation={navigation} route={route as any} />
      </SafeAreaProvider>
    );

    pressAction(screen, navigation, 'Save');

    await waitFor(() => {
      expect(navigation.goBack).toHaveBeenCalled();
    });
    expect(updateExerciseAsync).not.toHaveBeenCalled();
  });

  it('dispatches setParams to the returnKey after a successful update', async () => {
    const route = {
      key: 'ExerciseForm-key',
      name: 'ExerciseForm' as const,
      params: {
        mode: 'edit-exercise' as const,
        exercise: baseExercise,
        returnKey: 'ExerciseDetail-key',
      },
    };

    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <ExerciseFormScreen navigation={navigation} route={route as any} />
      </SafeAreaProvider>
    );

    // Change the name field to force a diff. Find the Name input by its placeholder.
    const nameInput = screen.getByPlaceholderText('e.g. Bulgarian Split Squat');
    fireEvent.changeText(nameInput, 'Bench Press 2');

    pressAction(screen, navigation, 'Save');

    await waitFor(() => {
      expect(updateExerciseAsync).toHaveBeenCalledWith({
        id: 'ex-1',
        payload: { name: 'Bench Press 2' },
      });
    });

    expect(navigation.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        ...CommonActions.setParams({
          updatedItem: expect.objectContaining({ name: 'Bench Press 2' }),
        }),
        source: 'ExerciseDetail-key',
      })
    );
    expect(navigation.goBack).toHaveBeenCalled();
  });
});

jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => true }),
}));
