import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Dumbbell, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRunnerStrengthHint } from '@/hooks/Exercises/useRunnerStrength';

/** One line that points a runner to the strength program, until it is used. */
const RunnerStrengthHint = () => {
  const { t } = useTranslation();
  const { shown, close } = useRunnerStrengthHint();
  if (!shown) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm"
      data-testid="runner-strength-hint"
    >
      <Dumbbell className="h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {t('workoutSplits.runner.hint.title', 'Add strength for runners')}
        </p>
        <p className="text-muted-foreground">
          {t(
            'workoutSplits.runner.hint.text',
            'Two short sessions a week, placed around your runs.'
          )}
        </p>
      </div>
      <Button asChild variant="outline" size="sm">
        <Link to="/exercises/workout-splits?goal=running" onClick={close}>
          {t('workoutSplits.runner.hint.open', 'See the program')}
        </Link>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t(
          'workoutSplits.runner.hint.dismiss',
          'Hide this suggestion'
        )}
        onClick={close}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
};

export default RunnerStrengthHint;
