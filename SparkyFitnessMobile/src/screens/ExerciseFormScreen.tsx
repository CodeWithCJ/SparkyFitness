import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Platform,
} from 'react-native';
import Toast from 'react-native-toast-message';
import { CommonActions } from '@react-navigation/native';
import { useCSSVariable } from 'uniwind';
import BottomSheetPicker, {
  type PickerSection,
} from '../components/BottomSheetPicker';
import FormInput from '../components/FormInput';
import FormScreenChrome from '../components/FormScreenChrome';
import Icon from '../components/Icon';
import { TagInput } from '../components/TagInput';
import i18n from '../localization/i18n';
import ExerciseEquipmentLinkPicker from '../components/ExerciseEquipmentLinkPicker';
import {
  useExerciseEquipmentLinkChoice,
  type EquipmentLinkChoice,
} from '../hooks/useExerciseEquipmentLinks';
import { useCreateExercise, useUpdateExercise } from '../hooks';
import { useFoodLoggingPreferences } from '../hooks/useFoodLoggingPreferences';
import Switch from '../components/ui/Switch';
import { DECIMAL_INPUT_REGEX, parseDecimalInput } from '../utils/numericInput';
import {
  deriveExerciseModality,
  COMMON_HEALTH_ACTIVITY_TYPES,
  guessHealthActivityType,
  HEALTH_ACTIVITY_TYPES,
  type HealthActivityType,
  isCardioModality,
  isExerciseDistanceUnit,
  isExerciseLoadConvention,
  isExerciseModality,
  isBodyweightModality,
  isHealthActivityType,
  loadConventionForModality,
  normalizeBodyweightPercentage,
  type ExerciseDistanceUnit,
  type ExerciseLoadConvention,
  type ExerciseModality,
  CANONICAL_MUSCLES,
  MOVEMENT_TYPES,
  CANONICAL_EQUIPMENT,
  resolveCanonicalOrCustomMuscle,
  resolveCanonicalOrCustomEquipment,
} from '@workspace/shared';
import { localizeExerciseTaxonomyValue } from '../localization/exerciseTaxonomy';
import { localizeMovementType } from '../localization/movementTypes';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { localizeHealthActivityType } from '../localization/healthActivityTypes';
import type { Exercise } from '../types/exercise';
import type {
  RootStackParamList,
  RootStackScreenProps,
} from '../types/navigation';
import type {
  CreateExercisePayload,
  UpdateExercisePayload,
} from '../services/api/exerciseApi';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel } from '../utils/energyUnit';
import { useEnergyInputText } from '../hooks/useEnergyInputText';

const CATEGORY_OPTIONS = [
  { value: 'general' },
  { value: 'strength' },
  { value: 'cardio' },
  { value: 'mobility' },
  { value: 'yoga' },
  { value: 'powerlifting' },
  { value: 'olympic weightlifting' },
  { value: 'strongman' },
  { value: 'plyometrics' },
  { value: 'stretching' },
  { value: 'isometric' },
] as const;

const categorySelectValue = (category: Exercise['category']) =>
  CATEGORY_OPTIONS.find(({ value }) => value === category?.trim().toLowerCase())
    ?.value ?? category;

const MODALITY_OPTIONS = [
  { value: 'weight_reps' },
  { value: 'reps_only' },
  { value: 'bodyweight_reps' },
  { value: 'weight_distance' },
  { value: 'weight_duration' },
  { value: 'duration' },
  { value: 'duration_distance' },
] as const;

/** Picker value for "no override": the type is guessed from name and category. */
const AUTOMATIC_HEALTH_ACTIVITY_TYPE = 'automatic';

const LEVEL_OPTIONS = [
  { value: 'beginner' },
  { value: 'intermediate' },
  { value: 'expert' },
] as const;

const FORCE_OPTIONS = [
  { value: 'pull' },
  { value: 'push' },
  { value: 'static' },
] as const;

const MECHANIC_OPTIONS = [
  { value: 'compound' },
  { value: 'isolation' },
] as const;

type EditParams = Extract<
  RootStackParamList['ExerciseForm'],
  { mode: 'edit-exercise' }
>;

type ExerciseFormScreenProps = RootStackScreenProps<'ExerciseForm'>;
type Navigation = ExerciseFormScreenProps['navigation'];

const splitCsvList = (s: string): string[] =>
  Array.from(
    new Set(
      s
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    )
  );

const joinCsvList = (xs?: string[] | null): string => (xs ?? []).join(', ');

const splitLines = (s: string): string[] =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);

const joinLines = (xs?: string[] | null): string => (xs ?? []).join('\n');

const titleCase = (value: string): string =>
  value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');

