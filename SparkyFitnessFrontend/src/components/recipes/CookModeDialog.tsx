import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Circle, Minus, Plus, Timer } from 'lucide-react';
import {
  RECIPE_SCALE_MAX_SERVINGS,
  RECIPE_SCALE_MIN_SERVINGS,
  formatTimerClock,
  scaleRecipeQuantity,
  stepRecipeServings,
  stepTimerSeconds,
  timerSecondsLeft,
} from '@workspace/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { MarkdownView } from '@/components/ui/MarkdownView';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import { playIntervalCue } from '@/utils/workoutSounds';
import type { Meal } from '@/types/meal';

interface CookModeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meal: Partial<Meal>;
  images?: readonly string[];
}

interface RunningTimer {
  step: number;
  endsAt: number;
}

/**
 * Cooks a saved recipe one step at a time, with each step's timer, the
 * ingredients for the chosen number of servings to tick off, and the screen
 * kept on where the browser allows. Nothing here is saved.
 */
export const CookModeDialog: React.FC<CookModeDialogProps> = ({
  open,
  onOpenChange,
  meal,
  images,
}) => {
  const { t } = useTranslation();
  useScreenWakeLock(open);
  const steps = meal.recipe_steps ?? [];
  const foods = meal.foods ?? [];
  const savedServings =
    meal.total_servings && meal.total_servings > 0 ? meal.total_servings : 1;
  const [tab, setTab] = useState<'steps' | 'ingredients'>('steps');
  const [stepIndex, setStepIndex] = useState(0);
  const [servings, setServings] = useState(savedServings);
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [timers, setTimers] = useState<RunningTimer[]>([]);
  const [finished, setFinished] = useState<ReadonlySet<number>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const rung = useRef(new Set<string>());

  useEffect(() => {
    if (timers.length === 0) return;
    const id = window.setInterval(() => {
      const tick = Date.now();
      setNow(tick);
      const done = timers.filter(
        (timer) =>
          timer.endsAt <= tick &&
          !rung.current.has(`${timer.step}:${timer.endsAt}`)
      );
      if (done.length === 0) return;
      for (const timer of done)
        rung.current.add(`${timer.step}:${timer.endsAt}`);
      playIntervalCue('finish');
      setTimers((current) => current.filter((timer) => timer.endsAt > tick));
      setFinished((current) => {
        const next = new Set(current);
        for (const timer of done) next.add(timer.step);
        return next;
      });
    }, 500);
    return () => window.clearInterval(id);
  }, [timers]);

  const lastStep = Math.max(0, steps.length - 1);
  const current = steps[Math.min(stepIndex, lastStep)];
  const timerSeconds = current ? stepTimerSeconds(current) : null;
  const running = timers.find((timer) => timer.step === stepIndex);

  const startTimer = (step: number, seconds: number) => {
    const start = Date.now();
    setNow(start);
    setFinished((done) => {
      const next = new Set(done);
      next.delete(step);
      return next;
    });
    setTimers((list) => [
      ...list.filter((timer) => timer.step !== step),
      { step, endsAt: start + seconds * 1000 },
    ]);
  };

  const toggle = (index: number) =>
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[100dvh] max-w-none flex-col gap-4 sm:h-[90vh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{meal.name}</DialogTitle>
          <DialogDescription>
            {t('recipes.cook.description', 'Cook one step at a time.')}
          </DialogDescription>
        </DialogHeader>

        {timers.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {timers.map((timer) => (
              <Button
                key={timer.step}
                size="sm"
                variant="secondary"
                onClick={() => {
                  setTab('steps');
                  setStepIndex(timer.step);
                }}
              >
                <Timer className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {t('recipes.cook.timerChipShort', {
                  step: timer.step + 1,
                  time: formatTimerClock(timerSecondsLeft(timer.endsAt, now)),
                  defaultValue: 'Step {{step}} · {{time}}',
                })}
              </Button>
            ))}
          </div>
        ) : null}

        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as 'steps' | 'ingredients')}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="steps">
              {t('recipes.cook.stepsTab', 'Steps')}
            </TabsTrigger>
            <TabsTrigger value="ingredients">
              {t('recipes.cook.ingredientsTab', 'Ingredients')}
            </TabsTrigger>
          </TabsList>

          <TabsContent
            value="steps"
            className="flex min-h-0 flex-1 flex-col gap-4"
          >
            {current ? (
              <>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                  <div>
                    <p
                      className="text-sm font-semibold text-muted-foreground"
                      aria-live="polite"
                    >
                      {t('recipes.cook.stepOf', {
                        step: stepIndex + 1,
                        total: steps.length,
                        defaultValue: 'Step {{step}} of {{total}}',
                      })}
                    </p>
                    {current.section ? (
                      <p className="font-semibold text-primary">
                        {current.section}
                      </p>
                    ) : null}
                  </div>
                  <MarkdownView
                    images={images}
                    className="text-2xl leading-relaxed"
                  >
                    {current.text}
                  </MarkdownView>
                  {timerSeconds ? (
                    <div className="flex flex-col items-center gap-2 rounded-lg border p-4">
                      <p
                        className="font-mono text-4xl font-bold"
                        aria-live="polite"
                      >
                        {formatTimerClock(
                          running
                            ? timerSecondsLeft(running.endsAt, now)
                            : timerSeconds
                        )}
                      </p>
                      {finished.has(stepIndex) && !running ? (
                        <p className="text-sm font-semibold text-primary">
                          {t('recipes.cook.timerDone', 'Time is up')}
                        </p>
                      ) : null}
                      {running ? (
                        <Button
                          variant="secondary"
                          onClick={() =>
                            setTimers((list) =>
                              list.filter((timer) => timer.step !== stepIndex)
                            )
                          }
                        >
                          {t('recipes.cook.stopTimer', 'Stop timer')}
                        </Button>
                      ) : (
                        <Button
                          onClick={() => startTimer(stepIndex, timerSeconds)}
                        >
                          {t('recipes.cook.startTimer', 'Start timer')}
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
                <div className="flex gap-3">
                  <Button
                    variant="outline"
                    className="flex-1"
                    disabled={stepIndex === 0}
                    onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                  >
                    {t('recipes.cook.previous', 'Previous')}
                  </Button>
                  {stepIndex < lastStep ? (
                    <Button
                      className="flex-1"
                      onClick={() =>
                        setStepIndex((i) => Math.min(lastStep, i + 1))
                      }
                    >
                      {t('recipes.cook.next', 'Next')}
                    </Button>
                  ) : (
                    <Button
                      className="flex-1"
                      onClick={() => onOpenChange(false)}
                    >
                      {t('recipes.cook.finish', 'Done cooking')}
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">
                {t('recipes.cook.noSteps', 'This recipe has no steps yet.')}
              </p>
            )}
          </TabsContent>

          <TabsContent
            value="ingredients"
            className="min-h-0 flex-1 space-y-3 overflow-y-auto"
          >
            <div className="flex items-center justify-between rounded-lg bg-muted p-2">
              <Button
                size="icon"
                variant="ghost"
                disabled={servings <= RECIPE_SCALE_MIN_SERVINGS}
                onClick={() => setServings(stepRecipeServings(servings, -1))}
                aria-label={t('recipes.scaler.fewer', 'Fewer servings')}
              >
                <Minus className="h-4 w-4" />
              </Button>
              <span className="font-semibold" aria-live="polite">
                {t('recipes.scaler.servings', {
                  count: servings,
                  servings,
                  defaultValue: `${servings} servings`,
                })}
              </span>
              <Button
                size="icon"
                variant="ghost"
                disabled={servings >= RECIPE_SCALE_MAX_SERVINGS}
                onClick={() => setServings(stepRecipeServings(servings, 1))}
                aria-label={t('recipes.scaler.more', 'More servings')}
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
            <ul className="space-y-2">
              {foods.map((food, index) => {
                const done = checked.has(index);
                const amount = scaleRecipeQuantity(
                  food.quantity,
                  savedServings,
                  servings
                );
                return (
                  <li key={food.id ?? `${food.food_id}-${index}`}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={done}
                      onClick={() => toggle(index)}
                      className="flex w-full items-center gap-3 rounded-md border p-3 text-left"
                    >
                      {done ? (
                        <CheckCircle2 className="h-5 w-5 text-primary" />
                      ) : (
                        <Circle className="h-5 w-5 text-muted-foreground" />
                      )}
                      <span
                        className={`flex-1 ${done ? 'text-muted-foreground line-through' : ''}`}
                      >
                        {food.food_name}
                      </span>
                      <span className="font-semibold">
                        {`${amount} ${food.unit}`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};
