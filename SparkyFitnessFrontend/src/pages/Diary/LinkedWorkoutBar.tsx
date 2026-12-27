import type React from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  linkedCopies,
  isLoggedWorkoutSource,
  sessionEntries,
  sourceDisplayName,
  type ExerciseEntryResponse,
  type LinkedCopy,
  type LinkedCopyPart,
  type LinkedWorkout,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { usePreferences } from '@/contexts/PreferencesContext';
import { formatMinutesToHHMM } from '@/utils/timeFormatters';
import { useClearCalorieLinkMutation } from '@/hooks/Exercises/useExerciseEntries';

interface LinkedWorkoutBarProps {
  linked: LinkedWorkout;
  /** Absent when the person cannot change the diary. */
  onEditLink?: (entryId: string) => void;
  /** Opens the editor for one exercise as stored. */
  onEditEntry: (entry: ExerciseEntryResponse) => void;
  onDeleteEntry: (entryId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  /** The merged workout's row. */
  children: React.ReactNode;
}

/**
 * One card for a merged workout, with the entries it is made of listed
 * underneath and what each one provides.
 */
const LinkedWorkoutBar: React.FC<LinkedWorkoutBarProps> = ({
  linked,
  onEditLink,
  onEditEntry,
  onDeleteEntry,
  onDeleteSession,
  children,
}) => {
  const { t } = useTranslation();
  const {
    distanceUnit,
    convertDistance,
    energyUnit,
    convertEnergy,
    getEnergyUnitString,
  } = usePreferences();
  const [expanded, setExpanded] = useState(false);
  const clearLink = useClearCalorieLinkMutation();
  const entryId = sessionEntries(linked.sources[0])[0]?.id;

  const parts: Record<LinkedCopyPart, string> = {
    sets: t('exercise.linkedWorkout.partSets', 'Sets'),
    exercises: t('exercise.linkedWorkout.partExercises', 'Exercises'),
    time: t('exercise.linkedWorkout.partTime', 'Time'),
    distance: t('exercise.linkedWorkout.partDistance', 'Distance'),
    heart_rate: t('exercise.linkedWorkout.partHeartRate', 'Heart rate'),
    calories: t('exercise.linkedWorkout.partCalories', 'Calories'),
  };

  const summary = ({ source, recorded }: LinkedCopy) =>
    [
      recorded.sets > 0 && isLoggedWorkoutSource(source.source)
        ? t('exercise.linkedWorkout.sets', {
            count: recorded.sets,
            defaultValue: '{{count}} sets',
          })
        : null,
      recorded.duration_minutes > 0
        ? formatMinutesToHHMM(recorded.duration_minutes)
        : null,
      recorded.distance
        ? `${convertDistance(recorded.distance, 'km', distanceUnit).toFixed(2)} ${distanceUnit}`
        : null,
      recorded.calories > 0
        ? `${Math.round(convertEnergy(recorded.calories, 'kcal', energyUnit))} ${getEnergyUnitString(energyUnit)}`
        : null,
      recorded.avg_heart_rate
        ? t('exercise.linkedWorkout.avgHeartRate', {
            value: recorded.avg_heart_rate,
            defaultValue: '{{value}} avg HR',
          })
        : null,
    ]
      .filter(Boolean)
      .join(' · ');

  const actions = (name: string, onDelete: () => void, onEdit?: () => void) => (
    <span className="flex flex-shrink-0 gap-1">
      {onEdit && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground"
          aria-label={t('exercise.linkedWorkout.editEntry', {
            name,
            defaultValue: 'Edit {{name}}',
          })}
          onClick={onEdit}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground hover:text-red-500"
        aria-label={t('exercise.linkedWorkout.deleteEntry', {
          name,
          defaultValue: 'Delete {{name}}',
        })}
        onClick={onDelete}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </span>
  );

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="[&>*]:!rounded-none [&>*]:!border-0 [&>*]:!shadow-none">
        {children}
      </div>

      <div className="flex items-center gap-1 border-t px-3 py-1.5">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs font-semibold text-blue-700 dark:text-blue-300"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
          {expanded
            ? t('exercise.linkedWorkout.hideEntries', 'Hide linked entries')
            : t('exercise.linkedWorkout.showEntries', 'View linked entries')}
        </Button>
        {onEditLink && entryId && (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-7 gap-1 px-2 text-xs text-muted-foreground"
              onClick={() => onEditLink(entryId)}
            >
              <Pencil className="h-3.5 w-3.5" />
              {t('exercise.linkedWorkout.editLink', 'Edit link')}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground"
                  aria-label={t('exercise.linkedWorkout.more', 'More')}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={clearLink.isPending}
                  onSelect={() => clearLink.mutate(entryId)}
                >
                  {t('exercise.calorieLink.unlink', 'Unlink')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>

      {expanded && (
        <div className="space-y-2 border-t bg-blue-50/50 p-3 dark:bg-blue-950/20">
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span className="font-semibold uppercase tracking-wider">
              {t('exercise.linkedWorkout.originals', 'Original entries')}
            </span>
            <span className="text-muted-foreground">
              {t('exercise.linkedWorkout.shownAsOne', 'Shown as one workout')}
            </span>
          </div>
          {linkedCopies(linked).map((copy) => {
            const Icon = isLoggedWorkoutSource(copy.source.source)
              ? Dumbbell
              : Activity;
            return (
              <div
                key={copy.source.id}
                className="rounded-lg border bg-card p-3 shadow-sm"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-muted-foreground">
                      {sourceDisplayName(copy.source.source ?? '')}
                    </span>
                    <span className="block truncate text-sm font-semibold">
                      {copy.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {summary(copy)}
                    </span>
                  </span>
                  <span className="flex flex-wrap justify-end gap-1">
                    {(copy.gives.length
                      ? copy.gives.map((part) => parts[part])
                      : [t('exercise.linkedWorkout.givesNothing', 'Not used')]
                    ).map((label) => (
                      <span
                        key={label}
                        className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
                      >
                        {label}
                      </span>
                    ))}
                  </span>
                  {copy.source.type === 'preset'
                    ? actions(copy.name, () => onDeleteSession(copy.source.id))
                    : actions(
                        copy.name,
                        () => onDeleteEntry(copy.source.id),
                        () => {
                          if (copy.source.type === 'individual') {
                            onEditEntry(copy.source);
                          }
                        }
                      )}
                </div>
                {copy.source.type === 'preset' && (
                  <ul className="mt-2 divide-y border-t pl-12">
                    {copy.source.exercises.map((exercise) => {
                      const name = exercise.exercise_snapshot?.name ?? '';
                      return (
                        <li
                          key={exercise.id}
                          className="flex items-center justify-between gap-2 py-1 text-xs"
                        >
                          <span className="min-w-0 truncate">
                            {name}
                            <span className="text-muted-foreground">
                              {' · '}
                              {t('exercise.linkedWorkout.sets', {
                                count: exercise.sets?.length ?? 0,
                                defaultValue: '{{count}} sets',
                              })}
                            </span>
                          </span>
                          {actions(
                            name,
                            () => onDeleteEntry(exercise.id),
                            () => onEditEntry(exercise)
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default LinkedWorkoutBar;