interface ExerciseFormState {
  name: string;
  category: string | null;
  modality: string | null;
  /**
   * Once the user picks a modality it is pinned; until then create mode keeps
   * it following the category's derived value (edit mode seeds this true so a
   * stored modality never silently changes with the category).
   */
  modalityManuallySet: boolean;
  /**
   * Health activity type override (#1750) used when workouts are written to
   * Apple Health / Health Connect; `AUTOMATIC_HEALTH_ACTIVITY_TYPE` for none.
   */
  healthActivityType: string;
  /** Movement for camera rep counting, or '' to go by the name. */
  movementType: string;
  /** How logged weight and reps count toward volume (#3157). */
  loadConvention: ExerciseLoadConvention;
  /** Own distance unit (#4307), or `ACCOUNT_DISTANCE_UNIT` to follow the account. */
  distanceUnit: string;
  /** Percentage of body weight moved for bodyweight_reps (#2929). */
  bodyweightPercentageText: string;
  caloriesPerHourText: string;
  description: string;
  equipment: string[];
  primaryMuscles: string[];
  secondaryMuscles: string[];
  instructions: string;
  level: string | null;
  force: string | null;
  mechanic: string | null;
}

const ACCOUNT_DISTANCE_UNIT = 'account';

/** The unit to save: null follows the account. */
const savedDistanceUnit = (value: string): ExerciseDistanceUnit | null =>
  isExerciseDistanceUnit(value) ? value : null;

/**
 * The volume counting the form shows and saves: a per-hand choice made before
 * the tracking type changed to bodyweight (which has no pair of dumbbells)
 * reads as the whole load, so the saved value matches the picker.
 */
function effectiveLoadConvention(state: {
  loadConvention: ExerciseLoadConvention;
  modality: string | null;
}): ExerciseLoadConvention {
  return isExerciseModality(state.modality)
    ? loadConventionForModality(state.loadConvention, state.modality)
    : state.loadConvention;
}

interface ExerciseFormBodyProps {
  state: ExerciseFormState;
  setState: React.Dispatch<React.SetStateAction<ExerciseFormState>>;
  showCategory: boolean;
  /** The "Bar or machine" choice; left out, the field is not shown. */
  equipmentLink?: {
    choice: EquipmentLinkChoice;
    setChoice: (choice: EquipmentLinkChoice) => void;
  };
}

const hasAdvancedContent = (state: ExerciseFormState): boolean =>
  Boolean(
    state.equipment.length > 0 ||
    state.primaryMuscles.length > 0 ||
    state.secondaryMuscles.length > 0 ||
    state.instructions ||
    state.level ||
    state.force ||
    state.mechanic
  );

const SectionHeader: React.FC<{ children: string }> = ({ children }) => (
  <Text className="text-text-secondary text-sm font-semibold uppercase tracking-wider">
    {children}
  </Text>
);

const labelForOption = (
  options: readonly { label: string; value: string }[],
  value: string | null,
  placeholder: string
): string => {
  if (!value) return placeholder;
  const match = options.find((opt) => opt.value === value);
  return match?.label ?? value;
};

/**
 * Keeps Save busy, and ignores more presses, until the whole save settles:
 * the exercise and then its bar or machine, which the mutation's own pending
 * state does not cover.
 */
