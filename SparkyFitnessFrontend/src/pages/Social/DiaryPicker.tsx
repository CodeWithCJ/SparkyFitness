import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Dumbbell, Utensils } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useUserToday } from '@/hooks/useUserToday';
import { useShareableDiary } from '@/hooks/Social/useSocialData';
import { entryFor, type SharedEntry } from './shareDraft';

/** Picks a workout, meal, food or the whole day from the person's diary. */
export const DiaryPicker = ({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (entry: SharedEntry) => void;
}) => {
  const { t } = useTranslation();
  const today = useUserToday();
  const [chosen, setChosen] = useState('');
  const date = chosen || today;
  const diary = useShareableDiary(date, open);

  const pick = (entry: SharedEntry | null) => {
    if (!entry) return;
    onPick(entry);
    onOpenChange(false);
  };

  const sessions = diary.data?.summary.exerciseSessions ?? [];
  const rows = [
    ...sessions.map((session) => ({
      key: session.id,
      icon: Dumbbell,
      name: session.name ?? '',
      entry: entryFor(
        session.type === 'preset' ? 'session' : 'workout',
        session.id,
        session.name ?? ''
      ),
    })),
    ...(diary.data?.meals ?? []).map((meal) => ({
      key: meal.id,
      icon: Utensils,
      name: meal.name,
      entry: entryFor('meal', meal.id, meal.name),
    })),
    ...(diary.data?.summary.foodEntries ?? [])
      .filter((food) => !food.food_entry_meal_id)
      .map((food) => ({
        key: food.id,
        icon: Utensils,
        name: food.food_name ?? '',
        entry: entryFor('food', food.id, food.food_name ?? ''),
      })),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('social.picker.title', 'Add from your diary')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'social.picker.description',
              'The post keeps a copy. Later diary edits do not change it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <Input
          type="date"
          value={date}
          max={today}
          aria-label={t('social.picker.date', 'Day')}
          onChange={(event) => setChosen(event.target.value)}
        />
        <div className="space-y-1">
          {diary.isLoading && (
            <p className="text-sm text-muted-foreground">
              {t('common.loading', 'Loading...')}
            </p>
          )}
          {diary.isError && (
            <p className="text-sm text-destructive">
              {t('social.picker.failed', 'Could not load your diary.')}
            </p>
          )}
          {diary.data && rows.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t('social.picker.empty', 'Nothing logged on this day.')}
            </p>
          )}
          {rows.map(({ key, icon: Icon, name, entry }) => (
            <Button
              key={key}
              variant="ghost"
              className="h-auto w-full justify-start gap-3 py-2"
              onClick={() => pick(entry)}
            >
              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{name}</span>
            </Button>
          ))}
          {rows.length > 0 && (
            <Button
              variant="outline"
              className="w-full justify-start gap-3"
              onClick={() =>
                pick({
                  request: { kind: 'day', date },
                  label: t('social.picker.day', 'My day'),
                })
              }
            >
              <CalendarDays className="h-4 w-4" />
              {t('social.picker.shareDay', 'Share a summary of the day')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
