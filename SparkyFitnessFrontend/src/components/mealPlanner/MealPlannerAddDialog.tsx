import type React from 'react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MEAL_PLANNER_LIMITS,
  type CreateMealPlannerEntryBody,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import FoodUnitSelector from '@/components/FoodUnitSelector';
import FoodSearchDialog from '@/components/FoodSearch/FoodSearchDialog';
import MealUnitSelector from '@/pages/Foods/MealUnitSelector';
import { useMealPlannerMutations } from '@/hooks/Foods/useMealPlanner';
import type { MealTypeDefinition } from '@/types/diary';
import type { Food, FoodVariant } from '@/types/food';
import type { Meal } from '@/types/meal';

interface MealPlannerAddDialogProps {
  day: string;
  dayLabel: string;
  mealTypes: MealTypeDefinition[];
  /**
   * Add to plan from a recipe: the meal is fixed and the day can be changed,
   * so the dialog asks for a day and meal type, then the amount.
   */
  fixedMeal?: Meal;
  onClose: () => void;
}

/**
 * Adds one line to a planned day: a meal type, then a recipe or food (with
 * its amount) or a short note.
 */
export const MealPlannerAddDialog: React.FC<MealPlannerAddDialogProps> = ({
  day: initialDay,
  dayLabel,
  mealTypes,
  fixedMeal,
  onClose,
}) => {
  const { t } = useTranslation();
  const { add } = useMealPlannerMutations();
  const [mealTypeId, setMealTypeId] = useState(mealTypes[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [food, setFood] = useState<Food | null>(null);
  const [meal, setMeal] = useState<Meal | null>(null);
  const [day, setDay] = useState(initialDay);

  const done = { onSuccess: onClose };
  const ready = !!mealTypeId;
  // The amount selector closes itself as soon as it hands over its choice. The
  // choice is kept until the write succeeds, so a failed write loses nothing.
  const submitting = useRef(false);
  const submit = (body: CreateMealPlannerEntryBody) => {
    // A second press while the first write is pending must not add a second line.
    if (submitting.current) return;
    submitting.current = true;
    add.mutate(body, {
      onSuccess: onClose,
      onSettled: () => {
        submitting.current = false;
      },
    });
  };

  return (
    <>
      <Dialog
        open={!searchOpen && !food && !meal}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {fixedMeal
                ? t('mealPlanner.addMealToPlan', {
                    name: fixedMeal.name,
                    defaultValue: 'Plan {{name}}',
                  })
                : t('mealPlanner.addTo', {
                    day: dayLabel,
                    defaultValue: 'Add to {{day}}',
                  })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'mealPlanner.addDescription',
                'Planned meals are not logged until you log them.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {fixedMeal ? (
              <div className="space-y-1">
                <Label htmlFor="plannerDay">
                  {t('mealPlanner.day', 'Day')}
                </Label>
                <Input
                  id="plannerDay"
                  type="date"
                  value={day}
                  onChange={(e) => {
                    if (e.target.value) setDay(e.target.value);
                  }}
                />
              </div>
            ) : null}
            <div className="space-y-1">
              <Label htmlFor="plannerMealType">
                {t('mealPlanner.mealType', 'Meal')}
              </Label>
              <Select value={mealTypeId} onValueChange={setMealTypeId}>
                <SelectTrigger id="plannerMealType">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {mealTypes.map((type) => (
                    <SelectItem key={type.id} value={type.id}>
                      {type.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {fixedMeal ? (
              <Button
                className="w-full"
                disabled={!ready}
                onClick={() => setMeal(fixedMeal)}
              >
                {t('mealPlanner.chooseAmount', 'Choose the amount')}
              </Button>
            ) : (
              <>
                <Button
                  className="w-full"
                  disabled={!ready}
                  onClick={() => setSearchOpen(true)}
                >
                  {t('mealPlanner.pickFood', 'Choose a recipe or food')}
                </Button>
                <div className="space-y-1">
                  <Label htmlFor="plannerNote">
                    {t('mealPlanner.orNote', 'Or add a note')}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="plannerNote"
                      value={note}
                      maxLength={MEAL_PLANNER_LIMITS.noteMaxLength}
                      placeholder={t(
                        'mealPlanner.notePlaceholder',
                        'e.g. Eating out'
                      )}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={!ready || !note.trim() || add.isPending}
                      onClick={() =>
                        add.mutate(
                          {
                            kind: 'note',
                            plan_date: day,
                            meal_type_id: mealTypeId,
                            note: note.trim(),
                          },
                          done
                        )
                      }
                    >
                      {t('mealPlanner.addNote', 'Add note')}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              {t('common.cancel', 'Cancel')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <FoodSearchDialog
        open={searchOpen}
        onOpenChange={(open) => {
          if (!open) setSearchOpen(false);
        }}
        title={t('mealPlanner.pickFood', 'Choose a recipe or food')}
        onFoodSelect={(item, type) => {
          setSearchOpen(false);
          if (type === 'meal') setMeal(item as Meal);
          else setFood(item as Food);
        }}
      />
      {meal ? (
        <MealUnitSelector
          meal={meal}
          open
          onOpenChange={(open) => {
            if (!open && !submitting.current) setMeal(null);
          }}
          confirmLabel={t('mealPlanner.addToPlan', 'Add to plan')}
          onSelect={(picked, quantity, unit) => {
            if (!picked.id) return;
            submit({
              kind: 'meal',
              plan_date: day,
              meal_type_id: mealTypeId,
              meal_id: picked.id,
              quantity,
              unit,
            });
          }}
        />
      ) : null}
      {food ? (
        <FoodUnitSelector
          food={food}
          open
          onOpenChange={(open) => {
            if (!open && !submitting.current) setFood(null);
          }}
          onSelect={(
            picked: Food,
            quantity: number,
            unit: string,
            variant: FoodVariant
          ) => {
            if (!picked.id || !variant.id) return;
            submit({
              kind: 'food',
              plan_date: day,
              meal_type_id: mealTypeId,
              food_id: picked.id,
              variant_id: variant.id,
              quantity,
              unit,
            });
          }}
        />
      ) : null}
    </>
  );
};
