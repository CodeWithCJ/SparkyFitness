import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addDays,
  hasRoutineNamed,
  QUICK_LOG_NAME_MAX,
  QUICK_LOG_SUGGESTIONS,
  quickLogRoutinePayload,
  type QuickLogSuggestion,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useRoutinesForDay,
  useSetRoutineDone,
} from '@/hooks/CheckIn/useRoutines';
import { useAddCategoryMutation } from '@/hooks/Settings/useCustomCategories';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useAuth } from '@/hooks/useAuth';
import { useToday } from '@/hooks/useToday';

/** Yes or no for the day's routines, and a way to start tracking a new thing. */
export function CompareQuickLog() {
  const { isShown } = useWebFeatures();
  return isShown('routines') ? <QuickLog /> : null;
}

function QuickLog() {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const { user } = useAuth();
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  const [name, setName] = useState('');
  const today = useToday(timezone);
  const date = day === 'today' ? today : addDays(today, -1);
  const { data } = useRoutinesForDay(date);
  const setDone = useSetRoutineDone();
  const add = useAddCategoryMutation(user?.activeUserId);

  if (!data) return null;

  const suggestionLabels: Record<QuickLogSuggestion, string> = {
    lateMeal: t('compareReport.insights.quickLog.lateMeal', 'Late meal'),
    screenInBed: t(
      'compareReport.insights.quickLog.screenInBed',
      'Screen in bed'
    ),
    nap: t('compareReport.insights.quickLog.nap', 'Nap'),
  };
  const suggestions = QUICK_LOG_SUGGESTIONS.map(
    (key) => suggestionLabels[key]
  ).filter((label) => !hasRoutineNamed(data.routines, label));

  const track = (label: string) => {
    if (!user || !label.trim() || add.isPending) return;
    add.mutate(
      { user_id: user.id, ...quickLogRoutinePayload(label) },
      { onSuccess: () => setName('') }
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    track(name);
  };

  const answers = [
    { done: true, label: t('common.yes', 'Yes') },
    { done: false, label: t('common.no', 'No') },
  ];

  return (
    <div className="space-y-2 border-t pt-3" data-testid="compare-quick-log">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">
          {t('compareReport.insights.quickLog.title', 'Quick log')}
        </h4>
        <div className="flex gap-1">
          {(['today', 'yesterday'] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={day === value ? 'secondary' : 'ghost'}
              aria-pressed={day === value}
              onClick={() => setDay(value)}
            >
              {value === 'today'
                ? t('compareReport.insights.quickLog.today', 'Today')
                : t('compareReport.insights.quickLog.yesterday', 'Yesterday')}
            </Button>
          ))}
        </div>
      </div>

      {data.routines
        .filter((routine) => routine.due)
        .map((routine) => {
          const label = routine.display_name || routine.name;
          return (
            <div
              key={routine.id}
              role="group"
              aria-label={label}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <span className="min-w-0 break-words">{label}</span>
              <span className="flex shrink-0 gap-1">
                {answers.map((answer) => (
                  <Button
                    key={String(answer.done)}
                    size="sm"
                    variant={
                      routine.done === answer.done ? 'default' : 'outline'
                    }
                    aria-pressed={routine.done === answer.done}
                    disabled={setDone.isPending}
                    onClick={() =>
                      setDone.mutate({
                        categoryId: routine.id,
                        date,
                        done: answer.done,
                      })
                    }
                  >
                    {answer.label}
                  </Button>
                ))}
              </span>
            </div>
          );
        })}

      <form className="flex gap-2" onSubmit={submit}>
        <Input
          value={name}
          maxLength={QUICK_LOG_NAME_MAX}
          onChange={(event) => setName(event.target.value)}
          aria-label={t(
            'compareReport.insights.quickLog.name',
            'Something to track'
          )}
          placeholder={t(
            'compareReport.insights.quickLog.name',
            'Something to track'
          )}
        />
        <Button type="submit" disabled={!name.trim() || add.isPending}>
          {t('compareReport.insights.quickLog.add', 'Track')}
        </Button>
      </form>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((label) => (
            <Button
              key={label}
              size="sm"
              variant="outline"
              disabled={add.isPending}
              onClick={() => track(label)}
            >
              + {label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
