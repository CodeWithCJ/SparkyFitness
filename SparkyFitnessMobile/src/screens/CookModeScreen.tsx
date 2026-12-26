import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeepAwake } from 'expo-keep-awake';
import { useCSSVariable } from 'uniwind';
import {
  formatTimerClock,
  scaleRecipeQuantity,
  stepRecipeServings,
  stepTimerSeconds,
  timerSecondsLeft,
  RECIPE_SCALE_MAX_SERVINGS,
  RECIPE_SCALE_MIN_SERVINGS,
} from '@workspace/shared';
import { useMeal } from '../hooks';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import RecipeBookOffView from '../components/recipes/RecipeBookOffView';
import { useScreenHeader } from '../hooks/useScreenHeader';
import SegmentedControl from '../components/SegmentedControl';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import { NoteMarkdown } from '../components/NoteMarkdown';
import { usableFoodImages } from '../utils/foodImages';
import { formatLocalizedNumber } from '../localization';
import { fireSuccessHaptic } from '../services/haptics';
import { playRestCompleteSound } from '../services/sounds';
import {
  cancelCookingTimerNotification,
  scheduleCookingTimerNotification,
} from '../services/notifications';
import type { RootStackScreenProps } from '../types/navigation';

type CookView = 'steps' | 'ingredients';

/** A running step timer: its step and when it ends (epoch ms). */
interface RunningTimer {
  step: number;
  endsAt: number;
}

/**
 * Cooks a saved recipe one step at a time, with each step's timer, the
 * ingredients for the chosen number of servings to tick off, and the screen
 * kept on. Nothing here is saved.
 */
export default function CookModeScreen(
  props: RootStackScreenProps<'CookMode'>
) {
  return useMobileFeatures().isEnabled('recipeBook') ? (
    <CookModeContent {...props} />
  ) : (
    <RecipeBookOffView modal />
  );
}

