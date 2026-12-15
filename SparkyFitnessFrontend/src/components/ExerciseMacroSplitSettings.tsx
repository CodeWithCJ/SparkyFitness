import { useTranslation } from 'react-i18next';
import {
  EXERCISE_MACRO_SPLIT_PRESETS,
  exerciseMacroSplitPresetOf,
  isValidExerciseMacroSplit,
  MACRO_KCAL_PER_GRAM,
  MACRO_KEYS,
  type ExerciseMacroSplitMode,
  type ExerciseMacroSplitPreset,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { parseExerciseMacroSplit } from '@/utils/exerciseMacroSplit';

const EXAMPLE_KCAL = 200;

const PRESETS: {
  id: ExerciseMacroSplitPreset;
  key: string;
  label: string;
}[] = [
  {
    id: 'allCarbs',
    key: 'calculationSettings.exerciseMacroSplitPresetAllCarbs',
    label: 'All carbs',
  },
  {
    id: 'carbsAndFat',
    key: 'calculationSettings.exerciseMacroSplitPresetCarbsFat',
    label: 'Carbs + fat',
  },
];

const MACRO_LABELS = {
  protein: {
    key: 'calculationSettings.exerciseMacroSplitProtein',
    label: 'Protein %',
    name: { key: 'nutrition.protein', label: 'Protein' },
  },
  carbs: {
    key: 'calculationSettings.exerciseMacroSplitCarbs',
    label: 'Carbs %',
    name: { key: 'nutrition.carbs', label: 'Carbs' },
  },
  fat: {
    key: 'calculationSettings.exerciseMacroSplitFat',
    label: 'Fat %',
    name: { key: 'nutrition.fat', label: 'Fat' },
  },
} as const;

interface ExerciseMacroSplitSettingsProps {
  mode: ExerciseMacroSplitMode;
  onModeChange: (mode: ExerciseMacroSplitMode) => void;
  /** Protein, carbs and fat percentages as typed. */
  inputs: string[];
  onInputsChange: (inputs: string[]) => void;
}

export const ExerciseMacroSplitSettings = ({
  mode,
  onModeChange,
  inputs,
  onInputsChange,
}: ExerciseMacroSplitSettingsProps) => {
  const { t } = useTranslation();
  const split = parseExerciseMacroSplit(inputs);
  const valid = isValidExerciseMacroSplit(split);
  const total = split.reduce((sum, part) => sum + (part || 0), 0);
  const preset = exerciseMacroSplitPresetOf(split);
  const exampleParts = MACRO_KEYS.map((macro, index) => ({
    macro,
    grams:
      Math.round(
        ((EXAMPLE_KCAL * (split[index] ?? 0)) /
          100 /
          MACRO_KCAL_PER_GRAM[macro]) *
          10
      ) / 10,
  }))
    .filter((part) => part.grams > 0)
    .map(
      (part) =>
        `${part.grams} g ${t(
          MACRO_LABELS[part.macro].name.key,
          MACRO_LABELS[part.macro].name.label
        )}`
    )
    .join(', ');

  return (
    <div className="space-y-3 border-l-2 border-border pl-3">
      <p className="text-sm font-medium" id="exercise-macro-split-title">
        {t(
          'calculationSettings.exerciseMacroSplitTitle',
          'Split extra calories'
        )}
      </p>
      <RadioGroup
        value={mode}
        onValueChange={(value) =>
          onModeChange(value === 'custom' ? 'custom' : 'goal')
        }
        aria-labelledby="exercise-macro-split-title"
      >
        <div className="flex items-center gap-2">
          <RadioGroupItem value="goal" id="exercise-split-goal" />
          <Label htmlFor="exercise-split-goal">
            {t(
              'calculationSettings.exerciseMacroSplitModeGoal',
              'Same as my goals'
            )}
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem value="custom" id="exercise-split-custom" />
          <Label htmlFor="exercise-split-custom">
            {t(
              'calculationSettings.exerciseMacroSplitModeCustom',
              'Custom split'
            )}
          </Label>
        </div>
      </RadioGroup>

      {mode === 'custom' && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t(
              'calculationSettings.exerciseMacroSplitHint',
              'Added on top of your macro goals, in grams too. Your goals never go down.'
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((option) => (
              <Button
                key={option.id}
                type="button"
                size="sm"
                variant={preset === option.id ? 'default' : 'outline'}
                aria-pressed={preset === option.id}
                onClick={() =>
                  onInputsChange(
                    EXERCISE_MACRO_SPLIT_PRESETS[option.id].map(String)
                  )
                }
              >
                {t(option.key, option.label)}
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {MACRO_KEYS.map((macro, index) => (
              <div key={macro} className="space-y-1">
                <Label htmlFor={`exercise-split-${macro}`}>
                  {t(MACRO_LABELS[macro].key, MACRO_LABELS[macro].label)}
                </Label>
                <Input
                  id={`exercise-split-${macro}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  value={inputs[index] ?? ''}
                  onChange={(event) =>
                    onInputsChange(
                      inputs.map((part, i) =>
                        i === index ? event.target.value : part
                      )
                    )
                  }
                />
              </div>
            ))}
          </div>
          <p
            className={
              valid
                ? 'text-sm text-muted-foreground'
                : 'text-sm text-destructive'
            }
            role={valid ? undefined : 'alert'}
          >
            {valid
              ? t(
                  'calculationSettings.exerciseMacroSplitTotal',
                  'Total: {{total}}%',
                  { total }
                )
              : t(
                  'calculationSettings.exerciseMacroSplitTotalInvalid',
                  'Total: {{total}}%. Use whole numbers that add up to 100.',
                  { total }
                )}
          </p>
          {valid && (
            <p className="text-sm text-muted-foreground">
              {t(
                'calculationSettings.exerciseMacroSplitExample',
                '{{energy}} kcal from exercise adds {{parts}}.',
                { energy: EXAMPLE_KCAL, parts: exampleParts }
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
