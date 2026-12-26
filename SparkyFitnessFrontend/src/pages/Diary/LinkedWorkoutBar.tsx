import type React from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Link2 } from 'lucide-react';
import {
  sessionEntries,
  sourceDisplayName,
  type LinkedWorkout,
  type ExerciseSessionResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { useClearCalorieLinkMutation } from '@/hooks/Exercises/useExerciseEntries';
import { formatMinutesToHHMM } from '@/utils/timeFormatters';

interface LinkedWorkoutBarProps {
  linked: LinkedWorkout;
  /** Absent when the person cannot change the diary. */
  onEditLink?: (entryId: string) => void;
  /** Draws one of the two stored copies on its own. */
  renderSource: (source: ExerciseSessionResponse) => React.ReactNode;
}

/**
 * Sits under a merged workout: where its details come from, the two copies as
 * stored, and the way to change or remove the link.
 */
const LinkedWorkoutBar: React.FC<LinkedWorkoutBarProps> = ({
  linked,
  onEditLink,
  renderSource,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const clearLink = useClearCalorieLinkMutation();
  const entryId = sessionEntries(linked.sources[0])[0]?.id;

  const sourceName = (session: ExerciseSessionResponse) =>
    sourceDisplayName(session.source ?? '');
  const { suppliedBy, stats } = linked;
  const origins = [
    t('exercise.linkedWorkout.exercisesFrom', {
      source: sourceName(suppliedBy.exercises),
      defaultValue: 'Exercises: {{source}}',
    }),
    t('exercise.linkedWorkout.routeFrom', {
      source: sourceName(suppliedBy.route),
      defaultValue: 'Time and distance: {{source}}',
    }),
    stats.avg_heart_rate
      ? t('exercise.linkedWorkout.heartRateFrom', {
          source: sourceName(suppliedBy.heart_rate),
          defaultValue: 'Heart rate: {{source}}',
        })
      : null,
  ].filter(Boolean);
  const values = [
    stats.duration_minutes > 0
      ? formatMinutesToHHMM(stats.duration_minutes)
      : null,
    stats.avg_heart_rate
      ? t('exercise.linkedWorkout.bpm', {
          value: stats.avg_heart_rate,
          defaultValue: '{{value}} bpm',
        })
      : null,
  ].filter(Boolean);

  return (
    <div className="mt-1 rounded-md border border-dashed px-2 py-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <Link2 className="h-3 w-3" />
          {t('exercise.linkedWorkout.badge', '2 linked')}
          {expanded ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          )}
        </button>
        <span className="text-muted-foreground">
          {[...values, ...origins].join(' · ')}
        </span>
        {onEditLink && entryId && (
          <span className="ml-auto flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => onEditLink(entryId)}
            >
              {t('exercise.linkedWorkout.editLink', 'Edit link')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              disabled={clearLink.isPending}
              onClick={() => clearLink.mutate(entryId)}
            >
              {t('exercise.calorieLink.unlink', 'Unlink')}
            </Button>
          </span>
        )}
      </div>
      {expanded && (
        <div className="mt-2 space-y-2">
          <p className="text-muted-foreground">
            {t(
              'exercise.linkedWorkout.originals',
              'The two copies as stored. Deleting one keeps the other.'
            )}
          </p>
          {linked.sources.map((source) => (
            <div key={source.id}>
              <p className="mb-0.5 font-semibold">{sourceName(source)}</p>
              {renderSource(source)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default LinkedWorkoutBar;
