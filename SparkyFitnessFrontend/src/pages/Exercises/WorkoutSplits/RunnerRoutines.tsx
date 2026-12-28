import { useTranslation } from 'react-i18next';
import { RUNNER_ROUTINES } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  useAddRunnerRoutineMutation,
  useRunnerRoutinesQuery,
} from '@/hooks/Exercises/useRunnerRoutines';
import {
  addRoutineBody,
  routineDescription,
  routineName,
} from '@/utils/runnerRoutines';
import { exerciseLabel, exerciseTarget } from '@/utils/workoutSplits';

/** The short mobility and strength routines for runners, each one preset. */
const RunnerRoutines = () => {
  const { t } = useTranslation();
  const { data } = useRunnerRoutinesQuery();
  const add = useAddRunnerRoutineMutation();

  return (
    <section className="space-y-4" aria-labelledby="runner-routines-title">
      <div>
        <h2 id="runner-routines-title" className="text-xl font-semibold">
          {t('runnerRoutines.title', 'For runners')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t(
            'runnerRoutines.intro',
            'Short mobility and strength routines. Each one is saved as a preset you can change.'
          )}
        </p>
      </div>
      {RUNNER_ROUTINES.map((routine) => {
        // Unknown until loaded, and on a server without routines: no button.
        const presetId = data?.routines.find(
          ({ id }) => id === routine.id
        )?.presetId;
        return (
          <Card key={routine.id} data-testid={`runner-routine-${routine.id}`}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                {routineName(t, routine.id)}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {t('runnerRoutines.minutes', '{{minutes}} min', {
                  minutes: routine.minutes,
                })}
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {routineDescription(t, routine.id)}
              </p>
              <ul className="text-sm">
                {routine.exercises.map((exercise) => (
                  <li
                    key={exercise.exerciseId}
                    className="flex justify-between gap-3"
                  >
                    <span>{exerciseLabel(exercise.exerciseId)}</span>
                    <span className="text-muted-foreground">
                      {exerciseTarget(t, exercise)}
                    </span>
                  </li>
                ))}
              </ul>
              {presetId === null ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={add.isPending}
                  onClick={() =>
                    add.mutate({
                      routineId: routine.id,
                      body: addRoutineBody(t, routine),
                    })
                  }
                >
                  {t('runnerRoutines.add', 'Add')}
                </Button>
              ) : presetId !== undefined ? (
                <p className="text-sm font-medium">
                  {t('runnerRoutines.inPresets', 'In your presets')}
                </p>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
};

export default RunnerRoutines;
