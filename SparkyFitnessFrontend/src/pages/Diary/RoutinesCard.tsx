import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ListChecks, Pencil } from 'lucide-react';
import type { RoutineItem } from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import {
  useRoutinesForDay,
  useSetRoutineDone,
} from '@/hooks/CheckIn/useRoutines';

interface RoutinesCardProps {
  date: string;
}

interface RoutineGroup {
  name: string | null;
  routines: RoutineItem[];
}

/** Due routines grouped by routine group, ungrouped last, groups alphabetical. */
function groupDueRoutines(routines: RoutineItem[]): RoutineGroup[] {
  const groups = new Map<string, RoutineItem[]>();
  for (const routine of routines) {
    if (!routine.due) continue;
    const key = routine.routine_group?.trim() || '';
    const list = groups.get(key) ?? [];
    list.push(routine);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === '') return 1;
      if (b === '') return -1;
      return a.localeCompare(b);
    })
    .map(([name, items]) => ({
      name: name === '' ? null : name,
      routines: items,
    }));
}

const RoutinesCard = ({ date }: RoutinesCardProps) => {
  const { t } = useTranslation();
  const { isShown } = useWebFeatures();
  const { isActingOnBehalf } = useActiveUser();
  const routinesEnabled = isShown('routines');
  const { data, isLoading } = useRoutinesForDay(date, routinesEnabled);
  const { mutate: setDone } = useSetRoutineDone();
  const [showNotDue, setShowNotDue] = useState(false);
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>(
    {}
  );

  if (!routinesEnabled) return null;

  const tick = (routine: RoutineItem, done: boolean) =>
    setDone({ categoryId: routine.id, date, done });

  const renderRoutine = (routine: RoutineItem) => {
    const label = routine.display_name || routine.name;
    const checkboxId = `routine-${routine.id}`;
    const notes = routine.notes?.trim();
    const notesOpen = expandedNotes[routine.id] === true;
    return (
      <li key={routine.id} className="flex items-start gap-2 py-1.5">
        <Checkbox
          id={checkboxId}
          checked={routine.done === true}
          onCheckedChange={(checked) => tick(routine, checked === true)}
          aria-label={label}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={checkboxId}
              className={
                routine.done
                  ? 'text-sm line-through text-muted-foreground'
                  : 'text-sm font-medium'
              }
            >
              {label}
            </label>
            {routine.streak > 0 && (
              <span
                className="text-xs text-muted-foreground"
                aria-label={t(
                  'routines.streakAria',
                  'Streak of {{count}} days',
                  {
                    count: routine.streak,
                  }
                )}
              >
                {t('routines.streak', '🔥 {{count}}', {
                  count: routine.streak,
                })}
              </span>
            )}
            {notes && (
              <button
                type="button"
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                title={notes}
                aria-expanded={notesOpen}
                onClick={() =>
                  setExpandedNotes((prev) => ({
                    ...prev,
                    [routine.id]: !notesOpen,
                  }))
                }
              >
                {notesOpen
                  ? t('routines.hideNotes', 'Hide notes')
                  : t('routines.showNotes', 'Notes')}
              </button>
            )}
          </div>
          {notes && notesOpen && (
            <p className="mt-1 text-xs text-muted-foreground">{notes}</p>
          )}
        </div>
      </li>
    );
  };

  return (
    <Card className="w-full">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <ListChecks className="h-4 w-4" />
          {t('routines.title', 'Routines')}
          {!isActingOnBehalf && !!data?.routines.length && (
            <Link
              to="/settings?section=custom-categories"
              className="text-muted-foreground hover:text-foreground"
              title={t('routines.editLink', 'Edit in Custom categories')}
              aria-label={t('routines.editLink', 'Edit in Custom categories')}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Link>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : !data || data.routines.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'routines.none',
              'No routines yet. Routines are Yes / No custom categories.'
            )}{' '}
            <Link
              to="/settings?section=custom-categories&add=routine"
              className="underline underline-offset-2"
            >
              {t('routines.add', 'Add a routine')}
            </Link>
          </p>
        ) : (
          (() => {
            const dueGroups = groupDueRoutines(data.routines);
            const notDue = data.routines.filter((routine) => !routine.due);
            const dueCount = data.routines.length - notDue.length;
            return (
              <>
                {dueCount === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('routines.noneDue', 'No routines are due on this day.')}
                  </p>
                ) : (
                  dueGroups.map((group) => (
                    <section
                      key={group.name ?? 'ungrouped'}
                      aria-label={
                        group.name ?? t('routines.ungrouped', 'Other routines')
                      }
                    >
                      {group.name && (
                        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          {group.name}
                        </h3>
                      )}
                      <ul className="divide-y">
                        {group.routines.map(renderRoutine)}
                      </ul>
                    </section>
                  ))
                )}
                {notDue.length > 0 && (
                  <div className="border-t pt-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      aria-expanded={showNotDue}
                      onClick={() => setShowNotDue((open) => !open)}
                    >
                      {t('routines.notDueToday', 'Not due today ({{count}})', {
                        count: notDue.length,
                      })}
                    </Button>
                    {showNotDue && (
                      <ul className="mt-1 divide-y">
                        {notDue.map(renderRoutine)}
                      </ul>
                    )}
                  </div>
                )}
              </>
            );
          })()
        )}
      </CardContent>
    </Card>
  );
};

export default RoutinesCard;
