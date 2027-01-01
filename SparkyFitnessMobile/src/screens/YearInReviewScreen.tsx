import React, { useState } from 'react';
import ShareRow from '../components/share/ShareRow';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  ScrollView,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  yearInReviewSlides,
  yearInReviewYear,
  type YearInReviewResponse,
  type YearInReviewSlide,
  YEAR_IN_REVIEW_COLORS,
  YEAR_IN_REVIEW_PAST_YEARS,
} from '@workspace/shared';
import Button from '../components/ui/Button';
import { usePreferences } from '../hooks/usePreferences';
import { distanceFromKm, weightFromKg } from '../utils/unitConversions';
import Icon from '../components/Icon';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useToday } from '../hooks/useDeviceClock';
import { yearInReviewQueryKey } from '../hooks/queryKeys';
import { fetchYearInReview } from '../services/api/yearInReviewApi';
import type { RootStackScreenProps } from '../types/navigation';

function Heading({ slide, text }: { slide: YearInReviewSlide; text: string }) {
  return (
    <Text
      className="text-sm font-bold uppercase tracking-widest"
      style={{ color: YEAR_IN_REVIEW_COLORS[slide] }}
    >
      {text}
    </Text>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View>
      <Text
        className="text-6xl font-extrabold text-text-primary"
        adjustsFontSizeToFit
        numberOfLines={1}
      >
        {value}
      </Text>
      <Text className="text-lg text-text-secondary mt-1">{label}</Text>
    </View>
  );
}

