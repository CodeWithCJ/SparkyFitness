import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  RECIPE_LIMITS,
  emptyStepDraft,
  normalizeRecipeTags,
  type RecipeDraft,
  type RecipeStepDraft,
} from '@workspace/shared';
import FormInput from '../FormInput';
import Icon from '../Icon';
import Button from '../ui/Button';

// The meal owns the raw input too, so hiding the fields cannot lose a
// partially typed tag. Only the normalized tags go into the save payload.
export interface MobileRecipeDraft extends RecipeDraft {
  tagInput?: string;
}

interface RecipeDetailsFieldsProps {
  value: MobileRecipeDraft;
  onChange: (next: MobileRecipeDraft) => void;
}

/** Tags as one comma-separated line, the way a phone keyboard types them. */
function tagsText(tags: readonly string[]): string {
  return tags.join(', ');
}

/**
 * The recipe part of the saved-meal form: times, tags, the source page and the
 * ordered steps. The ingredients stay the meal's own list above it.
 */
export default function RecipeDetailsFields({
  value,
  onChange,
}: RecipeDetailsFieldsProps) {
  const { t } = useTranslation();
  const [textMuted, accentColor] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
  ]) as [string, string];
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
    const last = value.steps[value.steps.length - 1];
    onChange({
      ...value,
      steps: [...value.steps, emptyStepDraft(last?.section ?? '')],
    });
  };

  const commitTags = () => {
    if (value.tagInput !== undefined)
      onChange({ ...value, tagInput: undefined });
  };

  return (
    <View className="bg-surface rounded-xl p-4 shadow-sm gap-3">
      <View className="gap-1">
        <Text className="text-text-primary text-base font-semibold">
          {t('recipes.editor.title', { defaultValue: 'Recipe (optional)' })}
        </Text>
        <Text className="text-text-muted text-sm">
          {t('recipes.editor.description', {
            defaultValue:
              'Add steps, times and tags to keep this meal as a recipe. Nutrition still comes from the ingredients above.',
          })}
        </Text>
      </View>

      <View className="flex-row gap-3">
        <View className="flex-1 gap-1.5">
          <Text className="text-text-secondary text-sm font-medium">
            {t('recipes.prepTime', { defaultValue: 'Prep time (min)' })}
          </Text>
          <FormInput
            keyboardType="number-pad"
            value={value.prepMinutes}
            onChangeText={(prepMinutes) => onChange({ ...value, prepMinutes })}
            accessibilityLabel={t('recipes.prepTime', {
              defaultValue: 'Prep time (min)',
            })}
          />
        </View>
        <View className="flex-1 gap-1.5">
          <Text className="text-text-secondary text-sm font-medium">
            {t('recipes.cookTime', { defaultValue: 'Cook time (min)' })}
          </Text>
          <FormInput
            keyboardType="number-pad"
            value={value.cookMinutes}
            onChangeText={(cookMinutes) => onChange({ ...value, cookMinutes })}
            accessibilityLabel={t('recipes.cookTime', {
              defaultValue: 'Cook time (min)',
            })}
          />
        </View>
      </View>

      <View className="gap-1.5">
        <Text className="text-text-secondary text-sm font-medium">
          {t('recipes.tags', { defaultValue: 'Tags' })}
        </Text>
        <FormInput
          value={value.tagInput ?? tagsText(value.tags)}
          onChangeText={(tagInput) =>
            onChange({
              ...value,
              tagInput,
              tags: normalizeRecipeTags(tagInput.split(',')),
            })
          }
          onBlur={commitTags}
          onSubmitEditing={commitTags}
          autoCapitalize="none"
          placeholder={t('recipes.editor.tagsPlaceholder', {
            defaultValue: 'e.g., dinner, vegetarian, quick',
          })}
          accessibilityLabel={t('recipes.tags', { defaultValue: 'Tags' })}
        />
      </View>

      <View className="gap-1.5">
        <Text className="text-text-secondary text-sm font-medium">
          {t('recipes.sourceUrl', { defaultValue: 'Source link' })}
        </Text>
        <FormInput
          value={value.sourceUrl}
          onChangeText={(sourceUrl) => onChange({ ...value, sourceUrl })}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={RECIPE_LIMITS.sourceUrlMaxLength}
          placeholder="https://"
          accessibilityLabel={t('recipes.sourceUrl', {
            defaultValue: 'Source link',
          })}
        />
      </View>

      <View className="gap-2">
        <Text className="text-text-secondary text-sm font-medium">
          {t('recipes.steps', { defaultValue: 'Steps' })}
        </Text>
        {value.steps.length === 0 ? (
          <Text className="text-text-muted text-sm">
            {t('recipes.editor.noSteps', { defaultValue: 'No steps yet.' })}
          </Text>
        ) : null}
        {value.steps.map((step, index) => {
          const stepLabel = t('recipes.stepNumber', {
            defaultValue: 'Step {{number}}',
            number: index + 1,
          });
          return (
            <View
              key={step.key}
              className="gap-2 rounded-lg border border-border-subtle p-3"
            >
              <View className="flex-row items-center justify-between">
                <Text className="text-text-primary text-sm font-semibold">
                  {stepLabel}
                </Text>
                <View className="flex-row items-center">
                  <TouchableOpacity
                    className="h-11 w-11 items-center justify-center"
                    disabled={index === 0}
                    onPress={() => moveStep(index, -1)}
                    accessibilityRole="button"
                    accessibilityLabel={t('recipes.editor.moveUp', {
                      defaultValue: 'Move step up',
                    })}
                  >
                    <Icon
                      name="chevron-up"
                      size={18}
                      color={index === 0 ? textMuted : accentColor}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    className="h-11 w-11 items-center justify-center"
                    disabled={index === value.steps.length - 1}
                    onPress={() => moveStep(index, 1)}
                    accessibilityRole="button"
                    accessibilityLabel={t('recipes.editor.moveDown', {
                      defaultValue: 'Move step down',
                    })}
                  >
                    <Icon
                      name="chevron-down"
                      size={18}
                      color={
                        index === value.steps.length - 1
                          ? textMuted
                          : accentColor
                      }
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    className="h-11 w-11 items-center justify-center"
                    onPress={() => removeStep(index)}
                    accessibilityRole="button"
                    accessibilityLabel={t('recipes.editor.removeStep', {
                      defaultValue: 'Remove step',
                    })}
                  >
                    <Icon name="trash" size={18} color={textMuted} />
                  </TouchableOpacity>
                </View>
              </View>
              <FormInput
                multiline
                value={step.text}
                onChangeText={(text) => updateStep(index, { text })}
                maxLength={RECIPE_LIMITS.stepTextMaxLength}
                placeholder={t('recipes.editor.stepPlaceholder', {
                  defaultValue: 'What to do in this step',
                })}
                accessibilityLabel={stepLabel}
              />
              <View className="flex-row gap-2">
                <FormInput
                  className="flex-1"
                  value={step.section}
                  onChangeText={(section) => updateStep(index, { section })}
                  maxLength={RECIPE_LIMITS.sectionMaxLength}
                  placeholder={t('recipes.editor.sectionShortPlaceholder', {
                    defaultValue: 'Section (optional)',
                  })}
                  accessibilityLabel={t('recipes.editor.section', {
                    defaultValue: 'Section',
                  })}
                />
                <FormInput
                  className="flex-1"
                  keyboardType="decimal-pad"
                  value={step.timerMinutes}
                  onChangeText={(timerMinutes) =>
                    updateStep(index, { timerMinutes })
                  }
                  placeholder={t('recipes.editor.timer', {
                    defaultValue: 'Timer (min)',
                  })}
                  accessibilityLabel={t('recipes.editor.timer', {
                    defaultValue: 'Timer (min)',
                  })}
                />
              </View>
            </View>
          );
        })}
        <Button
          variant="ghost"
          onPress={addStep}
          disabled={value.steps.length >= RECIPE_LIMITS.maxSteps}
          className="min-h-11 flex-row items-center gap-1.5 self-start rounded-xl px-3 py-2"
          accessibilityLabel={t('recipes.editor.addStep', {
            defaultValue: 'Add step',
          })}
        >
          <Icon name="add" size={16} color={accentColor} />
          <Text className="text-accent-primary text-sm font-semibold">
            {t('recipes.editor.addStep', { defaultValue: 'Add step' })}
          </Text>
        </Button>
      </View>
    </View>
  );
}
