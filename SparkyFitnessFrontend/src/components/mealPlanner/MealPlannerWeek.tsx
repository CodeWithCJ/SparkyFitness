import type React from 'react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import {
  addDays,
  plannedNutritionByDay,
  plannerDays,
  todayInZone,
  weekStartOf,
  type MealPlannerEntry,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';
import { useDailyGoalsRange } from '@/hooks/Goals/useGoals';
import { useMealPlanTemplates } from '@/hooks/Foods/useMealplanTemplate';
import {
  useMealPlanner,
  useMealPlannerMutations,
} from '@/hooks/Foods/useMealPlanner';
import type { MealTypeDefinition } from '@/types/diary';
import { MealPlannerAddDialog } from './MealPlannerAddDialog';

/**
 * The dated meal planner: one week at a time, any week, with each day's
 * meals, foods and notes by meal type, the planned energy against the day's
 * goal, and logging, copying, filling and shopping from the week.
 */
export const MealPlannerWeek: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { timezone, firstDayOfWeek, energyUnit, convertEnergy } =
    usePreferences();
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  const today = todayInZone(timezone);
  const [weekStart, setWeekStart] = useState(() =>
    weekStartOf(today, firstDayOfWeek)
  );
  const weekEnd = addDays(weekStart, 6);
  const days = useMemo(
    () => plannerDays(weekStart, weekEnd),
    [weekStart, weekEnd]
  );
  const planner = useMealPlanner(weekStart, weekEnd, !!activeUserId);
  const goals = useDailyGoalsRange(weekStart, weekEnd, !!activeUserId, true);
  const mealTypes = useMealTypes();
  const templates = useMealPlanTemplates(activeUserId);
  const { remove, log, logDay, copy, fill, shop } = useMealPlannerMutations();
  const [addFor, setAddFor] = useState<string | null>(null);
  const [fillTemplate, setFillTemplate] = useState<string>('');

  const entries = planner.data?.entries ?? [];
  const totals = plannedNutritionByDay(entries);
  const visibleTypes: MealTypeDefinition[] = (mealTypes.data ?? [])
    .filter((type: MealTypeDefinition) => type.is_visible !== false)
    .sort(
      (a: MealTypeDefinition, b: MealTypeDefinition) =>
        a.sort_order - b.sort_order
    );
  const dayLabel = new Intl.DateTimeFormat(i18n.language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const labelOf = (day: string) =>
    dayLabel.format(new Date(`${day}T00:00:00Z`));
  const energy = (kcal: number) =>
    Math.round(convertEnergy(kcal, 'kcal', energyUnit));
  const energyUnitText =
    energyUnit === 'kcal'
      ? t('common.kcalUnit', 'kcal')
      : t('common.kJUnit', 'kJ');

  const entryText = (entry: MealPlannerEntry) => {
    if (entry.kind === 'note') return entry.note ?? '';
    const name =
      entry.name ?? t('mealPlanner.unavailable', 'No longer available');
    if (entry.quantity == null) return name;
    return `${name} · ${entry.quantity} ${entry.unit ?? ''}`.trim();
  };

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-xl font-bold">
            {t('mealPlanner.title', 'Meal planner')}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="icon"
              variant="outline"
              onClick={() => setWeekStart(addDays(weekStart, -7))}
              aria-label={t('mealPlanner.previousWeek', 'Previous week')}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              onClick={() => setWeekStart(weekStartOf(today, firstDayOfWeek))}
            >
              {t('mealPlanner.thisWeek', 'This week')}
            </Button>
            <Button
              size="icon"
              variant="outline"
              onClick={() => setWeekStart(addDays(weekStart, 7))}
              aria-label={t('mealPlanner.nextWeek', 'Next week')}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <div className="flex items-center gap-1">
              <CalendarDays className="h-4 w-4 text-muted-foreground" />
              <Label htmlFor="plannerJump" className="sr-only">
                {t('mealPlanner.jumpTo', 'Go to a date')}
              </Label>
              <Input
                id="plannerJump"
                type="date"
                className="w-auto"
                value={weekStart}
                onChange={(e) => {
                  if (e.target.value) {
                    setWeekStart(weekStartOf(e.target.value, firstDayOfWeek));
                  }
                }}
              />
            </div>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {t('mealPlanner.weekOf', {
            start: labelOf(weekStart),
            end: labelOf(weekEnd),
            defaultValue: '{{start}} to {{end}}',
          })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={copy.isPending}
            onClick={() =>
              copy.mutate({
                from_start: addDays(weekStart, -7),
                to_start: weekStart,
                days: 7,
              })
            }
          >
            <Copy className="mr-1 h-4 w-4" />
            {t('mealPlanner.copyLastWeek', 'Copy last week')}
          </Button>
          {(templates.data?.length ?? 0) > 0 ? (
            <div className="flex items-center gap-1">
              <Select value={fillTemplate} onValueChange={setFillTemplate}>
                <SelectTrigger className="h-9 w-48">
                  <SelectValue
                    placeholder={t(
                      'mealPlanner.fillFrom',
                      'Fill from a repeating plan'
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  {templates.data?.map((plan) => (
                    <SelectItem key={plan.id} value={plan.id!}>
                      {plan.plan_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                variant="outline"
                disabled={!fillTemplate || fill.isPending}
                onClick={() =>
                  fill.mutate({
                    template_id: fillTemplate,
                    start: weekStart,
                    end: weekEnd,
                  })
                }
              >
                {t('mealPlanner.fill', 'Fill week')}
              </Button>
            </div>
          ) : null}
          {!isActingOnBehalf ? (
            <Button
              size="sm"
              variant="outline"
              disabled={shop.isPending || entries.length === 0}
              onClick={() => shop.mutate({ start: weekStart, end: weekEnd })}
            >
              <ShoppingCart className="mr-1 h-4 w-4" />
              {t('mealPlanner.shopWeek', 'Add week to shopping list')}
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-7">
          {days.map((day) => {
            const dayEntries = entries.filter(
              (entry) => entry.plan_date === day
            );
            const planned = totals.get(day);
            const goal = goals.data?.[day]?.calories;
            const unlogged = dayEntries.some(
              (entry) => entry.kind !== 'note' && !entry.logged
            );
            return (
              <section
                key={day}
                aria-label={labelOf(day)}
                className={`flex flex-col gap-2 rounded-md border p-2 ${
                  day === today ? 'border-primary' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-1">
                  <div>
                    <h4 className="text-sm font-semibold">{labelOf(day)}</h4>
                    <p className="text-xs text-muted-foreground">
                      {goal
                        ? t('mealPlanner.plannedOfGoal', {
                            planned: energy(planned?.calories ?? 0),
                            goal: energy(goal),
                            unit: energyUnitText,
                            defaultValue: '{{planned}} of {{goal}} {{unit}}',
                          })
                        : t('mealPlanner.planned', {
                            planned: energy(planned?.calories ?? 0),
                            unit: energyUnitText,
                            defaultValue: '{{planned}} {{unit}} planned',
                          })}
                    </p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    onClick={() => setAddFor(day)}
                    aria-label={t('mealPlanner.addTo', {
                      day: labelOf(day),
                      defaultValue: 'Add to {{day}}',
                    })}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                {visibleTypes.map((type) => {
                  const lines = dayEntries.filter(
                    (entry) => entry.meal_type_id === type.id
                  );
                  if (lines.length === 0) return null;
                  return (
                    <div key={type.id} className="space-y-1">
                      <p className="text-xs font-semibold uppercase text-muted-foreground">
                        {type.name}
                      </p>
                      <ul className="space-y-1">
                        {lines.map((entry) => (
                          <li
                            key={entry.id}
                            className="flex items-center gap-1 rounded bg-muted/50 px-2 py-1 text-sm"
                          >
                            <span
                              className={`flex-1 ${
                                entry.kind === 'note' ? 'italic' : ''
                              }`}
                            >
                              {entryText(entry)}
                            </span>
                            {entry.logged ? (
                              <Check
                                className="h-4 w-4 text-primary"
                                aria-label={t('mealPlanner.isLogged', 'Logged')}
                              />
                            ) : entry.kind !== 'note' ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2"
                                disabled={log.isPending}
                                onClick={() => log.mutate(entry.id)}
                              >
                                {t('mealPlanner.log', 'Log')}
                              </Button>
                            ) : null}
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              onClick={() => remove.mutate(entry.id)}
                              aria-label={t('mealPlanner.remove', {
                                name: entryText(entry),
                                defaultValue: 'Remove {{name}}',
                              })}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
                {unlogged ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-auto"
                    disabled={logDay.isPending}
                    onClick={() => logDay.mutate(day)}
                  >
                    {t('mealPlanner.logDay', 'Log day')}
                  </Button>
                ) : null}
              </section>
            );
          })}
        </div>
      </CardContent>
      {addFor ? (
        <MealPlannerAddDialog
          day={addFor}
          dayLabel={labelOf(addFor)}
          mealTypes={visibleTypes}
          onClose={() => setAddFor(null)}
        />
      ) : null}
    </Card>
  );
};
