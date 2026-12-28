import type React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { RECIPE_LIMITS } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { TagInput, type TagInputProps } from '@/components/ui/TagInput';
import {
  emptyStepDraft,
  type RecipeDraft,
  type RecipeStepDraft,
} from '@workspace/shared';

interface RecipeDetailsEditorProps {
  value: RecipeDraft;
  onChange: (next: RecipeDraft) => void;
  pendingTag: NonNullable<TagInputProps['pendingInput']>;
  /** Tags already used on the person's other meals, offered as suggestions. */
  tagSuggestions?: readonly string[];
}

/**
 * The recipe part of the saved-meal editor: times, tags, the source page and
 * the ordered steps. The ingredients stay the meal's own list above it.
 */
export const RecipeDetailsEditor: React.FC<RecipeDetailsEditorProps> = ({
  value,
  onChange,
  pendingTag,
  tagSuggestions = [],
}) => {
  const { t } = useTranslation();

  const updateStep = (index: number, patch: Partial<RecipeStepDraft>) => {
    onChange({
      ...value,
      steps: value.steps.map((step, i) =>
        i === index ? { ...step, ...patch } : step
      ),
    });
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= value.steps.length) return;
    const steps = [...value.steps];
    const [moved] = steps.splice(index, 1);
    if (!moved) return;
    steps.splice(target, 0, moved);
    onChange({ ...value, steps });
  };

  const removeStep = (index: number) => {
    onChange({ ...value, steps: value.steps.filter((_, i) => i !== index) });
  };

  const addStep = () => {
    // A new step continues the section of the step before it.
    const last = value.steps[value.steps.length - 1];
    onChange({
      ...value,
      steps: [...value.steps, emptyStepDraft(last?.section ?? '')],
    });
  };

  return (
    <div className="space-y-4 rounded-md border p-4">
      <div>
        <h3 className="font-semibold">
          {t('recipes.editor.title', 'Recipe (optional)')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t(
            'recipes.editor.description',
            'Add steps, times and tags to keep this meal as a recipe. Nutrition still comes from the ingredients above.'
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="recipePrepMinutes">
            {t('recipes.prepTime', 'Prep time (min)')}
          </Label>
          <Input
            id="recipePrepMinutes"
            inputMode="numeric"
            value={value.prepMinutes}
            onChange={(e) =>
              onChange({ ...value, prepMinutes: e.target.value })
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="recipeCookMinutes">
            {t('recipes.cookTime', 'Cook time (min)')}
          </Label>
          <Input
            id="recipeCookMinutes"
            inputMode="numeric"
            value={value.cookMinutes}
            onChange={(e) =>
              onChange({ ...value, cookMinutes: e.target.value })
            }
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="recipeTags">{t('recipes.tags', 'Tags')}</Label>
        <TagInput
          id="recipeTags"
          value={value.tags}
          pendingInput={pendingTag}
          onChange={(tags) => onChange({ ...value, tags })}
          suggestions={tagSuggestions}
          placeholder={t(
            'recipes.editor.tagsPlaceholder',
            'e.g., dinner, vegetarian, quick'
          )}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="recipeSourceUrl">
          {t('recipes.sourceUrl', 'Source link')}
        </Label>
        <Input
          id="recipeSourceUrl"
          type="url"
          inputMode="url"
          maxLength={RECIPE_LIMITS.sourceUrlMaxLength}
          placeholder="https://"
          value={value.sourceUrl}
          onChange={(e) => onChange({ ...value, sourceUrl: e.target.value })}
        />
      </div>

      <div className="space-y-3">
        <Label>{t('recipes.steps', 'Steps')}</Label>
        {value.steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('recipes.editor.noSteps', 'No steps yet.')}
          </p>
        ) : null}
        <ol className="space-y-3">
          {value.steps.map((step, index) => (
            <li key={step.key} className="space-y-2 rounded-md border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {t('recipes.stepNumber', {
                    number: index + 1,
                    defaultValue: `Step ${index + 1}`,
                  })}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={index === 0}
                    onClick={() => moveStep(index, -1)}
                    aria-label={t('recipes.editor.moveUp', 'Move step up')}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={index === value.steps.length - 1}
                    onClick={() => moveStep(index, 1)}
                    aria-label={t('recipes.editor.moveDown', 'Move step down')}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => removeStep(index)}
                    aria-label={t('recipes.editor.removeStep', 'Remove step')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <Textarea
                aria-label={t('recipes.stepNumber', {
                  number: index + 1,
                  defaultValue: `Step ${index + 1}`,
                })}
                value={step.text}
                maxLength={RECIPE_LIMITS.stepTextMaxLength}
                onChange={(e) => updateStep(index, { text: e.target.value })}
                placeholder={t(
                  'recipes.editor.stepPlaceholder',
                  'What to do in this step'
                )}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  aria-label={t('recipes.editor.section', 'Section')}
                  value={step.section}
                  maxLength={RECIPE_LIMITS.sectionMaxLength}
                  onChange={(e) =>
                    updateStep(index, { section: e.target.value })
                  }
                  placeholder={t(
                    'recipes.editor.sectionPlaceholder',
                    'Section (optional), e.g., Sauce'
                  )}
                />
                <Input
                  aria-label={t('recipes.editor.timer', 'Timer (min)')}
                  inputMode="decimal"
                  value={step.timerMinutes}
                  onChange={(e) =>
                    updateStep(index, { timerMinutes: e.target.value })
                  }
                  placeholder={t(
                    'recipes.editor.timerPlaceholder',
                    'Timer in minutes (optional)'
                  )}
                />
              </div>
            </li>
          ))}
        </ol>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addStep}
          disabled={value.steps.length >= RECIPE_LIMITS.maxSteps}
        >
          <Plus className="mr-1 h-4 w-4" />
          {t('recipes.editor.addStep', 'Add step')}
        </Button>
      </div>
    </div>
  );
};
