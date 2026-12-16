import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Keyboard, Text, View } from 'react-native';
import {
  EXERCISE_MACRO_SPLIT_PRESETS,
  exerciseMacroSplitPresetOf,
  isValidExerciseMacroSplit,
  MACRO_KEYS,
  type ExerciseMacroSplit,
  type ExerciseMacroSplitInactiveReason,
  type ExerciseMacroSplitMode,
  type ExerciseMacroSplitPreset,
  type ExerciseMacroSplitStatus,
  type MacroKey,
} from '@workspace/shared';
import FormInput from './FormInput';
import SegmentedControl from './SegmentedControl';

/** Why exercise cannot raise the goal, in words. */
function inactiveMessage(
  t: TFunction,
  reason: ExerciseMacroSplitInactiveReason
): string {
  switch (reason) {
    case 'adaptive_activity_not_separate':
      return t(
        'calorieSettings.exerciseMacroSplit.statusAdaptiveActivityNotSeparate',
        {
          defaultValue:
            'Exercise isn\'t added to your calorie goal right now, so there is nothing to split. Turn on "Count activity calories separately" (Adaptive), or choose another goal calculation method.',
        }
      );
    case 'adaptive_needs_dynamic':
      return t(
        'calorieSettings.exerciseMacroSplit.statusAdaptiveNeedsDynamic',
        {
          defaultValue:
            'Exercise isn\'t added to your calorie goal right now, so there is nothing to split. An Adaptive goal already includes activity. Switch the mode to Dynamic and turn on "Count activity calories separately", or choose another goal calculation method.',
        }
      );
    case 'earn_back_zero':
      return t('calorieSettings.exerciseMacroSplit.statusEarnBackZero', {
        defaultValue:
          "Exercise isn't added to your calorie goal right now, so there is nothing to split. Your exercise earn-back is 0%. Set it above 0%.",
      });
    case 'mode_has_no_earn_back':
    default:
      return t('calorieSettings.exerciseMacroSplit.statusNoEarnBack', {
        defaultValue:
          "Exercise isn't added to your calorie goal right now, so there is nothing to split. Fixed and Adaptive goals don't add exercise calories. Switch the goal mode to Dynamic or Percentage.",
      });
  }
}

interface ExerciseMacroSplitFieldsProps {
  /** Whether exercise can raise the calorie goal with the saved settings. */
  status: ExerciseMacroSplitStatus;
  mode: ExerciseMacroSplitMode;
  split: readonly number[];
  onSave: (change: {
    mode: ExerciseMacroSplitMode;
    split?: ExerciseMacroSplit;
  }) => void;
}

const parse = (inputs: string[]): number[] =>
  inputs.map((input) => (input.trim() === '' ? Number.NaN : Number(input)));

