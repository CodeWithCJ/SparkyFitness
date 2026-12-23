import type React from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChefHat, Clock, ExternalLink, Timer } from 'lucide-react';
import {
  hasRecipeDetails,
  recipeTotalMinutes,
  type RecipeStep,
} from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { MarkdownView } from '@/components/ui/MarkdownView';
import type { Meal } from '@/types/meal';
import { Button } from '@/components/ui/button';
import { RecipeScaler } from './RecipeScaler';
import { CookModeDialog } from './CookModeDialog';

interface RecipeDetailsViewProps {
  meal: Partial<Meal>;
  images?: readonly string[];
}

/** Steps grouped by consecutive section, keeping their overall numbering. */
function groupSteps(steps: readonly RecipeStep[]) {
  const groups: Array<{
    section: string | null;
    steps: Array<{ step: RecipeStep; number: number }>;
  }> = [];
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

function timerLabel(seconds: number): { minutes: number; seconds: number } {
  return { minutes: Math.floor(seconds / 60), seconds: seconds % 60 };
}

/** The recipe part of a saved meal, read-only. Renders nothing for a plain meal. */
export const RecipeDetailsView: React.FC<RecipeDetailsViewProps> = ({
  meal,
  images,
}) => {
  const { t } = useTranslation();
  const [cooking, setCooking] = useState(false);
  if (!hasRecipeDetails(meal)) return null;

  const timerText = (totalSeconds: number) => {
    const { minutes, seconds } = timerLabel(totalSeconds);
    return seconds === 0
      ? t('recipes.view.timerMinutes', {
          minutes,
          defaultValue: `${minutes} min`,
        })
      : t('recipes.view.timer', {
          minutes,
          seconds,
          defaultValue: `${minutes} min ${seconds} s`,
        });
  };
  const total = recipeTotalMinutes(meal);
  const steps = meal.recipe_steps ?? [];

  return (
    <div className="space-y-3">
      {total !== null ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <Clock className="h-4 w-4" aria-hidden="true" />
          {meal.prep_minutes != null ? (
            <span>
              {t('recipes.view.prep', {
                minutes: meal.prep_minutes,
                defaultValue: `Prep ${meal.prep_minutes} min`,
              })}
            </span>
          ) : null}
          {meal.cook_minutes != null ? (
            <span>
              {t('recipes.view.cook', {
                minutes: meal.cook_minutes,
                defaultValue: `Cook ${meal.cook_minutes} min`,
              })}
            </span>
          ) : null}
          <span className="font-medium text-foreground">
            {t('recipes.view.total', {
              minutes: total,
              defaultValue: `Total ${total} min`,
            })}
          </span>
        </div>
      ) : null}

      {meal.tags && meal.tags.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {meal.tags.map((tag) => (
            <Badge key={tag} variant="secondary">
              {tag}
            </Badge>
          ))}
        </div>
      ) : null}

      {meal.foods && meal.foods.length > 0 ? (
        <RecipeScaler
          totalServings={meal.total_servings ?? 1}
          foods={meal.foods}
        />
      ) : null}

      {steps.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-semibold">{t('recipes.steps', 'Steps')}</h4>
            <Button size="sm" onClick={() => setCooking(true)}>
              <ChefHat className="mr-1 h-4 w-4" aria-hidden="true" />
              {t('recipes.cook.start', 'Start cooking')}
            </Button>
          </div>
          {groupSteps(steps).map((group, groupIndex) => (
            <div key={groupIndex} className="space-y-2">
              {group.section ? (
                <h5 className="text-sm font-semibold text-muted-foreground">
                  {group.section}
                </h5>
              ) : null}
              <ol className="space-y-2">
                {group.steps.map(({ step, number }) => (
                  <li key={number} className="flex gap-3">
                    <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                      {number}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <MarkdownView images={images}>{step.text}</MarkdownView>
                      {step.timer_seconds ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Timer className="h-3 w-3" aria-hidden="true" />
                          {timerText(step.timer_seconds)}
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      ) : null}

      {cooking ? (
        <CookModeDialog
          open={cooking}
          onOpenChange={setCooking}
          meal={meal}
          images={images}
        />
      ) : null}

      {meal.source_url ? (
        <a
          href={meal.source_url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
        >
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
          {t('recipes.view.openSource', 'Open the original recipe')}
        </a>
      ) : null}
    </div>
  );
};
