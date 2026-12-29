import {
  isCardioModality,
  ownDistanceUnit,
  resolveExerciseModality,
} from '@workspace/shared';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { useCSSVariable } from 'uniwind';
import BottomSheetPicker from '../components/BottomSheetPicker';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import CardioEffortForm from '../components/CardioEffortForm';
import CardioSetTargets from '../components/CardioSetTargets';
import { FooterSaveBar } from '../components/FormScreenChrome';
import FormInput from '../components/FormInput';
import Icon from '../components/Icon';
import PlanTrainingDays from '../components/PlanTrainingDays';
import SegmentedControl from '../components/SegmentedControl';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import {
  useCreateWorkoutPlan,
  usePreferences,
  useUpdateWorkoutPlan,
  useWorkoutPresets,
} from '../hooks';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import type { RootStackScreenProps } from '../types/navigation';
import type {
  WorkoutPlanDraft,
  WorkoutPlanDraftAssignment,
  WorkoutPlanScheduleType,
  WorkoutPlanValidationErrors,
} from '../types/workoutPlans';
import { formatDateLabel, toLocalDateString } from '../utils/dateUtils';
import { parseDecimalInput } from '../utils/numericInput';
import { storedWeightInUnit, weightToKg } from '../utils/unitConversions';
import { useSelectedExercise } from '../hooks/useSelectedExercise';
import {
  addDraftSet,
  buildWorkoutPlanPayload,
  changeScheduleType,
  createExerciseAssignment,
  createPresetAssignment,
  createWorkoutPlanDraft,
  moveDraftAssignment,
  removeDraftSet,
  removeSession,
  updateDraftSet,
  validateWorkoutPlanDraft,
  type DraftSetPatch,
} from '../utils/workoutPlanForm';
import type { Exercise } from '../types/exercise';

type WorkoutPlanFormScreenProps = RootStackScreenProps<'WorkoutPlanForm'>;

type DateField = 'startDate' | 'endDate';

/** Raw text for one numeric set field, keyed by assignment/set/field. */
const rawSetKey = (key: string, setIndex: number, field: string) =>
  key + ':' + setIndex + ':' + field;