/** How calories earned back from exercise are split across the macros. */
const ExerciseMacroSplitFields: React.FC<ExerciseMacroSplitFieldsProps> = ({
  status,
  mode,
  split,
  onSave,
}) => {
  const { t } = useTranslation();
  const [inputs, setInputs] = useState(() => split.map(String));
  // Re-sync when the saved split changes, during render so the fields show it
  // at once.
  const savedKey = split.join();
  const [syncedKey, setSyncedKey] = useState(savedKey);
  if (syncedKey !== savedKey) {
    setSyncedKey(savedKey);
    setInputs(split.map(String));
  }

  const typed = parse(inputs);
  const valid = isValidExerciseMacroSplit(typed);
  const total = typed.reduce((sum, part) => sum + (part || 0), 0);

  const macroLabels: Record<MacroKey, string> = {
    protein: t('calorieSettings.exerciseMacroSplit.protein', {
      defaultValue: 'Protein %',
    }),
    carbs: t('calorieSettings.exerciseMacroSplit.carbs', {
      defaultValue: 'Carbs %',
    }),
    fat: t('calorieSettings.exerciseMacroSplit.fat', {
      defaultValue: 'Fat %',
    }),
  };

  const saveTyped = () => {
    if (valid && typed.join() !== savedKey) {
      onSave({ mode: 'custom', split: [typed[0], typed[1], typed[2]] });
    }
  };

  // Android's back button hides the keyboard without blurring the field, so a
  // valid split typed and left that way would never be saved.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', saveTyped);
    return () => subscription.remove();
  });

  return (
    <View className="mt-3 gap-3">
      <Text className="text-sm font-semibold text-text-primary">
        {t('calorieSettings.exerciseMacroSplit.title', {
          defaultValue: 'Split extra calories',
        })}
      </Text>
      {status.active ? (
        <Text
          className="text-sm text-text-secondary"
          testID="exercise-macro-split-status"
        >
          {t('calorieSettings.exerciseMacroSplit.statusActive', {
            defaultValue:
              'Active: exercise calories added to your goal are split as set below.',
          })}
        </Text>
      ) : (
        <View className="bg-bg-warning rounded-xl p-3">
          <Text
            className="text-sm text-text-warning"
            testID="exercise-macro-split-status"
          >
            {inactiveMessage(t, status.reason)}
          </Text>
        </View>
      )}
      <SegmentedControl<ExerciseMacroSplitMode>
        segments={[
          {
            key: 'goal',
            label: t('calorieSettings.exerciseMacroSplit.modeGoal', {
              defaultValue: 'Same as my goals',
            }),
          },
          {
            key: 'custom',
            label: t('calorieSettings.exerciseMacroSplit.modeCustom', {
              defaultValue: 'Custom split',
            }),
          },
        ]}
        activeKey={mode}
        onSelect={(next) => {
          if (next !== mode) onSave({ mode: next });
        }}
      />
      {mode === 'custom' && (
        <View className="gap-3">
          <Text className="text-sm text-text-secondary">
            {t('calorieSettings.exerciseMacroSplit.hint', {
              defaultValue:
                'Each box is a percent of the extra calories, not grams. Added on top of your macro goals, in grams too. Your goals never go down.',
            })}
          </Text>
          <SegmentedControl<ExerciseMacroSplitPreset | 'none'>
            segments={[
              {
                key: 'allCarbs',
                label: t('calorieSettings.exerciseMacroSplit.presetAllCarbs', {
                  defaultValue: 'All carbs',
                }),
              },
              {
                key: 'carbsAndFat',
                label: t('calorieSettings.exerciseMacroSplit.presetCarbsFat', {
                  defaultValue: 'Carbs + fat',
                }),
              },
            ]}
            activeKey={exerciseMacroSplitPresetOf(typed) ?? 'none'}
            onSelect={(preset) => {
              if (preset === 'none') return;
              const next = EXERCISE_MACRO_SPLIT_PRESETS[preset];
              setInputs(next.map(String));
              onSave({ mode: 'custom', split: next });
            }}
          />
          <View className="flex-row gap-2">
            {MACRO_KEYS.map((macro, index) => (
              <View key={macro} className="flex-1">
                <Text className="text-xs text-text-secondary mb-1">
                  {macroLabels[macro]}
                </Text>
                <FormInput
                  value={inputs[index]}
                  onChangeText={(text) =>
                    setInputs((current) =>
                      current.map((part, i) => (i === index ? text : part))
                    )
                  }
                  onBlur={saveTyped}
                  keyboardType="number-pad"
                  maxLength={3}
                  returnKeyType="done"
                  accessibilityLabel={macroLabels[macro]}
                />
              </View>
            ))}
          </View>
          <Text
            className={
              valid ? 'text-sm text-text-secondary' : 'text-sm text-text-danger'
            }
          >
            {valid
              ? t('calorieSettings.exerciseMacroSplit.total', {
                  defaultValue: 'Total: {{total}}%',
                  total,
                })
              : t('calorieSettings.exerciseMacroSplit.totalInvalid', {
                  defaultValue:
                    'Total: {{total}}%. Use whole numbers that add up to 100.',
                  total,
                })}
          </Text>
        </View>
      )}
    </View>
  );
};

export default ExerciseMacroSplitFields;
