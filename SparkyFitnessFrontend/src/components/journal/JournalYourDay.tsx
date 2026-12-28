import { useTranslation } from 'react-i18next';
import { Droplet, Dumbbell, Flame } from 'lucide-react';
import { useDailySummary } from '@/hooks/Diary/useDailyProgress';
import { usePreferences } from '@/contexts/PreferencesContext';

function formatWater(ml: number): string {
  if (ml >= 1000) return `${(ml / 1000).toFixed(1)} L`;
  return `${Math.round(ml)} ml`;
}

/**
 * Read-only view of what was logged on an entry's day. It comes from the
 * existing diary data and is not stored with the entry.
 */
export function JournalYourDay({ day }: { day: string }) {
  const { t } = useTranslation();
  const { energyUnit, convertEnergy } = usePreferences();
  const { data: summary, isLoading, isError } = useDailySummary(day);

  if (isLoading || isError || !summary) return null;

  const eaten = Math.round(
    convertEnergy(summary.calorieBalance.eaten, 'kcal', energyUnit)
  );
  const goal = Math.round(
    convertEnergy(summary.calorieBalance.goal, 'kcal', energyUnit)
  );
  const sessions = summary.exerciseSessions.length;
  const water = summary.waterIntake;
  const hasAnything = eaten > 0 || sessions > 0 || water > 0;

  return (
    <section
      aria-label={t('journal.yourDay.title', 'Your day')}
      className="rounded-xl border bg-muted/30 p-4"
    >
      <h3 className="text-sm font-semibold">
        {t('journal.yourDay.title', 'Your day')}
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        {t(
          'journal.yourDay.hint',
          'A snapshot of what you logged on this date.'
        )}
      </p>
      {hasAnything ? (
        <div className="mt-3 grid gap-2 text-sm">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span>
              {t('journal.yourDay.nutrition', 'Nutrition')}: {eaten} / {goal}{' '}
              {energyUnit}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Dumbbell className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span>
              {sessions === 1
                ? t('journal.yourDay.exerciseOne', '1 exercise session')
                : t(
                    'journal.yourDay.exerciseMany',
                    '{{count}} exercise sessions',
                    { count: sessions }
                  )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Droplet className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span>
              {t('journal.yourDay.water', 'Water')}: {formatWater(water)}
            </span>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          {t('journal.yourDay.empty', 'Nothing logged for this day yet.')}
        </p>
      )}
    </section>
  );
}
