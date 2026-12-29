import type React from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus } from 'lucide-react';
import { todayInZone } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';
import type { MealTypeDefinition } from '@/types/diary';
import type { Meal } from '@/types/meal';
import { MealPlannerAddDialog } from './MealPlannerAddDialog';

/** Plans a saved meal on a day of the dated meal planner. */
export const AddMealToPlanButton: React.FC<{ meal: Meal }> = ({ meal }) => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const mealTypes = useMealTypes();
  const [open, setOpen] = useState(false);
  const types: MealTypeDefinition[] = (mealTypes.data ?? [])
    .filter((type: MealTypeDefinition) => type.is_visible !== false)
    .sort(
      (a: MealTypeDefinition, b: MealTypeDefinition) =>
        a.sort_order - b.sort_order
    );
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={types.length === 0}
        onClick={() => setOpen(true)}
      >
        <CalendarPlus className="mr-2 h-4 w-4" aria-hidden="true" />
        {t('mealPlanner.addToPlan', 'Add to plan')}
      </Button>
      {open ? (
        <MealPlannerAddDialog
          day={todayInZone(timezone)}
          dayLabel=""
          mealTypes={types}
          fixedMeal={meal}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
};