function CookModeContent({
  navigation,
  route,
}: RootStackScreenProps<'CookMode'>) {
  useKeepAwake('cook-mode');
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { mealId, initialMeal } = route.params;
  const { meal, isLoading, isError, refetch } = useMeal(mealId, {
    initialMeal,
  });
  const [accentColor, mutedColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];

  const [view, setView] = useState<CookView>('steps');
  const [stepIndex, setStepIndex] = useState(0);
  const savedServings =
    meal?.total_servings && meal.total_servings > 0 ? meal.total_servings : 1;
  const [servings, setServings] = useState<number | null>(null);
  const shownServings = servings ?? savedServings;
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [timers, setTimers] = useState<RunningTimer[]>([]);
  const [finished, setFinished] = useState<ReadonlySet<number>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  // Timers that have rung, so a tick that runs before the list re-renders
  // does not ring one again.
  const rung = useRef(new Set<string>());
  const pingedEnd = useRef<number | null>(null);
  // Whether the app was out of front since that ping was set, so a ping the
  // OS muted in the foreground never counts as heard.
  const wasAway = useRef(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') wasAway.current = true;
    });
    return () => sub.remove();
  }, []);

  const header = useScreenHeader({
    topInset: 'android-only',
    title: meal?.name ?? t('recipes.cook.title', { defaultValue: 'Cook' }),
    left: { kind: 'dismiss', onPress: () => navigation.goBack() },
  });

  // One clock for every running timer; it stops when none is running. A
  // timer that reaches 0 rings once and leaves the list.
  useEffect(() => {
    if (timers.length === 0) return;
    const id = setInterval(() => {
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
      // A timer the phone already pinged for while the app was away has been
      // heard; any other one that ended meanwhile still rings.
      const heard = done.every(
        (timer) =>
          wasAway.current &&
          timer.endsAt === pingedEnd.current &&
          tick - timer.endsAt > 2000
      );
      if (!heard) {
        fireSuccessHaptic();
        playRestCompleteSound();
      }
      setTimers((current) => current.filter((timer) => timer.endsAt > tick));
      setFinished((current) => {
        const next = new Set(current);
        for (const timer of done) next.add(timer.step);
        return next;
      });
    }, 500);
    return () => clearInterval(id);
  }, [timers]);

  // The phone pings for the next timer to end if the app is left meanwhile.
  const nextEnd = timers.reduce<number | null>(
    (earliest, timer) =>
      earliest == null || timer.endsAt < earliest ? timer.endsAt : earliest,
    null
  );
  useEffect(() => {
    if (nextEnd == null) {
      void cancelCookingTimerNotification();
      return;
    }
    pingedEnd.current = null;
    wasAway.current = AppState.currentState !== 'active';
    void scheduleCookingTimerNotification((nextEnd - Date.now()) / 1000).then(
      (scheduled) => {
        if (scheduled) pingedEnd.current = nextEnd;
      }
    );
  }, [nextEnd]);
  useEffect(() => () => void cancelCookingTimerNotification(), []);

  const steps = useMemo(() => meal?.recipe_steps ?? [], [meal?.recipe_steps]);
  const foods = meal?.foods ?? [];

  if (!meal) {
    return (
      <View className="flex-1 bg-background">
        {header}
        {isLoading ? (
          <StatusView
            loading
            title={t('recipes.cook.loading', {
              defaultValue: 'Loading recipe...',
            })}
          />
        ) : (
          <StatusView
            icon="alert-circle"
            iconTone="danger"
            title={t('recipes.cook.loadError', {
              defaultValue: 'The recipe could not be loaded',
            })}
            action={
              isError
                ? {
                    label: t('common.retry', { defaultValue: 'Retry' }),
                    onPress: () => void refetch(),
                    variant: 'primary',
                  }
                : undefined
            }
          />
        )}
      </View>
    );
  }

  const lastStep = Math.max(0, steps.length - 1);
  const current = steps[Math.min(stepIndex, lastStep)];
  const currentTimerSeconds = current ? stepTimerSeconds(current) : null;
  const runningForStep = timers.find((timer) => timer.step === stepIndex);

  const startTimer = (step: number, seconds: number) => {
    setNow(Date.now());
    setFinished((current) => {
      const next = new Set(current);
      next.delete(step);
      return next;
    });
    setTimers((current) => [
      ...current.filter((timer) => timer.step !== step),
      { step, endsAt: Date.now() + seconds * 1000 },
    ]);
  };

  const stopTimer = (step: number) =>
    setTimers((current) => current.filter((timer) => timer.step !== step));

  const toggleChecked = (index: number) =>
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const runningBar =
    timers.length > 0 ? (
      <View className="flex-row flex-wrap gap-2 px-4 pb-2">
        {timers.map((timer) => (
          <TouchableOpacity
            key={timer.step}
            onPress={() => {
              setView('steps');
              setStepIndex(timer.step);
            }}
            accessibilityRole="button"
            accessibilityLabel={t('recipes.cook.timerChip', {
              defaultValue: 'Step {{step}} timer, {{time}} left',
              step: timer.step + 1,
              time: formatTimerClock(timerSecondsLeft(timer.endsAt, now)),
            })}
            className="flex-row items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"
          >
            <Icon name="clock" size={14} color={accentColor} />
            <Text className="text-sm font-semibold text-text-primary">
              {t('recipes.cook.timerChipShort', {
                defaultValue: 'Step {{step}} · {{time}}',
                step: timer.step + 1,
                time: formatTimerClock(timerSecondsLeft(timer.endsAt, now)),
              })}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    ) : null;

  return (
    <View className="flex-1 bg-background">
      {header}
      <View className="px-4 pb-3">
        <SegmentedControl
          segments={[
            {
              key: 'steps',
              label: t('recipes.cook.stepsTab', { defaultValue: 'Steps' }),
            },
            {
              key: 'ingredients',
              label: t('recipes.cook.ingredientsTab', {
                defaultValue: 'Ingredients',
              }),
            },
          ]}
          activeKey={view}
          onSelect={setView}
        />
      </View>
      {runningBar}

      {view === 'steps' ? (
        steps.length === 0 || !current ? (
          <StatusView
            title={t('recipes.cook.noSteps', {
              defaultValue: 'This recipe has no steps yet.',
            })}
          />
        ) : (
          <>
            <ScrollView
              className="flex-1"
              contentContainerClassName="px-4 pb-6 gap-4"
            >
              <View className="gap-1">
                <Text
                  className="text-sm font-semibold text-text-secondary"
                  accessibilityLiveRegion="polite"
                >
                  {t('recipes.cook.stepOf', {
                    defaultValue: 'Step {{step}} of {{total}}',
                    step: stepIndex + 1,
                    total: steps.length,
                  })}
                </Text>
                {current.section ? (
                  <Text className="text-base font-semibold text-accent-primary">
                    {current.section}
                  </Text>
                ) : null}
              </View>
              <NoteMarkdown
                text={current.text}
                fontSize={22}
                images={usableFoodImages(meal.images)}
              />
              {currentTimerSeconds ? (
                <View className="items-center gap-2 rounded-xl bg-surface p-4">
                  <Text
                    className="text-4xl font-bold text-text-primary"
                    accessibilityLiveRegion="polite"
                  >
                    {formatTimerClock(
                      runningForStep
                        ? timerSecondsLeft(runningForStep.endsAt, now)
                        : currentTimerSeconds
                    )}
                  </Text>
                  {finished.has(stepIndex) && !runningForStep ? (
                    <Text className="text-sm font-semibold text-accent-primary">
                      {t('recipes.cook.timerDone', {
                        defaultValue: 'Time is up',
                      })}
                    </Text>
                  ) : null}
                  {runningForStep ? (
                    <Button
                      variant="secondary"
                      onPress={() => stopTimer(stepIndex)}
                    >
                      {t('recipes.cook.stopTimer', {
                        defaultValue: 'Stop timer',
                      })}
                    </Button>
                  ) : (
                    <Button
                      onPress={() => startTimer(stepIndex, currentTimerSeconds)}
                    >
                      {t('recipes.cook.startTimer', {
                        defaultValue: 'Start timer',
                      })}
                    </Button>
                  )}
                </View>
              ) : null}
            </ScrollView>
            <View
              className="flex-row gap-3 border-t border-border-subtle bg-surface px-4 pt-3"
              style={{ paddingBottom: Math.max(insets.bottom, 16) }}
            >
              <Button
                variant="secondary"
                className="flex-1"
                disabled={stepIndex === 0}
                onPress={() => setStepIndex((index) => Math.max(0, index - 1))}
              >
                {t('recipes.cook.previous', { defaultValue: 'Previous' })}
              </Button>
              {stepIndex < lastStep ? (
                <Button
                  className="flex-1"
                  onPress={() =>
                    setStepIndex((index) => Math.min(lastStep, index + 1))
                  }
                >
                  {t('recipes.cook.next', { defaultValue: 'Next' })}
                </Button>
              ) : (
                <Button className="flex-1" onPress={() => navigation.goBack()}>
                  {t('recipes.cook.finish', { defaultValue: 'Done cooking' })}
                </Button>
              )}
            </View>
          </>
        )
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerClassName="px-4 gap-3"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          <View className="flex-row items-center justify-between rounded-xl bg-surface p-2">
            <TouchableOpacity
              className="h-11 w-11 items-center justify-center rounded-lg bg-raised"
              disabled={shownServings <= RECIPE_SCALE_MIN_SERVINGS}
              onPress={() => setServings(stepRecipeServings(shownServings, -1))}
              accessibilityRole="button"
              accessibilityLabel={t('recipes.scaler.fewer', {
                defaultValue: 'Fewer servings',
              })}
            >
              <Icon name="remove" size={18} color={accentColor} />
            </TouchableOpacity>
            <Text
              className="text-lg font-bold text-text-primary"
              accessibilityLiveRegion="polite"
            >
              {t('recipes.scaler.servings', {
                defaultValue: '{{servings}} servings',
                defaultValue_one: '{{servings}} serving',
                count: shownServings,
                servings: formatLocalizedNumber(shownServings, {
                  maximumFractionDigits: 2,
                }),
              })}
            </Text>
            <TouchableOpacity
              className="h-11 w-11 items-center justify-center rounded-lg bg-raised"
              disabled={shownServings >= RECIPE_SCALE_MAX_SERVINGS}
              onPress={() => setServings(stepRecipeServings(shownServings, 1))}
              accessibilityRole="button"
              accessibilityLabel={t('recipes.scaler.more', {
                defaultValue: 'More servings',
              })}
            >
              <Icon name="add" size={18} color={accentColor} />
            </TouchableOpacity>
          </View>
          {foods.map((food, index) => {
            const name =
              food.item_type === 'meal'
                ? food.child_meal_name || food.food_name
                : food.food_name || t('common.food', { defaultValue: 'Food' });
            const amount = scaleRecipeQuantity(
              food.quantity,
              savedServings,
              shownServings
            );
            const done = checked.has(index);
            return (
              <TouchableOpacity
                key={
                  food.id ?? `${food.food_id ?? food.child_meal_id}-${index}`
                }
                onPress={() => toggleChecked(index)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: done }}
                className="flex-row items-center gap-3 rounded-lg bg-surface p-3"
              >
                <Icon
                  name={done ? 'checkmark-circle' : 'radio-button-off'}
                  size={22}
                  color={done ? accentColor : mutedColor}
                />
                <Text
                  className={`flex-1 text-base ${
                    done ? 'text-text-muted line-through' : 'text-text-primary'
                  }`}
                >
                  {name}
                </Text>
                <Text className="text-base font-semibold text-text-primary">
                  {`${formatLocalizedNumber(amount, {
                    maximumFractionDigits: 2,
                  })} ${food.unit}`}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}