function Slide({
  slide,
  data,
}: {
  slide: YearInReviewSlide;
  data: YearInReviewResponse;
}) {
  const { t, i18n } = useTranslation();
  const { preferences } = usePreferences();
  const weightUnit = preferences?.default_weight_unit === 'kg' ? 'kg' : 'lbs';
  const distanceUnit =
    preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const weightLabel = weightUnit;
  const distanceLabel = distanceUnit === 'km' ? 'km' : 'mi';
  const toWeight = (kg: number) => weightFromKg(kg, weightUnit);
  const toDistance = (km: number) => distanceFromKm(km, distanceUnit);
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
        <Heading
          slide={slide}
          text={t('yearInReview.workouts', { defaultValue: 'Workouts' })}
        />
        <Stat
          value={number(count)}
          label={t('yearInReview.workoutsLabel', {
            count,
            defaultValue: 'workouts logged',
            defaultValue_one: 'workout logged',
          })}
        />
        <Text className="text-lg text-text-primary">
          {t('yearInReview.activeHours', {
            count: Math.round(activeMinutes / 60),
            hours: number(Math.round(activeMinutes / 60)),
            defaultValue: '{{hours}} active hours',
            defaultValue_one: '{{hours}} active hour',
          })}
        </Text>
        {data.workouts.totalVolumeKg !== null && (
          <Text className="text-lg text-text-primary">
            {t('yearInReview.volume', {
              amount: volume(data.workouts.totalVolumeKg),
              defaultValue: '{{amount}} lifted',
            })}
          </Text>
        )}
        {data.workouts.totalDistanceKm !== null && (
          <Text className="text-lg text-text-primary">
            {t('yearInReview.distance', {
              amount: distance(data.workouts.totalDistanceKm),
              defaultValue: '{{amount}} covered',
            })}
          </Text>
        )}
        <View className="flex-row items-end h-28 gap-1">
          {byMonth.map((value, index) => (
            <View key={index} className="flex-1 items-center gap-1">
              <View
                className="w-full rounded-sm"
                style={{
                  height: Math.max((value / most) * 88, 2),
                  backgroundColor: YEAR_IN_REVIEW_COLORS[slide],
                }}
              />
              <Text className="text-xs text-text-secondary">
                {month.format(Date.UTC(2000, index, 1))}
              </Text>
            </View>
          ))}
        </View>
      </>
    );
  }

  if (slide === 'consistency' && data.consistency) {
    const { longestStreakDays, trainedDays } = data.consistency;
    return (
      <>
        <Heading
          slide={slide}
          text={t('yearInReview.consistency', { defaultValue: 'Consistency' })}
        />
        <Stat
          value={number(longestStreakDays)}
          label={t('yearInReview.streakLabel', {
            count: longestStreakDays,
            defaultValue: 'days in a row, your longest streak',
            defaultValue_one: 'day in a row, your longest streak',
          })}
        />
        <Text className="text-lg text-text-primary">
          {t('yearInReview.trainedDays', {
            count: trainedDays,
            defaultValue: 'You trained on {{count}} days',
            defaultValue_one: 'You trained on {{count}} day',
          })}
        </Text>
        <Text className="text-lg text-text-primary">
          {t('yearInReview.bestMonth', {
            month: longMonth(data.consistency.bestMonth),
            defaultValue: 'Best month: {{month}}',
          })}
        </Text>
        <Text className="text-lg text-text-primary">
          {t('yearInReview.favouriteWeekday', {
            day: weekday(data.consistency.favouriteWeekday),
            defaultValue: 'Favourite day: {{day}}',
          })}
        </Text>
      </>
    );
  }

  if (slide === 'favourites' && data.topExercises) {
    return (
      <>
        <Heading
          slide={slide}
          text={t('yearInReview.favourites', {
            defaultValue: 'Favourite exercises',
          })}
        />
        {data.topExercises.map((exercise, index) => (
          <View key={exercise.name} className="flex-row gap-4">
            <Text
              className="text-4xl font-extrabold"
              style={{ color: YEAR_IN_REVIEW_COLORS[slide] }}
            >
              {index + 1}
            </Text>
            <View className="flex-1">
              <Text className="text-xl font-semibold text-text-primary">
                {exercise.name}
              </Text>
              <Text className="text-sm text-text-secondary">
                {t('yearInReview.onDays', {
                  count: exercise.days,
                  defaultValue: 'on {{count}} days',
                  defaultValue_one: 'on {{count}} day',
                })}
              </Text>
            </View>
          </View>
        ))}
      </>
    );
  }

  if (slide === 'food' && data.food) {
    return (
      <>
        <Heading
          slide={slide}
          text={t('yearInReview.food', { defaultValue: 'Food diary' })}
        />
        <Stat
          value={number(data.food.daysLogged)}
          label={t('yearInReview.foodLabel', {
            count: data.food.daysLogged,
            defaultValue: 'days with food logged',
            defaultValue_one: 'day with food logged',
          })}
        />
        {data.food.topFoods.length > 0 && (
          <View>
            <Text className="text-sm text-text-secondary">
              {t('yearInReview.topFoods', {
                defaultValue: 'Logged most often',
              })}
            </Text>
            {data.food.topFoods.map((food) => (
              <Text
                key={food.name}
                className="text-xl font-semibold text-text-primary"
              >
                {food.name}
              </Text>
            ))}
          </View>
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
          text={t('yearInReview.stepsAndSleep', {
            defaultValue: 'Steps and sleep',
          })}
        />
        {totalSteps !== null && (
          <Stat
            value={number(totalSteps)}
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
            label={t('yearInReview.sleepLabel', {
              defaultValue: 'average sleep',
            })}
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
        <View className="flex-row flex-wrap">
          {items.map((item) => (
            <View key={item.label} className="w-1/2 pr-3 pb-4">
              <Text
                className="text-3xl font-extrabold text-text-primary"
                adjustsFontSizeToFit
                numberOfLines={1}
              >
                {item.value}
              </Text>
              <Text className="text-sm text-text-secondary">{item.label}</Text>
            </View>
          ))}
        </View>
      </>
    );
  }

  return null;
}

/** A year told as tap-through slides, in the manner of a status story. */
const YearInReviewScreen: React.FC<
  RootStackScreenProps<'YearInReview'>
> = () => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const today = useToday();
  const textColor = String(useCSSVariable('--color-text-primary'));
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(() => yearInReviewYear(today));
  const query = useQuery({
    queryKey: yearInReviewQueryKey(year),
    queryFn: () => fetchYearInReview(year),
    // Entries change during the year; read it again each time it is opened.
    staleTime: 0,
  });
  const [index, setIndex] = useState(0);
  const data = query.data;
  const slides = data ? yearInReviewSlides(data) : [];
  const current = Math.min(index, slides.length - 1);
  const slide = slides[current];
  const showYear = (next: number) => {
    setYear(next);
    setIndex(0);
  };
  const oldest = year <= currentYear - YEAR_IN_REVIEW_PAST_YEARS;
  const newest = year >= currentYear;

  const header = useScreenHeader({
    title:
      year === currentYear
        ? t('yearInReview.titleSoFar', {
            year,
            defaultValue: 'Your {{year}} so far',
          })
        : t('yearInReview.title', { year, defaultValue: 'Your {{year}}' }),
    left: { kind: 'back' },
  });

  return (
    <View
      className="flex-1 bg-background"
      style={{
        // A soft wash of the slide's colour.
        experimental_backgroundImage: slide
          ? `linear-gradient(180deg, ${YEAR_IN_REVIEW_COLORS[slide]}33 0%, transparent 70%)`
          : undefined,
      }}
    >
      {header}
      <View className="flex-row items-center justify-center gap-6 pt-3">
        <Pressable
          onPress={() => showYear(year - 1)}
          disabled={oldest}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('yearInReview.previousYear', {
            defaultValue: 'Previous year',
          })}
          testID="year-in-review-previous-year"
          style={{ opacity: oldest ? 0.3 : 1 }}
        >
          <Icon name="chevron-back" size={20} color={textColor} />
        </Pressable>
        <Text className="text-base font-semibold text-text-primary">
          {year}
        </Text>
        <Pressable
          onPress={() => showYear(year + 1)}
          disabled={newest}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('yearInReview.nextYear', {
            defaultValue: 'Next year',
          })}
          testID="year-in-review-next-year"
          style={{ opacity: newest ? 0.3 : 1 }}
        >
          <Icon name="chevron-forward" size={20} color={textColor} />
        </Pressable>
      </View>
      {slides.length > 1 && (
        <View className="flex-row gap-1 px-4 pt-3">
          {slides.map((id, i) => (
            <View
              key={id}
              className={`flex-1 h-1 rounded-full ${
                i <= current ? 'bg-text-primary' : 'bg-border-subtle'
              }`}
            />
          ))}
        </View>
      )}
      <ScrollView
        // A new slide starts at its heading.
        key={`${year}-${current}`}
        className="flex-1"
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View
          className="grow justify-center px-6 py-4 gap-6"
          style={{ paddingBottom: insets.bottom + 16 }}
        >
          {query.isPending && <ActivityIndicator />}
          {query.isError && (
            <View className="gap-3 items-start">
              <Text className="text-base text-text-secondary">
                {t('yearInReview.loadError', {
                  defaultValue: 'Could not load your year.',
                })}
              </Text>
              <Button variant="secondary" onPress={() => void query.refetch()}>
                {t('common.retry', { defaultValue: 'Retry' })}
              </Button>
            </View>
          )}
          {data && !slide && (
            <Text className="text-lg text-text-secondary">
              {t('yearInReview.empty', {
                defaultValue: 'Not enough logged yet for this year.',
              })}
            </Text>
          )}
          {data && slide && <Slide slide={slide} data={data} />}
          {slide && !query.isError && (
            // The two sides of the screen are the way through it.
            <View className="absolute inset-0 flex-row">
              <Pressable
                className="flex-1"
                accessibilityRole="button"
                accessibilityLabel={t('yearInReview.previous', {
                  defaultValue: 'Previous slide',
                })}
                onPress={() => setIndex(Math.max(current - 1, 0))}
                testID="year-in-review-previous"
              />
              <Pressable
                className="flex-[2]"
                accessibilityRole="button"
                accessibilityLabel={t('yearInReview.next', {
                  defaultValue: 'Next slide',
                })}
                onPress={() =>
                  setIndex(Math.min(current + 1, slides.length - 1))
                }
                testID="year-in-review-next"
              />
            </View>
          )}
        </View>
        {data && slide ? (
          <View className="px-4" style={{ paddingBottom: insets.bottom }}>
            <ShareRow request={{ kind: 'year', data }} />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
};

export default YearInReviewScreen;
