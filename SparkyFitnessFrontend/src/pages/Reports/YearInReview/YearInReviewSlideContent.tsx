import { useTranslation } from 'react-i18next';
import {
  type YearInReviewResponse,
  type YearInReviewSlide,
  YEAR_IN_REVIEW_COLORS,
} from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';

function Heading({ slide, text }: { slide: YearInReviewSlide; text: string }) {
  return (
    <p
      className="text-sm font-bold uppercase tracking-widest sm:text-lg"
      style={{ color: YEAR_IN_REVIEW_COLORS[slide] }}
    >
      {text}
    </p>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p className="text-6xl font-extrabold leading-none text-foreground sm:text-8xl">
        {value}
      </p>
      <p className="mt-2 text-lg text-muted-foreground sm:text-2xl">{label}</p>
    </div>
  );
}

export function YearInReviewSlideContent({
  slide,
  data,
}: {
  slide: YearInReviewSlide;
  data: YearInReviewResponse;
}) {
  const { t, i18n } = useTranslation();
  const preferences = usePreferences();
  const weightLabel = preferences.weightUnit === 'kg' ? 'kg' : 'lbs';
  const distanceLabel = preferences.distanceUnit === 'km' ? 'km' : 'mi';
  const toWeight = (kg: number) =>
    preferences.convertWeight(kg, 'kg', weightLabel);
  const toDistance = (km: number) =>
    preferences.convertDistance(km, 'km', preferences.distanceUnit);
  const language = i18n.language;
  const number = (value: number) => value.toLocaleString(language);
  const longMonth = (index: number) =>
    new Intl.DateTimeFormat(language, {
      month: 'long',
      timeZone: 'UTC',
    }).format(Date.UTC(2000, index, 1));
  // 2000-01-02 was a Sunday.
  const weekday = (index: number) =>
    new Intl.DateTimeFormat(language, {
      weekday: 'long',
      timeZone: 'UTC',
    }).format(Date.UTC(2000, 0, 2 + index));
  const volume = (kg: number) =>
    `${number(Math.round(toWeight(kg)))} ${weightLabel}`;
  const distance = (km: number) =>
    `${number(Math.round(toDistance(km)))} ${distanceLabel}`;
  const month = new Intl.DateTimeFormat(language, {
    month: 'narrow',
    timeZone: 'UTC',
  });

  if (slide === 'workouts' && data.workouts) {
    const { count, activeMinutes, byMonth } = data.workouts;
    const most = Math.max(...byMonth, 1);
    return (
      <>
        <Heading slide={slide} text={t('yearInReview.workouts', 'Workouts')} />
        <Stat
          value={number(count)}
          label={t('yearInReview.workoutsLabel', {
            count,
            defaultValue: 'workouts logged',
            defaultValue_one: 'workout logged',
          })}
        />
        <p className="text-lg text-foreground sm:text-2xl">
          {t('yearInReview.activeHours', {
            count: Math.round(activeMinutes / 60),
            hours: number(Math.round(activeMinutes / 60)),
            defaultValue: '{{hours}} active hours',
            defaultValue_one: '{{hours}} active hour',
          })}
        </p>
        {data.workouts.totalVolumeKg !== null && (
          <p className="text-lg text-foreground sm:text-2xl">
            {t('yearInReview.volume', {
              amount: volume(data.workouts.totalVolumeKg),
              defaultValue: '{{amount}} lifted',
            })}
          </p>
        )}
        {data.workouts.totalDistanceKm !== null && (
          <p className="text-lg text-foreground sm:text-2xl">
            {t('yearInReview.distance', {
              amount: distance(data.workouts.totalDistanceKm),
              defaultValue: '{{amount}} covered',
            })}
          </p>
        )}
        <div className="flex h-44 items-end gap-2" aria-hidden="true">
          {byMonth.map((value, index) => (
            <div
              key={index}
              className="flex flex-1 flex-col items-center gap-1"
            >
              <div
                className="w-full rounded-sm"
                style={{
                  height: `${Math.max((value / most) * 148, 2)}px`,
                  backgroundColor: YEAR_IN_REVIEW_COLORS[slide],
                }}
              />
              <span className="text-xs text-muted-foreground">
                {month.format(Date.UTC(2000, index, 1))}
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }

  if (slide === 'consistency' && data.consistency) {
    const { longestStreakDays, trainedDays } = data.consistency;
    return (
      <>
        <Heading
          slide={slide}
          text={t('yearInReview.consistency', 'Consistency')}
        />
        <Stat
          value={number(longestStreakDays)}
          label={t('yearInReview.streakLabel', {
            count: longestStreakDays,
            defaultValue: 'days in a row, your longest streak',
            defaultValue_one: 'day in a row, your longest streak',
          })}
        />
        <p className="text-lg text-foreground sm:text-2xl">
          {t('yearInReview.trainedDays', {
            count: trainedDays,
            defaultValue: 'You trained on {{count}} days',
            defaultValue_one: 'You trained on {{count}} day',
          })}
        </p>
        <p className="text-lg text-foreground sm:text-2xl">
          {t('yearInReview.bestMonth', {
            month: longMonth(data.consistency.bestMonth),
            defaultValue: 'Best month: {{month}}',
          })}
        </p>
        <p className="text-lg text-foreground sm:text-2xl">
          {t('yearInReview.favouriteWeekday', {
            day: weekday(data.consistency.favouriteWeekday),
            defaultValue: 'Favourite day: {{day}}',
          })}
        </p>
      </>
    );
  }

  if (slide === 'favourites' && data.topExercises) {
    return (
      <>
        <Heading
          slide={slide}
          text={t('yearInReview.favourites', 'Favourite exercises')}
        />
        <ol className="space-y-5">
          {data.topExercises.map((exercise, index) => (
            <li key={exercise.name} className="flex gap-4">
              <span
                className="text-4xl font-extrabold sm:text-6xl"
                style={{ color: YEAR_IN_REVIEW_COLORS[slide] }}
              >
                {index + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-xl font-semibold text-foreground sm:text-3xl">
                  {exercise.name}
                </span>
                <span className="text-sm text-muted-foreground sm:text-lg">
                  {t('yearInReview.onDays', {
                    count: exercise.days,
                    defaultValue: 'on {{count}} days',
                    defaultValue_one: 'on {{count}} day',
                  })}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </>
    );
  }

  if (slide === 'food' && data.food) {
    return (
      <>
        <Heading slide={slide} text={t('yearInReview.food', 'Food diary')} />
        <Stat
          value={number(data.food.daysLogged)}
          label={t('yearInReview.foodLabel', {
            count: data.food.daysLogged,
            defaultValue: 'days with food logged',
            defaultValue_one: 'day with food logged',
          })}
        />
        {data.food.topFoods.length > 0 && (
          <div>
            <p className="text-sm text-muted-foreground sm:text-lg">
              {t('yearInReview.topFoods', {
                defaultValue: 'Logged most often',
              })}
            </p>
            {data.food.topFoods.map((food) => (
              <p
                key={food.name}
                className="text-xl font-semibold text-foreground sm:text-3xl"
              >
                {food.name}
              </p>
            ))}
          </div>
        )}
      </>
    );
  }

  if (slide === 'stepsAndSleep' && data.stepsAndSleep) {
    const { totalSteps, averageSleepSeconds } = data.stepsAndSleep;
    const minutes =
      averageSleepSeconds === null
        ? null
        : Math.round(averageSleepSeconds / 60);
    return (
      <>
        <Heading
          slide={slide}
          text={t('yearInReview.stepsAndSleep', 'Steps and sleep')}
        />
        {totalSteps !== null && (
          <Stat
            value={new Intl.NumberFormat(language, {
              notation: 'compact',
              maximumFractionDigits: 1,
            }).format(totalSteps)}
            label={t('yearInReview.stepsLabel', {
              count: totalSteps,
              defaultValue: 'steps',
              defaultValue_one: 'step',
            })}
          />
        )}
        {minutes !== null && (
          <Stat
            value={t('yearInReview.hoursMinutes', {
              hours: Math.floor(minutes / 60),
              minutes: minutes % 60,
              defaultValue: '{{hours}}h {{minutes}}m',
            })}
            label={t('yearInReview.sleepLabel', 'average sleep')}
          />
        )}
      </>
    );
  }

  if (slide === 'summary') {
    const { workouts, consistency, food, stepsAndSleep } = data;
    const items: { label: string; value: string }[] = [];
    if (workouts) {
      items.push({
        label: t('yearInReview.workouts', { defaultValue: 'Workouts' }),
        value: number(workouts.count),
      });
      if (workouts.totalVolumeKg !== null) {
        items.push({
          label: t('yearInReview.summaryVolume', { defaultValue: 'Lifted' }),
          value: volume(workouts.totalVolumeKg),
        });
      }
      if (workouts.totalDistanceKm !== null) {
        items.push({
          label: t('yearInReview.summaryDistance', {
            defaultValue: 'Distance',
          }),
          value: distance(workouts.totalDistanceKm),
        });
      }
    }
    if (consistency) {
      items.push({
        label: t('yearInReview.summaryStreak', {
          defaultValue: 'Longest streak',
        }),
        value: number(consistency.longestStreakDays),
      });
    }
    if (food) {
      items.push({
        label: t('yearInReview.summaryFoodDays', {
          defaultValue: 'Days of food logged',
        }),
        value: number(food.daysLogged),
      });
    }
    if (stepsAndSleep && stepsAndSleep.totalSteps !== null) {
      items.push({
        label: t('yearInReview.summarySteps', { defaultValue: 'Steps' }),
        value: number(stepsAndSleep.totalSteps),
      });
    }
    if (stepsAndSleep && stepsAndSleep.averageSleepSeconds !== null) {
      const minutes = Math.round(stepsAndSleep.averageSleepSeconds / 60);
      items.push({
        label: t('yearInReview.summarySleep', {
          defaultValue: 'Average sleep',
        }),
        value: t('yearInReview.hoursMinutes', {
          hours: Math.floor(minutes / 60),
          minutes: minutes % 60,
          defaultValue: '{{hours}}h {{minutes}}m',
        }),
      });
    }
    return (
      <>
        <Heading
          slide={slide}
          text={t('yearInReview.summary', {
            defaultValue: 'Your year in numbers',
          })}
        />
        <div className="grid grid-cols-2 gap-4 sm:gap-10">
          {items.map((item) => (
            <div key={item.label}>
              <p className="text-3xl font-extrabold text-foreground sm:text-5xl">
                {item.value}
              </p>
              <p className="text-sm text-muted-foreground sm:text-lg">
                {item.label}
              </p>
            </div>
          ))}
        </div>
      </>
    );
  }

  return null;
}