const WorkoutPlanFormScreen: React.FC<WorkoutPlanFormScreenProps> = ({
  navigation,
  route,
}) => {
  const { t, i18n } = useTranslation();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const [dangerColor, accentColor] = useCSSVariable([
    '--color-icon-danger',
    '--color-accent-primary',
  ]) as [string, string];
  const template = route.params?.template;
  const today = useMemo(() => toLocalDateString(new Date()), []);
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const {
    presets,
    isLoading: isPresetsLoading,
    isError: isPresetsError,
    refetch: refetchPresets,
  } = useWorkoutPresets();
  const { preferences, isLoading: isPreferencesLoading } = usePreferences();
  // Set weights are stored in kg; the form reads and writes the user's
  // preferred unit. Workout screens only know kg or lbs, so coerce st_lbs
  // to lbs instead of handing an unsupported unit to weightToKg. While the
  // preference is still loading the unit is unknown, so the weight inputs
  // stay disabled instead of converting typed values with a guessed unit.
  const weightUnit: 'kg' | 'lbs' | null = isPreferencesLoading
    ? null
    : preferences?.default_weight_unit === 'kg'
      ? 'kg'
      : 'lbs';
  // Unknown while loading, like the weight unit: cardio fields wait for it.
  const distanceUnit: 'km' | 'miles' | null = isPreferencesLoading
    ? null
    : preferences?.default_distance_unit === 'miles'
      ? 'miles'
      : 'km';
  const [draft, setDraft] = useState<WorkoutPlanDraft>(() =>
    createWorkoutPlanDraft(today, template)
  );
  const [selectedDay, setSelectedDay] = useState(() =>
    template?.schedule_type === 'sequential'
      ? new Date().getDay()
      : (template?.assignments?.[0]?.day_of_week ?? new Date().getDay())
  );
  const [errors, setErrors] = useState<WorkoutPlanValidationErrors>({});
  const { createWorkoutPlanAsync, isPending: isCreating } =
    useCreateWorkoutPlan();
  const { updateWorkoutPlanAsync, isPending: isUpdating } =
    useUpdateWorkoutPlan(template?.id);
  const isSaving = isCreating || isUpdating;
  const calendarRef = useRef<CalendarSheetRef>(null);
  const [dateField, setDateField] = useState<DateField>('startDate');

  const dayNames = useMemo(
    () => [
      t('mealPlans.weekdays.sunday', { defaultValue: 'Sunday' }),
      t('mealPlans.weekdays.monday', { defaultValue: 'Monday' }),
      t('mealPlans.weekdays.tuesday', { defaultValue: 'Tuesday' }),
      t('mealPlans.weekdays.wednesday', { defaultValue: 'Wednesday' }),
      t('mealPlans.weekdays.thursday', { defaultValue: 'Thursday' }),
      t('mealPlans.weekdays.friday', { defaultValue: 'Friday' }),
      t('mealPlans.weekdays.saturday', { defaultValue: 'Saturday' }),
    ],
    [t]
  );

  const presetOptions = useMemo(
    () =>
      presets.map((preset) => ({
        label: preset.name,
        value: String(preset.id),
      })),
    [presets]
  );

  const updateDraft = useCallback(
    <K extends keyof WorkoutPlanDraft>(key: K, value: WorkoutPlanDraft[K]) => {
      setDraft((current) => ({ ...current, [key]: value }));
      setErrors((current) => ({
        ...current,
        ...(key === 'planName' ? { planName: undefined } : null),
        ...(key === 'startDate' || key === 'endDate'
          ? { startDate: undefined, endDate: undefined }
          : null),
      }));
    },
    []
  );

  const addPreset = useCallback(
    (
      presetId: string,
      slot: { dayOfWeek: number | null; sessionIndex: number | null }
    ) => {
      const preset = presets.find(
        (candidate) => String(candidate.id) === presetId
      );
      if (!preset) return;
      setDraft((current) => ({
        ...current,
        assignments: [
          ...current.assignments,
          createPresetAssignment(preset, slot),
        ],
      }));
      setErrors((current) => ({ ...current, assignments: undefined }));
    },
    [presets]
  );

  const [exerciseSearchSlot, setExerciseSearchSlot] = useState<{
    dayOfWeek: number | null;
    sessionIndex: number | null;
  } | null>(null);

  const [rawSetInputs, setRawSetInputs] = useState<Record<string, string>>({});

  // When the resolved unit changes (e.g. the preference loads after the
  // presets are cached), drop the retained weight text so each field falls
  // back to its stored kg value rendered in the new unit. The stored value
  // itself is never touched by this reconciliation. Adjusted during render
  // rather than in an effect, so the first paint after the change already
  // shows the reconciled value instead of flashing the stale text.
  const [prevWeightUnit, setPrevWeightUnit] = useState<'kg' | 'lbs' | null>(
    null
  );
  if (prevWeightUnit !== weightUnit) {
    setPrevWeightUnit(weightUnit);
    if (prevWeightUnit != null && weightUnit != null) {
      setRawSetInputs((current) => {
        const next: Record<string, string> = {};
        for (const entry of Object.entries(current)) {
          if (!entry[0].endsWith(':weight')) next[entry[0]] = entry[1];
        }
        return next;
      });
    }
  }

  const clearRawSetInputs = useCallback((key: string) => {
    const prefix = key + ':';
    setRawSetInputs((current) => {
      const next: Record<string, string> = {};
      for (const entry of Object.entries(current)) {
        if (!entry[0].startsWith(prefix)) next[entry[0]] = entry[1];
      }
      return next;
    });
  }, []);

  const removeAssignment = useCallback(
    (key: string) => {
      clearRawSetInputs(key);
      setDraft((current) => ({
        ...current,
        assignments: current.assignments.filter(
          (assignment) => assignment.key !== key
        ),
      }));
    },
    [clearRawSetInputs]
  );

  const openExerciseSearch = useCallback(
    (slot: { dayOfWeek: number | null; sessionIndex: number | null }) => {
      setExerciseSearchSlot(slot);
      navigation.navigate('ExerciseSearch', { returnKey: route.key });
    },
    [navigation, route.key]
  );

  const handleAddExercise = useCallback(
    (exercise: Exercise) => {
      setDraft((current) => ({
        ...current,
        assignments: [
          ...current.assignments,
          createExerciseAssignment(exercise, {
            dayOfWeek:
              current.scheduleType === 'weekly'
                ? (exerciseSearchSlot?.dayOfWeek ?? selectedDay)
                : null,
            sessionIndex:
              current.scheduleType === 'sequential'
                ? (exerciseSearchSlot?.sessionIndex ?? 1)
                : null,
          }),
        ],
      }));
      setErrors((current) => ({ ...current, assignments: undefined }));
    },
    [exerciseSearchSlot, selectedDay]
  );

  useSelectedExercise(route.params, handleAddExercise);

  const addSet = useCallback((key: string) => {
    setDraft((current) => addDraftSet(current, key));
  }, []);

  const removeSet = useCallback(
    (key: string, setIndex: number) => {
      // Other text is dropped with the removal, but a distance that did not
      // parse stays on screen, so it moves to its set's new place.
      const prefix = key + ':';
      setRawSetInputs((current) => {
        const next: Record<string, string> = {};
        for (const [inputKey, text] of Object.entries(current)) {
          if (!inputKey.startsWith(prefix)) {
            next[inputKey] = text;
            continue;
          }
          const [index, field] = inputKey.slice(prefix.length).split(':');
          const at = Number(index);
          if (field !== 'distance' || at === setIndex) continue;
          next[rawSetKey(key, at > setIndex ? at - 1 : at, 'distance')] = text;
        }
        return next;
      });
      setDraft((current) => removeDraftSet(current, key, setIndex));
    },
    []
  );

  const changeSetNumber = useCallback(
    (
      key: string,
      setIndex: number,
      field: 'reps' | 'weight' | 'rest_time',
      value: string
    ) => {
      setRawSetInputs((current) => ({
        ...current,
        [rawSetKey(key, setIndex, field)]: value,
      }));
      // Locale-aware parsing: decimal-comma keyboards produce '22,5',
      // which Number() silently turns into NaN (and a saved empty value).
      const parsed = value.trim() === '' ? null : parseDecimalInput(value);
      const numeric = parsed != null && Number.isFinite(parsed) ? parsed : null;
      // The draft stores kg; the user types in their preferred unit.
      const stored =
        field === 'weight' && numeric != null
          ? weightToKg(numeric, weightUnit ?? 'kg')
          : numeric;
      setDraft((current) =>
        updateDraftSet(current, key, setIndex, {
          [field]: stored,
        } as DraftSetPatch)
      );
    },
    [weightUnit]
  );

  const patchSet = useCallback(
    (key: string, setIndex: number, patch: DraftSetPatch) => {
      setDraft((current) => updateDraftSet(current, key, setIndex, patch));
    },
    []
  );

  const moveAssignment = useCallback((key: string, direction: -1 | 1) => {
    setDraft((current) => moveDraftAssignment(current, key, direction));
  }, []);

  const selectScheduleType = useCallback(
    (next: WorkoutPlanScheduleType) => {
      if (next === draft.scheduleType) return;
      const apply = () => {
        setDraft((current) => changeScheduleType(current, next));
        setErrors({});
      };
      if (draft.assignments.length === 0) {
        apply();
        return;
      }
      Alert.alert(
        t('workoutPlans.changeScheduleTitle', {
          defaultValue: 'Change schedule type?',
        }),
        t('workoutPlans.changeScheduleMessage', {
          defaultValue:
            'Weekly and sequential plans are laid out differently, so the workouts you added will be cleared.',
        }),
        [
          {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel',
          },
          {
            text: t('workoutPlans.changeScheduleConfirm', {
              defaultValue: 'Change',
            }),
            style: 'destructive',
            onPress: apply,
          },
        ]
      );
    },
    [draft.assignments.length, draft.scheduleType, t]
  );

  const openDatePicker = useCallback((field: DateField) => {
    setDateField(field);
    calendarRef.current?.present();
  }, []);

  const save = useCallback(async () => {
    const nextErrors = validateWorkoutPlanDraft(draft);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    // A half-typed value (e.g. '22,') is not the same as an empty field;
    // block Save until every raw numeric input parses.
    // Only inputs of sets that still exist can block Save: removing a
    // session or assignment (or clearing them by switching the schedule
    // type) leaves their stale raw records behind, and those must not trap
    // the form.
    const activeSetKeys = new Set<string>();
    for (const assignment of draft.assignments) {
      for (let i = 0; i < assignment.sets.length; i++) {
        activeSetKeys.add(rawSetKey(assignment.key, i, 'reps'));
        activeSetKeys.add(rawSetKey(assignment.key, i, 'weight'));
        activeSetKeys.add(rawSetKey(assignment.key, i, 'rest_time'));
        activeSetKeys.add(rawSetKey(assignment.key, i, 'distance'));
      }
    }
    const hasInvalidSetInput = Object.entries(rawSetInputs).some(
      ([inputKey, value]) =>
        activeSetKeys.has(inputKey) &&
        value.trim() !== '' &&
        Number.isNaN(parseDecimalInput(value))
    );
    if (hasInvalidSetInput) {
      Toast.show({
        type: 'error',
        text1: t('workoutPlans.invalidSetValues', {
          defaultValue: 'Some set values are incomplete',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
      return;
    }
    try {
      const currentClientDate = toLocalDateString(new Date());
      const payload = buildWorkoutPlanPayload(draft);
      const saved = template
        ? await updateWorkoutPlanAsync(payload, currentClientDate)
        : await createWorkoutPlanAsync(payload, currentClientDate);
      const counts = saved?.regenerated_entries;
      if (saved?.regeneration_failed) {
        Toast.show({
          type: 'error',
          text1: t('workoutPlans.regenerationFailed', {
            defaultValue: 'Saved, but refreshing the diary failed',
          }),
          text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
        });
      } else {
        Toast.show({
          type: 'success',
          text1: template
            ? t('workoutPlans.updateSuccess', {
                defaultValue: 'Workout plan updated',
              })
            : t('workoutPlans.createSuccess', {
                defaultValue: 'Workout plan created',
              }),
          ...(counts
            ? {
                text2:
                  counts.created > 0
                    ? t('workoutPlans.refreshedSessions', {
                        defaultValue: 'Refreshed {{count}} upcoming sessions',
                        count: counts.created,
                      })
                    : counts.removed > 0
                      ? t('workoutPlans.removedSessions', {
                          defaultValue: 'Removed {{count}} upcoming sessions',
                          count: counts.removed,
                        })
                      : undefined,
              }
            : null),
        });
      }
      navigation.goBack();
    } catch {
      Toast.show({
        type: 'error',
        text1: template
          ? t('workoutPlans.updateFailed', {
              defaultValue: 'Failed to update workout plan',
            })
          : t('workoutPlans.createFailed', {
              defaultValue: 'Failed to create workout plan',
            }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
  }, [
    createWorkoutPlanAsync,
    draft,
    navigation,
    rawSetInputs,
    t,
    template,
    updateWorkoutPlanAsync,
  ]);

  const header = useScreenHeader({
    title: template
      ? t('workoutPlans.editTitle', { defaultValue: 'Edit workout plan' })
      : t('workoutPlans.createTitle', { defaultValue: 'Create workout plan' }),
    left: { kind: 'back', disabled: isSaving },
    right: {
      kind: 'primary',
      placement: 'native-only',
      busy: isSaving,
      disabled: isSaving || isPresetsLoading || isPresetsError,
      onPress: () => void save(),
    },
  });

  if (isPresetsLoading) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          loading
          title={t('workoutPlans.loadingWorkouts', {
            defaultValue: 'Loading your workouts...',
          })}
        />
      </View>
    );
  }

  if (isPresetsError) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={t('workoutPlans.workoutsLoadFailed', {
            defaultValue: 'Failed to load your workouts',
          })}
          subtitle={t('workoutPlans.loadFailedSubtitle', {
            defaultValue: 'Check your connection and try again.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetchPresets(),
            variant: 'primary',
          }}
        />
      </View>
    );
  }

  const renderRemoveSet = (assignmentKey: string, setIndex: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('workoutPlans.removeSetNumber', {
        defaultValue: 'Remove set {{number}}',
        number: setIndex + 1,
      })}
      hitSlop={8}
      onPress={() => removeSet(assignmentKey, setIndex)}
    >
      <Icon name="close" size={18} color={dangerColor} />
    </Pressable>
  );

  const renderAssignment = (assignment: WorkoutPlanDraftAssignment) => {
    const name =
      assignment.workout_preset_name ||
      assignment.exercise_name ||
      t('workoutPlans.unnamedWorkout', { defaultValue: 'Workout' });
    const siblings = draft.assignments.filter((other) =>
      draft.scheduleType === 'sequential'
        ? other.session_index === assignment.session_index
        : other.day_of_week === assignment.day_of_week
    );
    const position = siblings.findIndex(
      (candidate) => candidate.key === assignment.key
    );
    const isCardio = isCardioModality(
      resolveExerciseModality(assignment.modality, assignment.category)
    );
    return (
      <View
        key={assignment.key}
        className="border-t border-border-subtle pt-3 mt-3"
      >
        <View className="flex-row items-center justify-between">
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {name}
            </Text>
            {assignment.exercise_id ? (
              <Text className="text-xs text-text-secondary mt-0.5">
                {t('workoutPlans.singleExercise', {
                  defaultValue: 'Single exercise',
                })}
              </Text>
            ) : null}
          </View>
          <View className="flex-row items-center">
            {position > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('workoutPlans.moveUpNamed', {
                  defaultValue: 'Move {{name}} up',
                  name,
                })}
                hitSlop={8}
                onPress={() => moveAssignment(assignment.key, -1)}
                className="px-1"
              >
                <Icon name="chevron-up" size={19} color={accentColor} />
              </Pressable>
            ) : null}
            {position < siblings.length - 1 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('workoutPlans.moveDownNamed', {
                  defaultValue: 'Move {{name}} down',
                  name,
                })}
                hitSlop={8}
                onPress={() => moveAssignment(assignment.key, 1)}
                className="px-1"
              >
                <Icon name="chevron-down" size={19} color={accentColor} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('workoutPlans.removeNamed', {
                defaultValue: 'Remove {{name}}',
                name,
              })}
              hitSlop={8}
              onPress={() => removeAssignment(assignment.key)}
            >
              <Icon name="trash" size={19} color={dangerColor} />
            </Pressable>
          </View>
        </View>
        {assignment.exercise_id ? (
          <View className="mt-2">
            {assignment.sets.map((set, setIndex) =>
              isCardio ? (
                renderCardioSet(assignment, name, set, setIndex)
              ) : (
                <View
                  key={set.id}
                  className="flex-row items-center gap-1.5 mb-2"
                >
                  <Text className="text-xs text-text-secondary w-5">
                    {setIndex + 1}.
                  </Text>
                  <View className="flex-1">
                    <FormInput
                      className="min-h-9 px-2 py-1"
                      keyboardType="numeric"
                      placeholder={t('workoutPlans.repsShort', {
                        defaultValue: 'Reps',
                      })}
                      value={
                        rawSetInputs[
                          rawSetKey(assignment.key, setIndex, 'reps')
                        ] ?? (set.reps == null ? '' : String(set.reps))
                      }
                      onChangeText={(value) =>
                        changeSetNumber(assignment.key, setIndex, 'reps', value)
                      }
                    />
                  </View>
                  <View className="flex-1">
                    <FormInput
                      className="min-h-9 px-2 py-1"
                      keyboardType="numeric"
                      editable={weightUnit != null}
                      placeholder={`${t('workoutPlans.weightShort', {
                        defaultValue: 'Weight',
                      })} (${weightUnit ?? 'kg'})`}
                      value={
                        rawSetInputs[
                          rawSetKey(assignment.key, setIndex, 'weight')
                        ] ??
                        (set.weight == null
                          ? ''
                          : String(
                              weightUnit == null
                                ? set.weight
                                : storedWeightInUnit(set.weight, weightUnit)
                            ))
                      }
                      onChangeText={(value) =>
                        changeSetNumber(
                          assignment.key,
                          setIndex,
                          'weight',
                          value
                        )
                      }
                    />
                  </View>
                  <View className="flex-1">
                    <FormInput
                      className="min-h-9 px-2 py-1"
                      keyboardType="numeric"
                      placeholder={t('workoutPlans.restShort', {
                        defaultValue: 'Rest (s)',
                      })}
                      value={
                        rawSetInputs[
                          rawSetKey(assignment.key, setIndex, 'rest_time')
                        ] ??
                        (set.rest_time == null ? '' : String(set.rest_time))
                      }
                      onChangeText={(value) =>
                        changeSetNumber(
                          assignment.key,
                          setIndex,
                          'rest_time',
                          value
                        )
                      }
                    />
                  </View>
                  {renderRemoveSet(assignment.key, setIndex)}
                </View>
              )
            )}
            <Button
              variant="secondary"
              accessibilityLabel={t('workoutPlans.addSet', {
                defaultValue: 'Add set',
              })}
              onPress={() => addSet(assignment.key)}
              className="mt-1"
            >
              {t('workoutPlans.addSet', { defaultValue: 'Add set' })}
            </Button>
          </View>
        ) : null}
      </View>
    );
  };

  /** Duration, distance, target pace and target RPE of a cardio set (#4344). */
  const renderCardioSet = (
    assignment: WorkoutPlanDraftAssignment,
    name: string,
    set: WorkoutPlanDraftAssignment['sets'][number],
    setIndex: number
  ) => {
    if (distanceUnit == null) return null;
    const unit = ownDistanceUnit(assignment) ?? distanceUnit;
    const setLabel = t('workoutPlans.setNumber', {
      defaultValue: 'Set {{number}}',
      number: setIndex + 1,
    });
    // Several sets have the same fields, so each one's label says its set.
    const setName = assignment.sets.length > 1 ? `${name}, ${setLabel}` : name;
    return (
      <View key={set.id} className="mb-2">
        <View className="flex-row items-center justify-between">
          <Text className="text-xs text-text-secondary">{setLabel}</Text>
          {renderRemoveSet(assignment.key, setIndex)}
        </View>
        <CardioEffortForm
          set={set}
          exerciseName={setName}
          mode="edit"
          distanceUnit={unit}
          onCommitField={(_setId, { duration, distance }) =>
            patchSet(assignment.key, setIndex, {
              ...(duration !== undefined ? { duration } : {}),
              ...(distance !== undefined ? { distance } : {}),
            })
          }
          // Text that does not parse commits as no distance, so Save checks it.
          onDistanceText={(text) =>
            setRawSetInputs((current) => ({
              ...current,
              [rawSetKey(assignment.key, setIndex, 'distance')]: text,
            }))
          }
        />
        <CardioSetTargets
          set={set}
          exerciseName={setName}
          mode="edit"
          distanceUnit={unit}
          accountDistanceUnit={distanceUnit}
          onCommitTargets={(_setId, { targetPace, targetRpe }) =>
            patchSet(assignment.key, setIndex, {
              ...(targetPace !== undefined ? { target_pace: targetPace } : {}),
              ...(targetRpe !== undefined ? { target_rpe: targetRpe } : {}),
            })
          }
        />
      </View>
    );
  };

  const renderAddExercise = (slot: {
    dayOfWeek: number | null;
    sessionIndex: number | null;
  }) => (
    <Button
      variant="secondary"
      accessibilityLabel={t('workoutPlans.addExercise', {
        defaultValue: 'Add exercise',
      })}
      onPress={() => openExerciseSearch(slot)}
      className="mt-3"
    >
      {t('workoutPlans.addExercise', { defaultValue: 'Add exercise' })}
    </Button>
  );

  const renderAddWorkout = (slot: {
    dayOfWeek: number | null;
    sessionIndex: number | null;
  }) => (
    <BottomSheetPicker<string>
      value=""
      options={presetOptions}
      onSelect={(presetId) => addPreset(presetId, slot)}
      title={t('workoutPlans.chooseWorkout', {
        defaultValue: 'Choose a workout',
      })}
      renderTrigger={({ onPress }) => (
        <Button
          variant="secondary"
          accessibilityLabel={t('workoutPlans.addWorkout', {
            defaultValue: 'Add workout',
          })}
          onPress={onPress}
          disabled={presetOptions.length === 0}
          className="mt-4"
        >
          {t('workoutPlans.addWorkout', { defaultValue: 'Add workout' })}
        </Button>
      )}
    />
  );

  const dateRow = (field: DateField, label: string, optional: boolean) => {
    const value = draft[field];
    return (
      <View className="mt-4">
        <Text className="text-sm font-medium text-text-secondary mb-2">
          {label}
        </Text>
        <View className="flex-row items-center gap-3">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => openDatePicker(field)}
            className="flex-1 min-h-11 px-3 py-2.5 rounded-lg border border-border-subtle bg-raised justify-center"
          >
            <Text className="text-base text-text-primary">
              {value
                ? formatDateLabel(value, t, dateLocale)
                : t('workoutPlans.noEndDate', { defaultValue: 'No end date' })}
            </Text>
          </Pressable>
          {optional && value ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('workoutPlans.clearEndDate', {
                defaultValue: 'Clear end date',
              })}
              hitSlop={8}
              onPress={() => updateDraft(field, '')}
            >
              <Icon name="close" size={20} color={accentColor} />
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  };

  const weeklyAssignments = draft.assignments.filter(
    (assignment) => assignment.day_of_week === selectedDay
  );
  const sessionNumbers = Array.from(
    { length: draft.sessionCount },
    (_, index) => index + 1
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      <KeyboardAwareScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: 24,
        }}
        keyboardShouldPersistTaps="handled"
        bottomOffset={20}
      >
        <Text className="text-sm font-medium text-text-secondary mb-2">
          {t('workoutPlans.name', { defaultValue: 'Plan name' })}
        </Text>
        <FormInput
          value={draft.planName}
          placeholder={t('workoutPlans.namePlaceholder', {
            defaultValue: 'Workout plan name',
          })}
          onChangeText={(value) => updateDraft('planName', value)}
        />
        {errors.planName ? (
          <Text className="text-sm text-icon-danger mt-1">
            {t('workoutPlans.nameRequired', {
              defaultValue: 'Plan name is required.',
            })}
          </Text>
        ) : null}

        <Text className="text-sm font-medium text-text-secondary mt-4 mb-2">
          {t('workoutPlans.description', { defaultValue: 'Description' })}
        </Text>
        <FormInput
          value={draft.description}
          placeholder={t('workoutPlans.descriptionPlaceholder', {
            defaultValue: 'Optional notes about this plan',
          })}
          multiline
          onChangeText={(value) => updateDraft('description', value)}
          style={{ minHeight: 84, textAlignVertical: 'top' }}
        />

        {dateRow(
          'startDate',
          t('workoutPlans.startDate', { defaultValue: 'Start date' }),
          false
        )}
        {dateRow(
          'endDate',
          t('workoutPlans.endDate', { defaultValue: 'End date (optional)' }),
          true
        )}
        {errors.endDate ? (
          <Text className="text-sm text-icon-danger mt-1">
            {t('workoutPlans.endBeforeStart', {
              defaultValue: 'The end date cannot be before the start date.',
            })}
          </Text>
        ) : null}

        <View className="bg-surface rounded-xl px-4 py-4 mt-4 flex-row items-center justify-between">
          <View className="flex-1 mr-4">
            <Text className="text-base font-semibold text-text-primary">
              {t('workoutPlans.activePlan', { defaultValue: 'Active plan' })}
            </Text>
            <Text className="text-sm text-text-secondary mt-1">
              {t('workoutPlans.activePlanHint', {
                defaultValue:
                  'An active plan puts its workouts on your days and in the watch’s schedule.',
              })}
            </Text>
          </View>
          <Switch
            accessibilityLabel={t('workoutPlans.activePlan', {
              defaultValue: 'Active plan',
            })}
            value={draft.isActive}
            onValueChange={(value) => updateDraft('isActive', value)}
          />
        </View>

        <Text className="text-sm font-medium text-text-secondary mt-4 mb-2">
          {t('workoutPlans.scheduleType', { defaultValue: 'Schedule' })}
        </Text>
        <SegmentedControl<WorkoutPlanScheduleType>
          segments={[
            {
              key: 'weekly',
              label: t('workoutPlans.weekly', { defaultValue: 'Weekly' }),
            },
            {
              key: 'sequential',
              label: t('workoutPlans.sequential', {
                defaultValue: 'Sequential',
              }),
            },
          ]}
          activeKey={draft.scheduleType}
          onSelect={selectScheduleType}
        />
        <Text className="text-sm text-text-secondary mt-2">
          {draft.scheduleType === 'weekly'
            ? t('workoutPlans.weeklyHint', {
                defaultValue: 'Workouts repeat on the same days each week.',
              })
            : t('workoutPlans.sequentialHint', {
                defaultValue:
                  'Workouts form a cycle. You do the next session whenever you train.',
              })}
        </Text>

        {draft.scheduleType === 'sequential' ? (
          <PlanTrainingDays
            days={draft.trainingDays}
            onChange={(days) => updateDraft('trainingDays', days)}
          />
        ) : null}

        {draft.scheduleType === 'weekly' ? (
          <View className="bg-surface rounded-xl px-4 py-4 mt-4 flex-row items-center justify-between">
            <View className="flex-1 mr-4">
              <Text className="text-base font-semibold text-text-primary">
                {t('workoutPlans.prefillDiary', {
                  defaultValue: 'Fill in my diary',
                })}
              </Text>
              <Text className="text-sm text-text-secondary mt-1">
                {t('workoutPlans.prefillDiaryHint', {
                  defaultValue:
                    'Add each day’s workouts to the diary ahead of time. Off, you are asked when you start one.',
                })}
              </Text>
            </View>
            <Switch
              accessibilityLabel={t('workoutPlans.prefillDiary', {
                defaultValue: 'Fill in my diary',
              })}
              value={draft.entryMode === 'prefill'}
              onValueChange={(value) =>
                updateDraft('entryMode', value ? 'prefill' : 'prompt')
              }
            />
          </View>
        ) : null}

        {draft.scheduleType === 'weekly' ? (
          <>
            <Text className="text-lg font-semibold text-text-primary mt-6 mb-3">
              {t('workoutPlans.weeklyPlan', { defaultValue: 'Weekly plan' })}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
            >
              {dayNames.map((label, day) => {
                const isSelected = day === selectedDay;
                const hasAssignments = draft.assignments.some(
                  (assignment) => assignment.day_of_week === day
                );
                return (
                  <Pressable
                    key={label}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => setSelectedDay(day)}
                    className={
                      isSelected
                        ? 'min-w-24 rounded-xl bg-accent-primary px-3 py-2.5 items-center'
                        : 'min-w-24 rounded-xl bg-raised px-3 py-2.5 items-center'
                    }
                  >
                    <Text
                      className={
                        isSelected
                          ? 'text-sm font-semibold text-white'
                          : 'text-sm font-semibold text-text-primary'
                      }
                    >
                      {label}
                    </Text>
                    <View
                      className={
                        hasAssignments
                          ? isSelected
                            ? 'w-1.5 h-1.5 rounded-full bg-white mt-1'
                            : 'w-1.5 h-1.5 rounded-full bg-accent-primary mt-1'
                          : 'w-1.5 h-1.5 mt-1'
                      }
                    />
                  </Pressable>
                );
              })}
            </ScrollView>
            <View className="bg-surface rounded-xl px-4 py-4 mt-4 border border-border-subtle">
              <Text className="text-lg font-semibold text-text-primary">
                {dayNames[selectedDay]}
              </Text>
              {weeklyAssignments.length === 0 ? (
                <Text className="text-sm text-text-secondary mt-1">
                  {t('workoutPlans.restDay', {
                    defaultValue: 'Nothing scheduled. A rest day.',
                  })}
                </Text>
              ) : null}
              {weeklyAssignments.map(renderAssignment)}
              {renderAddWorkout({ dayOfWeek: selectedDay, sessionIndex: null })}
              {renderAddExercise({
                dayOfWeek: selectedDay,
                sessionIndex: null,
              })}
            </View>
          </>
        ) : (
          <>
            <Text className="text-lg font-semibold text-text-primary mt-6 mb-3">
              {t('workoutPlans.sessions', { defaultValue: 'Sessions' })}
            </Text>
            {sessionNumbers.map((sessionIndex) => (
              <View
                key={sessionIndex}
                className="bg-surface rounded-xl px-4 py-4 mb-4 border border-border-subtle"
              >
                <View className="flex-row items-center justify-between mb-3">
                  <Text className="text-lg font-semibold text-text-primary">
                    {t('workoutPlans.sessionNumber', {
                      defaultValue: 'Session {{number}}',
                      number: sessionIndex,
                    })}
                  </Text>
                  {draft.sessionCount > 1 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t(
                        'workoutPlans.removeSessionNumber',
                        {
                          defaultValue: 'Remove session {{number}}',
                          number: sessionIndex,
                        }
                      )}
                      hitSlop={8}
                      onPress={() =>
                        setDraft((current) =>
                          removeSession(current, sessionIndex)
                        )
                      }
                    >
                      <Icon name="trash" size={19} color={dangerColor} />
                    </Pressable>
                  ) : null}
                </View>
                <FormInput
                  value={draft.sessionNames[sessionIndex] ?? ''}
                  placeholder={t('workoutPlans.sessionNamePlaceholder', {
                    defaultValue: 'Session name (optional)',
                  })}
                  onChangeText={(value) =>
                    updateDraft('sessionNames', {
                      ...draft.sessionNames,
                      [sessionIndex]: value,
                    })
                  }
                />
                {draft.assignments
                  .filter(
                    (assignment) => assignment.session_index === sessionIndex
                  )
                  .map(renderAssignment)}
                {renderAddWorkout({ dayOfWeek: null, sessionIndex })}
                {renderAddExercise({ dayOfWeek: null, sessionIndex })}
              </View>
            ))}
            <Button
              variant="secondary"
              onPress={() =>
                updateDraft('sessionCount', draft.sessionCount + 1)
              }
            >
              {t('workoutPlans.addSession', { defaultValue: 'Add session' })}
            </Button>
          </>
        )}

        {errors.assignments ? (
          <Text className="text-sm text-icon-danger mt-3">
            {t('workoutPlans.assignmentRequired', {
              defaultValue: 'Add at least one workout to the plan.',
            })}
          </Text>
        ) : null}
        {template &&
        draft.scheduleType === 'weekly' &&
        draft.entryMode === 'prefill' ? (
          <View className="bg-raised rounded-xl px-4 py-3 mt-4">
            <Text className="text-sm text-text-secondary">
              {t('workoutPlans.impactNoteForm', {
                defaultValue:
                  'Saving refreshes this plan’s upcoming diary sessions. Workouts you already logged, started or finished stay untouched.',
              })}
            </Text>
          </View>
        ) : null}
        <View className="bg-raised rounded-xl px-4 py-3 mt-4">
          <Text className="text-sm text-text-secondary">
            {t('workoutPlans.presetNotice', {
              defaultValue:
                'You can add the workouts saved in your library, or single exercises with their own sets.',
            })}
          </Text>
        </View>
      </KeyboardAwareScrollView>

      {!usesNativeHeader ? (
        <FooterSaveBar
          onPress={() => void save()}
          busy={isSaving}
          disabled={isSaving}
        />
      ) : null}

      <CalendarSheet
        ref={calendarRef}
        selectedDate={draft[dateField] || today}
        onSelectDate={(date) => {
          updateDraft(dateField, date);
          calendarRef.current?.dismiss();
        }}
      />
    </View>
  );
};

export default WorkoutPlanFormScreen;
