import { useTranslation } from 'react-i18next';
import { Linking, Text, TouchableOpacity, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  hasRecipeDetails,
  recipeTotalMinutes,
  type MealRecipeDetails,
  type RecipeStep,
} from '@workspace/shared';
import Icon from '../Icon';
import Button from '../ui/Button';
import { NoteMarkdown } from '../NoteMarkdown';
import RecipeScaler from './RecipeScaler';
import type { MealFood } from '../../types/meals';

interface RecipeDetailsCardProps {
  meal: Partial<MealRecipeDetails>;
  images?: readonly string[];
  /** With these, the card offers to scale the amounts to another yield. */
  foods?: readonly MealFood[];
  totalServings?: number;
  /** Shown as a Start cooking button when the recipe has steps. */
  onStartCooking?: () => void;
}

/** Steps grouped by consecutive section, keeping their overall numbering. */
function groupSteps(steps: readonly RecipeStep[]) {
  const groups: {
    section: string | null;
    steps: { step: RecipeStep; number: number }[];
  }[] = [];
  steps.forEach((step, index) => {
    const last = groups[groups.length - 1];
    if (last && last.section === step.section) {
      last.steps.push({ step, number: index + 1 });
    } else {
      groups.push({
        section: step.section,
        steps: [{ step, number: index + 1 }],
      });
    }
  });
  return groups;
}

/** The recipe part of a saved meal, read-only. Renders nothing for a plain meal. */
export default function RecipeDetailsCard({
  meal,
  images,
  foods,
  totalServings,
  onStartCooking,
}: RecipeDetailsCardProps) {
  const { t } = useTranslation();
  const [textMuted, accentColor] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
  ]) as [string, string];

  if (!hasRecipeDetails(meal)) return null;

  const total = recipeTotalMinutes(meal);
  const steps = meal.recipe_steps ?? [];
  const sourceUrl = meal.source_url;

  const timerText = (totalSeconds: number) => {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return seconds === 0
      ? t('recipes.view.timerMinutes', {
          defaultValue: '{{minutes}} min',
          minutes,
        })
      : t('recipes.view.timer', {
          defaultValue: '{{minutes}} min {{seconds}} s',
          minutes,
          seconds,
        });
  };

  return (
    <View className="bg-surface rounded-xl p-4 shadow-sm gap-3">
      <Text className="text-text-secondary text-sm">
        {t('recipes.title', { defaultValue: 'Recipe' })}
      </Text>

      {total !== null ? (
        <View className="flex-row flex-wrap items-center gap-3">
          <Icon name="clock" size={14} color={textMuted} />
          {meal.prep_minutes != null ? (
            <Text className="text-text-secondary text-sm">
              {t('recipes.view.prep', {
                defaultValue: 'Prep {{minutes}} min',
                minutes: meal.prep_minutes,
              })}
            </Text>
          ) : null}
          {meal.cook_minutes != null ? (
            <Text className="text-text-secondary text-sm">
              {t('recipes.view.cook', {
                defaultValue: 'Cook {{minutes}} min',
                minutes: meal.cook_minutes,
              })}
            </Text>
          ) : null}
          <Text className="text-text-primary text-sm font-semibold">
            {t('recipes.view.total', {
              defaultValue: 'Total {{minutes}} min',
              minutes: total,
            })}
          </Text>
        </View>
      ) : null}

      {meal.tags && meal.tags.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {meal.tags.map((tag) => (
            <View key={tag} className="bg-raised rounded-full px-2.5 py-1">
              <Text className="text-text-secondary text-xs">{tag}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {foods && foods.length > 0 ? (
        <RecipeScaler totalServings={totalServings ?? 1} foods={foods} />
      ) : null}

      {steps.length > 0 ? (
        <View className="gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-text-primary text-base font-semibold">
              {t('recipes.steps', { defaultValue: 'Steps' })}
            </Text>
            {onStartCooking ? (
              <Button
                variant="primary"
                onPress={onStartCooking}
                className="flex-row items-center gap-1.5 px-3 py-1.5"
              >
                {t('recipes.cook.start', { defaultValue: 'Start cooking' })}
              </Button>
            ) : null}
          </View>
          {groupSteps(steps).map((group, groupIndex) => (
            <View key={groupIndex} className="gap-2">
              {group.section ? (
                <Text className="text-text-secondary text-sm font-semibold">
                  {group.section}
                </Text>
              ) : null}
              {group.steps.map(({ step, number }) => (
                <View key={number} className="flex-row gap-3">
                  <View className="h-6 w-6 items-center justify-center rounded-full bg-raised">
                    <Text className="text-text-primary text-xs font-semibold">
                      {number}
                    </Text>
                  </View>
                  <View className="flex-1 gap-1">
                    <NoteMarkdown
                      text={step.text}
                      fontSize={14}
                      images={images}
                    />
                    {step.timer_seconds ? (
                      <View className="flex-row items-center gap-1">
                        <Icon name="timer" size={12} color={textMuted} />
                        <Text className="text-text-muted text-xs">
                          {timerText(step.timer_seconds)}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          ))}
        </View>
      ) : null}

      {sourceUrl ? (
        <TouchableOpacity
          className="min-h-11 flex-row items-center gap-1.5"
          accessibilityRole="link"
          onPress={() => {
            Linking.openURL(sourceUrl).catch(() => undefined);
          }}
        >
          <Icon name="globe" size={14} color={accentColor} />
          <Text className="text-accent-primary text-sm font-semibold">
            {t('recipes.view.openSource', {
              defaultValue: 'Open the original recipe',
            })}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
