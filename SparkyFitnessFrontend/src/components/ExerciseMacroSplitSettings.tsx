import { useTranslation } from 'react-i18next';
import {
  EXERCISE_MACRO_SPLIT_PRESETS,
  exerciseMacroSplitPresetOf,
  isValidExerciseMacroSplit,
  MACRO_KCAL_PER_GRAM,
  MACRO_KEYS,
  type ExerciseMacroSplitInactiveReason,
  type ExerciseMacroSplitMode,
  type ExerciseMacroSplitPreset,
  type ExerciseMacroSplitStatus,
} from '@workspace/shared';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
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
    label: 'Protein (% of extra calories)',
    name: { key: 'nutrition.protein', label: 'Protein' },
  },
  carbs: {
    key: 'calculationSettings.exerciseMacroSplitCarbs',
    label: 'Carbs (% of extra calories)',
    name: { key: 'nutrition.carbs', label: 'Carbs' },
  },
  fat: {
    key: 'calculationSettings.exerciseMacroSplitFat',
    label: 'Fat (% of extra calories)',
    name: { key: 'nutrition.fat', label: 'Fat' },
  },
} as const;

const INACTIVE_MESSAGES: Record<
  ExerciseMacroSplitInactiveReason,
  { key: string; label: string }
> = {
  adaptive_activity_not_separate: {
    key: 'calculationSettings.exerciseMacroSplitStatusAdaptiveActivityNotSeparate',
    label:
      'Exercise isn\'t added to your calorie goal right now, so there is nothing to split. Turn on "Count activity calories separately" (Adaptive), or choose another goal calculation method.',
  },
  adaptive_needs_dynamic: {
    key: 'calculationSettings.exerciseMacroSplitStatusAdaptiveNeedsDynamic',
    label:
      'Exercise isn\'t added to your calorie goal right now, so there is nothing to split. An Adaptive goal already includes activity. Switch the mode to Dynamic and turn on "Count activity calories separately", or choose another goal calculation method.',
  },
  earn_back_zero: {
    key: 'calculationSettings.exerciseMacroSplitStatusEarnBackZero',
    label:
      "Exercise isn't added to your calorie goal right now, so there is nothing to split. Your exercise earn-back is 0%. Set it above 0%.",
  },
  mode_has_no_earn_back: {
    key: 'calculationSettings.exerciseMacroSplitStatusNoEarnBack',
    label:
      "Exercise isn't added to your calorie goal right now, so there is nothing to split. Fixed and Adaptive goals don't add exercise calories. Switch the goal mode to Dynamic or Percentage.",
  },
};

interface ExerciseMacroSplitSettingsProps {
  /** Whether exercise can raise the calorie goal with the settings on screen. */
  status: ExerciseMacroSplitStatus;
  mode: ExerciseMacroSplitMode;
  onModeChange: (mode: ExerciseMacroSplitMode) => void;
  /** Protein, carbs and fat percentages as typed. */
  inputs: string[];
  onInputsChange: (inputs: string[]) => void;
}

export const ExerciseMacroSplitSettings = ({
  status,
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
      {status.active ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="exercise-macro-split-status"
        >
          {t(
            'calculationSettings.exerciseMacroSplitStatusActive',
            'Active: exercise calories added to your goal are split as set below.'
          )}
        </p>
      ) : (
        <p
          className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-sm text-amber-700 dark:text-amber-400"
          role="status"
          data-testid="exercise-macro-split-status"
        >
          {t(
            INACTIVE_MESSAGES[status.reason].key,
            INACTIVE_MESSAGES[status.reason].label
          )}
        </p>
      )}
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
              'calculationSettings.exerciseMacroSplitModeGoalSame',
              'Same proportions as my goals'
            )}
          </Label>
        </div>
        <p
          className="pl-6 text-sm text-muted-foreground"
          data-testid="exercise-macro-split-same-hint"
        >
          {t(
            'calculationSettings.exerciseMacroSplitModeGoalSameHint',
            'Percentage goals grow in the same proportions. Gram goals stay fixed. Use Custom split to grow them.'
          )}
        </p>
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

      <Collapsible>
        <CollapsibleTrigger className="flex items-center gap-1 text-sm text-muted-foreground">
          {t(
            'calculationSettings.exerciseMacroSplitHowTitle',
            'How this works'
          )}
          <ChevronDown className="h-4 w-4" />
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-1 text-sm text-muted-foreground">
          <p>
            {t(
              'calculationSettings.exerciseMacroSplitHowStep1',
              '1. The Calorie goal card above decides whether a workout raises your calorie goal at all. Fixed and Adaptive goals never add exercise calories, so there is nothing to split.'
            )}
          </p>
          <p>
            {t(
              'calculationSettings.exerciseMacroSplitHowStep2',
              '2. "Adjust macro goals with exercise calories" decides whether your macro goals may grow when the calorie goal grows. Off means they never change.'
            )}
          </p>
          <p>
            {t(
              'calculationSettings.exerciseMacroSplitHowStep3',
              '3. "Same proportions as my goals" or "Custom split" decides where the extra goes. Percentage goals grow in the same proportions; gram goals only grow with Custom split.'
            )}
          </p>
          <p>
            {t(
              'calculationSettings.exerciseMacroSplitHowExample',
              'Example: a workout adds 200 kcal. All carbs gives +50 g carbs. A 50/50 split of carbs and fat gives +25 g carbs and +11.1 g fat. Carbs have 4 kcal per gram and fat has 9.'
            )}
          </p>
        </CollapsibleContent>
      </Collapsible>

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
              )}{' '}
              {t(
                'calculationSettings.exerciseMacroSplitGramsNote',
                'Percentages are shares of the extra calories, so equal shares give different grams (protein and carbs 4 kcal per gram, fat 9).'
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
