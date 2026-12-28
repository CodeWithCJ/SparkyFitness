import type React from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import MealPlanCalendar from '@/pages/Foods/MealPlanCalendar';
import { MealPlannerWeek } from './MealPlannerWeek';

/**
 * The Foods page's meal plans: the dated planner (any day, as far ahead as
 * wanted) and the repeating weekly plans, which are unchanged.
 */
export const MealPlanSection: React.FC = () => {
  const { t } = useTranslation();
  return (
    <Tabs defaultValue="planner" className="space-y-3">
      <TabsList>
        <TabsTrigger value="planner">
          {t('mealPlanner.tabPlanner', 'Planner')}
        </TabsTrigger>
        <TabsTrigger value="repeating">
          {t('mealPlanner.tabRepeating', 'Repeating')}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="planner">
        <MealPlannerWeek />
      </TabsContent>
      <TabsContent value="repeating">
        <MealPlanCalendar />
      </TabsContent>
    </Tabs>
  );
};
