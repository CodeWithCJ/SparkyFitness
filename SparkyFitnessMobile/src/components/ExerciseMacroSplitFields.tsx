import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Text, View } from 'react-native';
import {
  EXERCISE_MACRO_SPLIT_PRESETS,
  exerciseMacroSplitPresetOf,
  isValidExerciseMacroSplit,
  MACRO_KEYS,
  type ExerciseMacroSplit,
  type ExerciseMacroSplitMode,
  type ExerciseMacroSplitPreset,
  type MacroKey,
} from '@workspace/shared';
import FormInput from './FormInput';
import SegmentedControl from './SegmentedControl';

interface ExerciseMacroSplitFieldsProps {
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
                'Added on top of your macro goals, in grams too. Your goals never go down.',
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