function useSaveInFlight() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (save: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await save();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

/** The exercise is saved; only its bar or machine could not be. */
const showLinkSaveError = () =>
  Toast.show({
    type: 'error',
    text1: i18n.t('plates.failedToSaveLink', {
      defaultValue: 'Failed to save the bar or machine for this exercise.',
    }),
  });

const ExerciseFormBody: React.FC<ExerciseFormBodyProps> = ({
  state,
  setState,
  showCategory,
  equipmentLink,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  // The form keeps kcal per hour; the field shows and takes the account's unit.
  const caloriesPerHourInput = useEnergyInputText(
    state.caloriesPerHourText,
    (text) => setState((prev) => ({ ...prev, caloriesPerHourText: text }))
  );
  const textMuted = useCSSVariable('--color-text-muted') as string;
  const canCountReps = useMobileFeatures().isEnabled('repCounting');
  const [showAdvanced, setShowAdvanced] = useState(() =>
    hasAdvancedContent(state)
  );

  const localizeOption = React.useCallback(
    (
      kind: Parameters<typeof localizeExerciseTaxonomyValue>[1],
      value: string,
      fallback: string
    ): string => localizeExerciseTaxonomyValue(t, kind, value) || fallback,
    [t]
  );

  const categoryOptions = useMemo(() => {
    if (
      state.category &&
      !CATEGORY_OPTIONS.some((opt) => opt.value === state.category)
    ) {
      return [
        ...CATEGORY_OPTIONS.map((opt) => ({
          label: localizeOption('category', opt.value, titleCase(opt.value)),
          value: opt.value,
        })),
        { label: state.category, value: state.category },
      ];
    }
    return CATEGORY_OPTIONS.map((opt) => ({
      label: localizeOption('category', opt.value, titleCase(opt.value)),
      value: opt.value,
    }));
  }, [state.category, localizeOption]);

  const healthActivityTypeOptions = useMemo(() => {
    const guessed = guessHealthActivityType({
      name: state.name,
      category: state.category,
      modality: state.modality,
    });
    const option = (key: HealthActivityType) => ({
      label: localizeHealthActivityType(t, key),
      value: key as string,
    });
    const automatic = {
      label: t('workout.healthActivityTypeAutomatic', {
        defaultValue: 'Automatic ({{type}})',
        type: localizeHealthActivityType(t, guessed),
      }),
      value: AUTOMATIC_HEALTH_ACTIVITY_TYPE,
    };
    const all = HEALTH_ACTIVITY_TYPES.map(option).sort((a, b) =>
      a.label.localeCompare(b.label)
    );
    // Common first, then every type; the trigger looks labels up in `options`.
    return {
      options: [automatic, ...all],
      sections: [
        {
          title: t('workout.healthActivityTypeCommon', {
            defaultValue: 'Common',
          }),
          options: [automatic, ...COMMON_HEALTH_ACTIVITY_TYPES.map(option)],
        },
        {
          title: t('workout.healthActivityTypeAll', {
            defaultValue: 'All activities',
          }),
          options: all,
        },
      ],
    };
  }, [state.name, state.category, state.modality, t]);

  const modalityOptions = useMemo(() => {
    if (
      state.modality &&
      !MODALITY_OPTIONS.some((opt) => opt.value === state.modality)
    ) {
      return [
        ...MODALITY_OPTIONS.map((opt) => ({
          label: localizeOption('modality', opt.value, titleCase(opt.value)),
          value: opt.value,
        })),
        { label: state.modality, value: state.modality },
      ];
    }
    return MODALITY_OPTIONS.map((opt) => ({
      label: localizeOption('modality', opt.value, titleCase(opt.value)),
      value: opt.value,
    }));
  }, [state.modality, localizeOption]);

  // Only an exercise that logs a time and a distance has a unit to choose.
  const distanceUnitOptions = useMemo(
    () =>
      isExerciseModality(state.modality) && isCardioModality(state.modality)
        ? [
            {
              label: t('workout.exerciseDistanceUnit.account', {
                defaultValue: 'Same as my settings',
              }),
              value: ACCOUNT_DISTANCE_UNIT,
            },
            {
              label: t('workout.exerciseDistanceUnit.km', {
                defaultValue: 'Kilometers (km)',
              }),
              value: 'km',
            },
            {
              label: t('workout.exerciseDistanceUnit.miles', {
                defaultValue: 'Miles (mi)',
              }),
              value: 'miles',
            },
            {
              label: t('workout.exerciseDistanceUnit.m', {
                defaultValue: 'Meters (m)',
              }),
              value: 'm',
            },
          ]
        : [],
    [state.modality, t]
  );

  // Only an exercise that logs a weight against reps has volume to count, and a
  // bodyweight exercise has no pair of dumbbells.
  const loadConventionOptions = useMemo(() => {
    const modality = isExerciseModality(state.modality) ? state.modality : null;
    if (modality !== 'weight_reps' && modality !== 'bodyweight_reps') return [];
    const options = [
      {
        label: t('workout.loadConvention.total', {
          defaultValue: 'Total load',
        }),
        value: 'total',
      },
      {
        label: t('workout.loadConvention.per_hand', {
          defaultValue: 'Weight per hand',
        }),
        value: 'per_hand',
      },
      {
        label: t('workout.loadConvention.per_side', {
          defaultValue: 'Reps per side',
        }),
        value: 'per_side',
      },
    ];
    return modality === 'weight_reps'
      ? options
      : options.filter((opt) => opt.value !== 'per_hand');
  }, [state.modality, t]);

  const renderPicker = (
    label: string,
    options: readonly { label: string; value: string }[],
    value: string | null,
    onSelect: (next: string) => void,
    list?: {
      sections: PickerSection<string>[];
      searchable?: boolean;
      searchPlaceholder?: string;
    }
  ) => (
    <View className="gap-1.5">
      <Text className="text-text-secondary text-sm font-medium">{label}</Text>
      <BottomSheetPicker<string>
        value={value ?? ''}
        options={[...options]}
        sections={list?.sections}
        searchable={list?.searchable}
        searchPlaceholder={list?.searchPlaceholder}
        onSelect={onSelect}
        title={t('workout.select', { defaultValue: 'Select {{label}}', label })}
        renderTrigger={({ onPress }) => (
          <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${labelForOption(
              options,
              value,
              t('workout.selectValue', { defaultValue: 'Select…' })
            )}`}
            className="bg-raised rounded-lg border border-border-subtle px-3 py-2.5 flex-row items-center justify-between"
            style={{ height: 44 }}
          >
            <Text className="text-text-primary" style={{ fontSize: 16 }}>
              {labelForOption(
                options,
                value,
                t('workout.selectValue', { defaultValue: 'Select…' })
              )}
            </Text>
            <Icon name="chevron-down" size={16} color={textMuted} />
          </TouchableOpacity>
        )}
      />
    </View>
  );

  return (
    <View className="bg-surface rounded-xl p-4 gap-4 shadow-sm">
      <View className="gap-1.5">
        <Text className="text-text-secondary text-sm font-medium">
          {t('workout.nameRequired', { defaultValue: 'Name *' })}
        </Text>
        <FormInput
          placeholder={t('workout.exerciseNamePlaceholder', {
            defaultValue: 'e.g. Bulgarian Split Squat',
          })}
          value={state.name}
          onChangeText={(name) => setState((prev) => ({ ...prev, name }))}
          autoCapitalize="words"
          autoCorrect={false}
          autoFocus
          returnKeyType="next"
        />
      </View>

      {showCategory
        ? renderPicker(
            t('workout.category', { defaultValue: 'Category' }),
            categoryOptions,
            state.category,
            (category) =>
              setState((prev) => ({
                ...prev,
                category,
                ...(prev.modalityManuallySet
                  ? null
                  : { modality: deriveExerciseModality(category) }),
              }))
          )
        : null}

      {renderPicker(
        t('workout.trackingType', { defaultValue: 'Tracking Type' }),
        modalityOptions,
        state.modality,
        (modality) =>
          setState((prev) => ({ ...prev, modality, modalityManuallySet: true }))
      )}

      {loadConventionOptions.length > 0
        ? renderPicker(
            t('workout.loadConvention.label', {
              defaultValue: 'Volume counting',
            }),
            loadConventionOptions,
            effectiveLoadConvention(state),
            (loadConvention) =>
              isExerciseLoadConvention(loadConvention) &&
              setState((prev) => ({ ...prev, loadConvention }))
          )
        : null}

      {distanceUnitOptions.length > 0
        ? renderPicker(
            t('workout.exerciseDistanceUnit.label', {
              defaultValue: 'Distance unit',
            }),
            distanceUnitOptions,
            state.distanceUnit,
            (distanceUnit) => setState((prev) => ({ ...prev, distanceUnit }))
          )
        : null}

      {state.modality &&
      isBodyweightModality(state.modality as ExerciseModality) ? (
        <View className="gap-1.5">
          <Text className="text-sm font-medium text-foreground">
            {t('workout.bodyweightPercentage.label', {
              defaultValue: 'Bodyweight %',
            })}
          </Text>
          <TextInput
            value={state.bodyweightPercentageText}
            onChangeText={(text) =>
              setState((prev) => ({
                ...prev,
                bodyweightPercentageText: text.replace(/[^0-9.]/g, ''),
              }))
            }
            keyboardType="decimal-pad"
            placeholder="100"
            className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground"
          />
          <Text className="text-xs text-muted-foreground">
            {t('workout.bodyweightPercentage.help', {
              defaultValue:
                'Percentage of your body weight moved (e.g. 65% for push-ups).',
            })}
          </Text>
        </View>
      ) : null}

      {canCountReps && (
        <View className="gap-1.5">
          {renderPicker(
            t('repCounting.movementTypes.label', {
              defaultValue: 'Movement type',
            }),
            [
              {
                label: t('repCounting.movementTypes.automatic', {
                  defaultValue: 'Automatic (from the name)',
                }),
                value: '',
              },
              ...MOVEMENT_TYPES.map((type) => ({
                label: localizeMovementType(t, type),
                value: type as string,
              })),
            ],
            state.movementType,
            (movementType) => setState((prev) => ({ ...prev, movementType }))
          )}
          <Text className="text-text-muted text-xs">
            {t('repCounting.movementTypes.hint', {
              defaultValue: 'Used by camera rep counting and form checks.',
            })}
          </Text>
        </View>
      )}

      <View className="gap-1.5">
        {renderPicker(
          t('workout.healthActivityType', {
            defaultValue: 'Health activity type',
          }),
          healthActivityTypeOptions.options,
          state.healthActivityType,
          (healthActivityType) =>
            setState((prev) => ({ ...prev, healthActivityType })),
          {
            sections: healthActivityTypeOptions.sections,
            searchable: true,
            searchPlaceholder: t('workout.healthActivityTypeSearch', {
              defaultValue: 'Search activities',
            }),
          }
        )}
        <Text className="text-text-muted text-xs">
          {Platform.OS === 'ios'
            ? t('workout.healthActivityTypeHintApple', {
                defaultValue:
                  'Used when your workouts are written to Apple Health.',
              })
            : t('workout.healthActivityTypeHintHealthConnect', {
                defaultValue:
                  'Used when your workouts are written to Health Connect.',
              })}
        </Text>
      </View>

      <View className="gap-1.5">
        <Text className="text-text-secondary text-sm font-medium">
          {t('workout.caloriesPerHourWithUnit', {
            defaultValue: 'Calories per Hour ({{unit}})',
            unit: energyUnitLabel(energyUnit, t),
          })}
        </Text>
        <FormInput
          placeholder="0"
          value={caloriesPerHourInput.text}
          onChangeText={(v) => {
            if (DECIMAL_INPUT_REGEX.test(v)) {
              caloriesPerHourInput.onChangeText(v);
            }
          }}
          keyboardType="decimal-pad"
          returnKeyType="next"
        />
      </View>

      <View className="gap-1.5">
        <Text className="text-text-secondary text-sm font-medium">
          {t('workout.description', { defaultValue: 'Description' })}
        </Text>
        <FormInput
          placeholder={t('workout.optionalExerciseNotes', {
            defaultValue: 'Optional notes about the exercise',
          })}
          value={state.description}
          onChangeText={(description) =>
            setState((prev) => ({ ...prev, description }))
          }
          multiline
          numberOfLines={4}
          style={{ minHeight: 96, textAlignVertical: 'top' }}
        />
      </View>

      <TouchableOpacity
        onPress={() => setShowAdvanced((prev) => !prev)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityState={{ expanded: showAdvanced }}
        className="flex-row items-center justify-between py-2"
      >
        <Text
          className="text-text-primary font-medium"
          style={{ fontSize: 16 }}
        >
          {t('workout.advanced', { defaultValue: 'Advanced' })}
        </Text>
        <Icon
          name={showAdvanced ? 'chevron-down' : 'chevron-forward'}
          size={16}
          color={textMuted}
        />
      </TouchableOpacity>

      {showAdvanced ? (
        <View className="gap-4">
          <SectionHeader>
            {t('workout.muscles', { defaultValue: 'Muscles' })}
          </SectionHeader>

          <View className="gap-1.5">
            <Text className="text-text-secondary text-sm font-medium">
              {t('workout.primaryMuscles', { defaultValue: 'Primary muscles' })}
            </Text>
            <TagInput
              value={state.primaryMuscles}
              onChange={(primaryMuscles) =>
                setState((prev) => ({ ...prev, primaryMuscles }))
              }
              suggestions={CANONICAL_MUSCLES}
              resolveValue={resolveCanonicalOrCustomMuscle}
              getLabel={(m) => localizeExerciseTaxonomyValue(t, 'muscle', m)}
              placeholder={t('workout.tagPlaceholder', {
                defaultValue: 'Type to add or search...',
              })}
            />
          </View>

          <View className="gap-1.5">
            <Text className="text-text-secondary text-sm font-medium">
              {t('workout.secondaryMuscles', {
                defaultValue: 'Secondary muscles',
              })}
            </Text>
            <TagInput
              value={state.secondaryMuscles}
              onChange={(secondaryMuscles) =>
                setState((prev) => ({ ...prev, secondaryMuscles }))
              }
              suggestions={CANONICAL_MUSCLES}
              resolveValue={resolveCanonicalOrCustomMuscle}
              getLabel={(m) => localizeExerciseTaxonomyValue(t, 'muscle', m)}
              placeholder={t('workout.tagPlaceholder', {
                defaultValue: 'Type to add or search...',
              })}
            />
          </View>

          <SectionHeader>
            {t('workout.classification', { defaultValue: 'Classification' })}
          </SectionHeader>

          {renderPicker(
            t('workout.level', { defaultValue: 'Level' }),
            LEVEL_OPTIONS.map((opt) => ({
              ...opt,
              label: localizeOption('level', opt.value, titleCase(opt.value)),
            })),
            state.level,
            (level) => setState((prev) => ({ ...prev, level }))
          )}
          {renderPicker(
            t('workout.force', { defaultValue: 'Force' }),
            FORCE_OPTIONS.map((opt) => ({
              ...opt,
              label: localizeOption('force', opt.value, titleCase(opt.value)),
            })),
            state.force,
            (force) => setState((prev) => ({ ...prev, force }))
          )}
          {renderPicker(
            t('workout.mechanic', { defaultValue: 'Mechanic' }),
            MECHANIC_OPTIONS.map((opt) => ({
              ...opt,
              label: localizeOption(
                'mechanic',
                opt.value,
                titleCase(opt.value)
              ),
            })),
            state.mechanic,
            (mechanic) => setState((prev) => ({ ...prev, mechanic }))
          )}

          <SectionHeader>
            {t('workout.details', { defaultValue: 'Details' })}
          </SectionHeader>

          <View className="gap-1.5">
            <Text className="text-text-secondary text-sm font-medium">
              {t('workout.equipment', { defaultValue: 'Equipment' })}
            </Text>
            <TagInput
              value={state.equipment}
              onChange={(equipment) =>
                setState((prev) => ({ ...prev, equipment }))
              }
              suggestions={CANONICAL_EQUIPMENT}
              resolveValue={resolveCanonicalOrCustomEquipment}
              getLabel={(eq) =>
                localizeExerciseTaxonomyValue(t, 'equipment', eq)
              }
              placeholder={t('workout.tagPlaceholder', {
                defaultValue: 'Type to add or search...',
              })}
            />
          </View>

          {equipmentLink && (
            <ExerciseEquipmentLinkPicker
              value={equipmentLink.choice}
              onChange={equipmentLink.setChoice}
            />
          )}

          <View className="gap-1.5">
            <Text className="text-text-secondary text-sm font-medium">
              {t('workout.instructions', { defaultValue: 'Instructions' })}
            </Text>
            <FormInput
              placeholder={t('workout.oneStepPerLine', {
                defaultValue: 'One step per line',
              })}
              value={state.instructions}
              onChangeText={(instructions) =>
                setState((prev) => ({ ...prev, instructions }))
              }
              multiline
              numberOfLines={6}
              style={{ minHeight: 120, textAlignVertical: 'top' }}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
};

const validateAndParseCalories = (
  text: string,
  t: TFunction
): { ok: true; value?: number } | { ok: false } => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: true, value: undefined };
  const parsed = parseDecimalInput(trimmed);
  if (Number.isNaN(parsed)) {
    Toast.show({
      type: 'error',
      text1: t('workout.invalidCalories', {
        defaultValue: 'Invalid calories per hour',
      }),
      text2: t('workout.invalidNumber', {
        defaultValue: 'Please enter a valid number.',
      }),
    });
    return { ok: false };
  }
  return { ok: true, value: parsed };
};

const buildCreatePayload = (
  trimmedName: string,
  state: ExerciseFormState,
  caloriesValue: number | undefined
): CreateExercisePayload => {
  const trimmedDescription = state.description.trim();
  const stepsList = splitLines(state.instructions);

  const payload: CreateExercisePayload = {
    name: trimmedName,
    category: state.category ?? 'general',
    description: trimmedDescription.length > 0 ? trimmedDescription : null,
  };

  if (isExerciseModality(state.modality)) payload.modality = state.modality;
  if (isHealthActivityType(state.healthActivityType)) {
    payload.health_activity_type = state.healthActivityType;
  }
  if (state.movementType) payload.movement_type = state.movementType;
  if (effectiveLoadConvention(state) !== 'total') {
    payload.load_convention = effectiveLoadConvention(state);
  }
  const distanceUnit = savedDistanceUnit(state.distanceUnit);
  if (distanceUnit) payload.distance_unit = distanceUnit;
  if (
    state.modality &&
    isBodyweightModality(state.modality as ExerciseModality)
  ) {
    const pct = normalizeBodyweightPercentage(state.bodyweightPercentageText);
    if (pct !== 100) payload.bodyweight_percentage = pct;
  }

  if (caloriesValue !== undefined) payload.calories_per_hour = caloriesValue;
  if (state.equipment.length > 0) payload.equipment = state.equipment;
  if (state.primaryMuscles.length > 0)
    payload.primary_muscles = state.primaryMuscles;
  if (state.secondaryMuscles.length > 0)
    payload.secondary_muscles = state.secondaryMuscles;
  if (stepsList.length > 0) payload.instructions = stepsList;
  if (state.level) payload.level = state.level;
  if (state.force) payload.force = state.force;
  if (state.mechanic) payload.mechanic = state.mechanic;

  return payload;
};

/** Form state seeded from an existing exercise (edit, or duplicate). */
const formStateFromExercise = (
  exercise: Exercise,
  name: string = exercise.name
): ExerciseFormState => ({
  name,
  category: categorySelectValue(exercise.category),
  modality: exercise.modality ?? deriveExerciseModality(exercise.category),
  modalityManuallySet: true,
  healthActivityType: isHealthActivityType(exercise.health_activity_type)
    ? exercise.health_activity_type
    : AUTOMATIC_HEALTH_ACTIVITY_TYPE,
  movementType: exercise.movement_type ?? '',
  loadConvention: exercise.load_convention ?? 'total',
  distanceUnit: exercise.distance_unit ?? ACCOUNT_DISTANCE_UNIT,
  bodyweightPercentageText: String(exercise.bodyweight_percentage ?? 100),
  caloriesPerHourText:
    exercise.calories_per_hour > 0 ? String(exercise.calories_per_hour) : '',
  description: exercise.description ?? '',
  equipment: exercise.equipment ?? [],
  primaryMuscles: exercise.primary_muscles ?? [],
  secondaryMuscles: exercise.secondary_muscles ?? [],
  instructions: joinLines(exercise.instructions),
  level: exercise.level ?? null,
  force: exercise.force ?? null,
  mechanic: exercise.mechanic ?? null,
});

interface CreateExerciseModeProps {
  navigation: Navigation;
  /** When set, the form starts as a copy of this exercise. */
  duplicateOf?: Exercise;
}

const CreateExerciseMode: React.FC<CreateExerciseModeProps> = ({
  navigation,
  duplicateOf,
}) => {
  const { t } = useTranslation();
  const [state, setState] = useState<ExerciseFormState>(() =>
    duplicateOf
      ? formStateFromExercise(
          duplicateOf,
          t('exerciseDetail.duplicateName', {
            name: duplicateOf.name,
            defaultValue: '{{name}} (copy)',
          })
        )
      : {
          name: '',
          category: 'general',
          modality: deriveExerciseModality('general'),
          modalityManuallySet: false,
          healthActivityType: AUTOMATIC_HEALTH_ACTIVITY_TYPE,
          movementType: '',
          loadConvention: 'total',
          distanceUnit: ACCOUNT_DISTANCE_UNIT,
          bodyweightPercentageText: '100',
          caloriesPerHourText: '',
          description: '',
          equipment: [],
          primaryMuscles: [],
          secondaryMuscles: [],
          instructions: '',
          level: null,
          force: null,
          mechanic: null,
        }
  );
  const { createExerciseAsync, isPending } = useCreateExercise();
  const saveFlight = useSaveInFlight();
  // The bar or plate-loaded machine (a copy starts from the original's).
  const equipmentLink = useExerciseEquipmentLinkChoice(
    duplicateOf?.id,
    showLinkSaveError
  );
  // Sharing (#2435): starts from the account's default and follows it until the
  // person touches the switch.
  const { shareExercisesPublic } = useFoodLoggingPreferences();
  const [shareChoice, setShareChoice] = useState<boolean | undefined>();
  const sharePublic = shareChoice ?? shareExercisesPublic;

  const handleSave = async () => {
    const trimmedName = state.name.trim();
    if (!trimmedName) {
      Toast.show({
        type: 'error',
        text1: t('workout.missingName', { defaultValue: 'Missing name' }),
        text2: t('workout.exerciseNameRequired', {
          defaultValue: 'Please enter an exercise name.',
        }),
      });
      return;
    }

    const calories = validateAndParseCalories(state.caloriesPerHourText, t);
    if (!calories.ok) return;

    const payload = buildCreatePayload(trimmedName, state, calories.value);
    payload.shared_with_public = sharePublic;
    // A copy keeps the original's images (by reference).
    if (duplicateOf && duplicateOf.images.length > 0) {
      payload.images = duplicateOf.images;
    }

    try {
      const created = await createExerciseAsync(payload);
      await equipmentLink.copyTo(created.id);
      Toast.show({
        type: 'success',
        text1: t('workout.exerciseCreated', {
          defaultValue: 'Exercise created',
        }),
      });
      navigation.replace('ExerciseDetail', { item: created });
    } catch {
      // Error toast handled in useCreateExercise.
    }
  };

  return (
    <FormScreenChrome
      title={
        duplicateOf
          ? t('screens.duplicateExercise', {
              defaultValue: 'Duplicate Exercise',
            })
          : t('screens.newExercise', { defaultValue: 'New Exercise' })
      }
      saveLabel={t('common.save', { defaultValue: 'Save' })}
      savingLabel={t('common.saving', { defaultValue: 'Saving…' })}
      isSaving={isPending || saveFlight.busy}
      onSave={() => {
        void saveFlight.run(handleSave);
      }}
      onCancel={() => navigation.goBack()}
    >
      <ExerciseFormBody
        state={state}
        setState={setState}
        showCategory
        equipmentLink={equipmentLink}
      />
      <View className="bg-surface rounded-xl p-4 shadow-sm mt-3">
        <View className="flex-row items-center justify-between">
          <Text className="text-text-primary text-base flex-shrink">
            {t('workout.shareExercisePublicly', {
              defaultValue: 'Share this exercise publicly',
            })}
          </Text>
          <Switch
            accessibilityLabel={t('workout.shareExercisePublicly', {
              defaultValue: 'Share this exercise publicly',
            })}
            value={sharePublic}
            onValueChange={setShareChoice}
            disabled={isPending}
          />
        </View>
      </View>
    </FormScreenChrome>
  );
};

interface EditExerciseModeProps {
  navigation: Navigation;
  params: EditParams;
}

const buildEditPayload = (
  initial: Exercise,
  state: ExerciseFormState,
  caloriesValue: number | undefined
): UpdateExercisePayload => {
  const payload: UpdateExercisePayload = {};

  const trimmedName = state.name.trim();
  if (trimmedName !== initial.name) {
    payload.name = trimmedName;
  }

  if (
    state.category &&
    state.category !== categorySelectValue(initial.category)
  ) {
    payload.category = state.category;
  }

  // Diff against the stored-or-derived value so unrelated edits never imply a
  // modality choice (old servers would drop it anyway; new ones would pin it).
  const initialModality =
    initial.modality ?? deriveExerciseModality(initial.category);
  if (
    isExerciseModality(state.modality) &&
    state.modality !== initialModality
  ) {
    payload.modality = state.modality;
  }

  // Sent only when changed; 'automatic' clears the override server-side.
  const healthActivityTypeOrAutomatic = (value: unknown): string =>
    isHealthActivityType(value) ? value : AUTOMATIC_HEALTH_ACTIVITY_TYPE;
  const nextHealthActivityType = healthActivityTypeOrAutomatic(
    state.healthActivityType
  );
  if (
    nextHealthActivityType !==
    healthActivityTypeOrAutomatic(initial.health_activity_type)
  ) {
    payload.health_activity_type = nextHealthActivityType;
  }
  if (state.movementType !== (initial.movement_type ?? '')) {
    payload.movement_type = state.movementType;
  }
  if (effectiveLoadConvention(state) !== (initial.load_convention ?? 'total')) {
    payload.load_convention = effectiveLoadConvention(state);
  }
  const nextDistanceUnit = savedDistanceUnit(state.distanceUnit);
  if (nextDistanceUnit !== (initial.distance_unit ?? null)) {
    payload.distance_unit = nextDistanceUnit;
  }
  if (
    state.modality &&
    isBodyweightModality(state.modality as ExerciseModality)
  ) {
    const nextPct = normalizeBodyweightPercentage(
      state.bodyweightPercentageText
    );
    const prevPct = normalizeBodyweightPercentage(
      initial.bodyweight_percentage
    );
    if (nextPct !== prevPct) {
      payload.bodyweight_percentage = nextPct;
    }
  }

  if (
    caloriesValue !== undefined &&
    caloriesValue !== initial.calories_per_hour
  ) {
    payload.calories_per_hour = caloriesValue;
  }

  // Description is COALESCEd server-side: empty string clears, null preserves.
  const trimmedDescription = state.description.trim();
  const initialDescription = (initial.description ?? '').trim();
  if (trimmedDescription !== initialDescription) {
    payload.description = trimmedDescription;
  }

  if (
    JSON.stringify(state.equipment) !== JSON.stringify(initial.equipment ?? [])
  ) {
    payload.equipment = state.equipment;
  }

  if (
    JSON.stringify(state.primaryMuscles) !==
    JSON.stringify(initial.primary_muscles ?? [])
  ) {
    payload.primary_muscles = state.primaryMuscles;
  }

  if (
    JSON.stringify(state.secondaryMuscles) !==
    JSON.stringify(initial.secondary_muscles ?? [])
  ) {
    payload.secondary_muscles = state.secondaryMuscles;
  }

  const stepsList = splitLines(state.instructions);
  if (
    JSON.stringify(stepsList) !== JSON.stringify(initial.instructions ?? [])
  ) {
    payload.instructions = stepsList;
  }

  if (state.level && state.level !== (initial.level ?? null)) {
    payload.level = state.level;
  }
  if (state.force && state.force !== (initial.force ?? null)) {
    payload.force = state.force;
  }
  if (state.mechanic && state.mechanic !== (initial.mechanic ?? null)) {
    payload.mechanic = state.mechanic;
  }

  return payload;
};

const EditExerciseMode: React.FC<EditExerciseModeProps> = ({
  navigation,
  params,
}) => {
  const { t } = useTranslation();
  const { exercise, returnKey } = params;
  const [state, setState] = useState<ExerciseFormState>(() =>
    formStateFromExercise(exercise)
  );
  const { updateExerciseAsync, isPending } = useUpdateExercise();
  const saveFlight = useSaveInFlight();
  const equipmentLink = useExerciseEquipmentLinkChoice(
    exercise.id,
    showLinkSaveError
  );

  const handleSave = async () => {
    const trimmedName = state.name.trim();
    if (!trimmedName) {
      Toast.show({
        type: 'error',
        text1: t('workout.missingName', { defaultValue: 'Missing name' }),
        text2: t('workout.exerciseNameRequired', {
          defaultValue: 'Please enter an exercise name.',
        }),
      });
      return;
    }

    const calories = validateAndParseCalories(state.caloriesPerHourText, t);
    if (!calories.ok) return;

    const payload = buildEditPayload(exercise, state, calories.value);

    if (Object.keys(payload).length === 0) {
      // Only the bar or machine may have changed.
      await equipmentLink.save(exercise.id);
      navigation.goBack();
      return;
    }

    try {
      const updated = await updateExerciseAsync({ id: exercise.id, payload });
      await equipmentLink.save(exercise.id);
      Toast.show({
        type: 'success',
        text1: t('workout.exerciseUpdated', {
          defaultValue: 'Exercise updated',
        }),
      });
      navigation.dispatch({
        ...CommonActions.setParams({ updatedItem: updated }),
        source: returnKey,
      });
      navigation.goBack();
    } catch {
      // Error toast handled in useUpdateExercise.
    }
  };

  return (
    <FormScreenChrome
      title={t('screens.editExercise', { defaultValue: 'Edit Exercise' })}
      saveLabel={t('common.save', { defaultValue: 'Save' })}
      savingLabel={t('common.saving', { defaultValue: 'Saving…' })}
      isSaving={isPending || saveFlight.busy}
      onSave={() => {
        void saveFlight.run(handleSave);
      }}
      onCancel={() => navigation.goBack()}
    >
      <ExerciseFormBody
        state={state}
        setState={setState}
        showCategory
        equipmentLink={equipmentLink}
      />
    </FormScreenChrome>
  );
};

const ExerciseFormScreen: React.FC<ExerciseFormScreenProps> = ({
  navigation,
  route,
}) => {
  if (route.params.mode === 'edit-exercise') {
    return <EditExerciseMode navigation={navigation} params={route.params} />;
  }
  return (
    <CreateExerciseMode
      navigation={navigation}
      duplicateOf={route.params.duplicateOf}
    />
  );
};

export default ExerciseFormScreen;

// Exposed for testing.
export {
  splitCsvList,
  joinCsvList,
  splitLines,
  joinLines,
  buildCreatePayload,
  buildEditPayload,
};
export type { ExerciseFormState, EditParams };
