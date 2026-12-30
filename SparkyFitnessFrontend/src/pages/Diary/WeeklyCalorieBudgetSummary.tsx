import { useTranslation } from 'react-i18next';
import type { WeeklyCalorieBudgetDay } from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';

interface WeeklyCalorieBudgetSummaryProps {
  budget: WeeklyCalorieBudgetDay;
  /** Calories logged on the selected day so far, kcal. */
  eatenToday: number;
}

/**
 * Used / remaining / the day's adjusted target for the weekly calorie budget,
 * all from the server's `summary.weeklyCalorieBudget`; nothing is recomputed.
 */
export function WeeklyCalorieBudgetSummary({
  budget,
  eatenToday,
}: WeeklyCalorieBudgetSummaryProps) {
  const { t } = useTranslation();
  const { convertEnergy, energyUnit, getEnergyUnitString } = usePreferences();
  const unit = getEnergyUnitString(energyUnit);
  const show = (kcal: number) =>
    Math.round(convertEnergy(kcal, 'kcal', energyUnit)).toLocaleString();

  const used =
    budget.eatenSoFar + (budget.openEaten ?? 0) + Math.max(0, eatenToday);
  const remaining = budget.weekBudget - used;
  const signedShift = `${budget.shift < 0 ? '−' : '+'}${show(Math.abs(budget.shift))}`;

  const daysLeft =
    budget.daysLeft === 1
      ? t('diary.weeklyBudget.daysLeftOne', '1 day left')
      : t('diary.weeklyBudget.daysLeftMany', '{{count}} days left', {
          count: budget.daysLeft,
        });

  let reason: string;
  if (budget.countedDays === 0) {
    reason = t(
      'diary.weeklyBudget.reasonNoDays',
      'No finished days counted yet this week, so this day keeps its own target.'
    );
  } else if (budget.shift === 0 && budget.carryover === 0) {
    reason = t(
      'diary.weeklyBudget.reasonOnTrack',
      'You are on track for the week, so this day keeps its own target.'
    );
  } else if (budget.carryover > 0) {
    reason = t(
      'diary.weeklyBudget.reasonUnder',
      '{{amount}} {{unit}} under so far, spread over {{daysLeft}}: {{shift}} {{unit}} on this day.',
      {
        amount: show(budget.carryover),
        daysLeft,
        shift: signedShift,
        unit,
      }
    );
  } else {
    reason = t(
      'diary.weeklyBudget.reasonOver',
      '{{amount}} {{unit}} over so far, spread over {{daysLeft}}: {{shift}} {{unit}} on this day.',
      {
        amount: show(-budget.carryover),
        daysLeft,
        shift: signedShift,
        unit,
      }
    );
  }

  return (
    <div
      className="rounded-lg border border-border p-3 space-y-2"
      data-testid="weekly-calorie-budget-summary"
    >
      <div className="text-sm font-medium">
        {t('diary.weeklyBudget.title', 'Weekly budget')}
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div>
          <div
            className="text-base font-semibold tabular-nums"
            data-testid="weekly-budget-used"
          >
            {show(used)}
          </div>
          <div className="text-xs text-muted-foreground">
            {t('diary.weeklyBudget.used', 'Used of {{total}}', {
              total: show(budget.weekBudget),
            })}
          </div>
        </div>
        <div>
          <div
            className="text-base font-semibold tabular-nums"
            data-testid="weekly-budget-remaining"
          >
            {show(remaining)}
          </div>
          <div className="text-xs text-muted-foreground">
            {t('diary.weeklyBudget.remaining', 'Remaining')}
          </div>
        </div>
        <div>
          <div
            className="text-base font-semibold tabular-nums"
            data-testid="weekly-budget-target"
          >
            {show(budget.target)}
          </div>
          <div className="text-xs text-muted-foreground">
            {t('diary.weeklyBudget.todayTarget', 'Target for this day')}
          </div>
        </div>
      </div>
      <p
        className="text-xs text-muted-foreground"
        data-testid="weekly-budget-reason"
      >
        {reason}
        {budget.followsCycling &&
          budget.shift !== 0 &&
          ` ${t(
            'diary.weeklyBudget.cyclingShare',
            'High days take a bigger share and low days a smaller one.'
          )}`}
        {budget.limitedBy === 'cap' &&
          ` ${
            budget.daysLeft > 1
              ? t(
                  'diary.weeklyBudget.limitedByCapLater',
                  'Limited to ±{{percent}}% of your daily target; the rest stays in the week for the later days.',
                  { percent: budget.maxShiftPercent }
                )
              : t(
                  'diary.weeklyBudget.limitedByCap',
                  'Limited to ±{{percent}}% of your daily target.',
                  { percent: budget.maxShiftPercent }
                )
          }`}
        {budget.limitedBy === 'floor' &&
          ` ${t(
            'diary.weeklyBudget.limitedByFloor',
            'A safety floor limited how the change was shared.'
          )}`}
        {budget.unloggedDays > 0 &&
          ` ${t(
            'diary.weeklyBudget.unloggedDays',
            '{{count}} day(s) with nothing logged count as on target.',
            { count: budget.unloggedDays }
          )}`}
      </p>
      <p className="text-xs text-muted-foreground">
        {budget.followsCycling
          ? t(
              'diary.weeklyBudget.estimateNoteCycling',
              'The week total is an estimate: the days left use your calorie cycling plan.'
            )
          : t(
              'diary.weeklyBudget.estimateNote',
              'The week total is an estimate: the days left use this day’s base target ({{base}} {{unit}}).',
              { base: show(budget.baseTarget), unit }
            )}
      </p>
    </div>
  );
}
