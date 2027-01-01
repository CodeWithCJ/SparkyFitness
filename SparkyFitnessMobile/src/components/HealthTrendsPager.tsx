import React, { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import PagerView from 'react-native-pager-view';
import {
  HEALTH_TREND_REPORT_LINKS,
  type HealthTrendKey,
} from '../constants/healthTrends';
import { TREND_RANGE_DAYS } from '../utils/trendRange';
import type {
  CaloriesTrendSeries,
  HeartRateTrendSeries,
  SleepTrendSeries,
} from '../hooks/useHealthTrends';
import type {
  StepsDataPoint,
  WeightDataPoint,
} from '../hooks/useMeasurementsRange';
import {
  hasNoMeasuredExpenditure,
  type AdaptiveTdeeRangeRow,
  type CustomReportResponse,
  type WeightTrendOptions,
} from '@workspace/shared';
import type { MoodDataPoint } from '../hooks/useMood';
import type {
  BloodPressureTrendPoint,
  HealthTrendDateRange,
  HealthTrendSeries,
  HydrationDataPoint,
  Vo2MaxDataPoint,
} from '../types/healthTrends';
import CaloriesBarChart from './CaloriesBarChart';
import HydrationBarChart from './HydrationBarChart';
import SleepTimelineChart, {
  type SleepTimelineChartNavigation,
} from './SleepTimelineChart';
import StepsBarChart from './StepsBarChart';
import Vo2MaxLineChart from './Vo2MaxLineChart';
import WeightLineChart from './WeightLineChart';
import HeartRateLineChart from './HeartRateLineChart';
import MoodLineChart from './MoodLineChart';
import BloodPressureLineChart from './BloodPressureLineChart';
import ExpenditureLineChart from './ExpenditureLineChart';
import CustomReportTrendPage from './reports/CustomReportTrendPage';
import { customReportPageKey } from '../utils/pinnedCustomReports';

type HealthTrendsPagerProps = {
  steps: HealthTrendSeries<StepsDataPoint> & {
    stepsGoals?: (number | null)[];
  };
  weight: HealthTrendSeries<WeightDataPoint>;
  sleep: SleepTrendSeries;
  hydration: HealthTrendSeries<HydrationDataPoint>;
  calories: CaloriesTrendSeries;
  heartRate?: HeartRateTrendSeries;
  /** Optional so a caller that predates the trend still renders; absent reads as no data. */
  vo2max?: HealthTrendSeries<Vo2MaxDataPoint>;
  /** Optional so a caller that predates the trend still renders; absent reads as no data. */
  mood?: HealthTrendSeries<MoodDataPoint>;
  /** Optional so a caller that predates the trend still renders; absent reads as no data. */
  bloodPressure?: HealthTrendSeries<BloodPressureTrendPoint>;
  expenditure?: HealthTrendSeries<AdaptiveTdeeRangeRow>;
  range: HealthTrendDateRange;
  weightUnit: string;
  waterUnit: string;
  /** The live target weight. `target_weight` has no per-day history anywhere in the
   * schema (a single scalar profile field), so this stays a flat line across the whole
   * window by necessity -- there is nothing to step between. */
  weightGoal?: number | null;
  /** How the weight trend is smoothed (the account's choice); the 7-day average when absent. */
  weightTrendOptions?: WeightTrendOptions;
  /** The resolved hydration goal for each day in the window, same order as
   * `hydration.data`, stepping to a new value on the day it actually changed. */
  hydrationGoals?: (number | null)[];
  /** The resolved calorie goal for each day in the window, same order as
   * `calories.data`, stepping to a new value on the day it actually changed. */
  calorieGoals?: (number | null)[];
  visibleTrends: readonly HealthTrendKey[];
  /** Pinned custom reports, one page each after the built-in graphs, in the order pinned. */
  customReports?: readonly CustomReportResponse[];
  activePage: number;
  onPageSelected: (page: number) => void;
  navigation: SleepTimelineChartNavigation;
};

type HealthTrendPage = {
  key: string;
  content: React.ReactElement;
};

/**
 * Sized to the tallest page, which is Sleep: it stacks two stat tiles, a subtitle line, a
 * 150px plot, an x-axis row, and a legend, where the bar trends carry a single tooltip
 * line above their plot. The pager takes the max rather than letting the sleep card clip.
 */
const PAGER_HEIGHT = 350;

/** The pager's height while it holds the expenditure page, whose legend and limit note need more room. */
const EXPENDITURE_PAGER_HEIGHT = 420;

/** The pager's height while it holds a pinned custom report, whose held-day tooltip lists up to six series above a wrapping legend. */
const CUSTOM_REPORT_PAGER_HEIGHT = 480;

const shouldShowTrend = <TPoint,>(series: HealthTrendSeries<TPoint>): boolean =>
  series.isLoading || series.isError || series.data.length > 0;

const NO_CUSTOM_REPORTS: readonly CustomReportResponse[] = [];

const NO_VO2MAX: HealthTrendSeries<Vo2MaxDataPoint> = {
  data: [],
  isLoading: false,
  isError: false,
};

const NO_HEART_RATE: HeartRateTrendSeries = {
  data: [],
  isLoading: false,
  isError: false,
  averageRestingHr: null,
  minRestingHr: null,
  maxRestingHr: null,
};

const NO_BLOOD_PRESSURE: HealthTrendSeries<BloodPressureTrendPoint> = {
  data: [],
  isLoading: false,
  isError: false,
};

const NO_MOOD: HealthTrendSeries<MoodDataPoint> = {
  data: [],
  isLoading: false,
  isError: false,
};

const NO_EXPENDITURE: HealthTrendSeries<AdaptiveTdeeRangeRow> = {
  data: [],
  isLoading: false,
  isError: false,
};

const HealthTrendsPager: React.FC<HealthTrendsPagerProps> = ({
  steps,
  weight,
  sleep,
  hydration,
  calories,
  heartRate = NO_HEART_RATE,
  vo2max = NO_VO2MAX,
  mood = NO_MOOD,
  bloodPressure = NO_BLOOD_PRESSURE,
  expenditure = NO_EXPENDITURE,
  range,
  weightUnit,
  waterUnit,
  weightGoal,
  weightTrendOptions,
  hydrationGoals,
  calorieGoals,
  visibleTrends,
  customReports = NO_CUSTOM_REPORTS,
  activePage,
  onPageSelected,
  navigation,
}) => {
  const { t } = useTranslation();

  // A graph with no dedicated report (vo2max has none, and pinned custom reports are
  // handled separately) gets no handler, so its chart hides the See More link.
  const seeMoreHandler = useCallback(
    (key: HealthTrendKey): (() => void) | undefined => {
      const reportRoute = HEALTH_TREND_REPORT_LINKS[key];
      if (!reportRoute) return undefined;
      return () => {
        const params =
          reportRoute === 'BloodPressure'
            ? { initialDays: TREND_RANGE_DAYS[range] }
            : { range };
        // `navigation.navigate`'s overloads resolve per-route-name; a route name read
        // from the report-links map can't line up with one specific overload, so the
        // call is made through a plain, narrowed signature instead.
        (
          navigation.navigate as (
            screen: string,
            params?: Record<string, unknown>
          ) => void
        )(reportRoute, params);
      };
    },
    [navigation, range]
  );

  const renderTrend: Record<HealthTrendKey, () => React.ReactElement> = {
    steps: () => (
      <StepsBarChart
        {...steps}
        range={range}
        onSeeMore={seeMoreHandler('steps')}
      />
    ),
    weight: () => (
      <WeightLineChart
        {...weight}
        range={range}
        unit={weightUnit}
        goal={weightGoal}
        trendOptions={weightTrendOptions}
        onSeeMore={seeMoreHandler('weight')}
      />
    ),
    sleep: () => (
      <SleepTimelineChart
        {...sleep}
        range={range}
        navigation={navigation}
        onSeeMore={seeMoreHandler('sleep')}
      />
    ),
    hydration: () => (
      <HydrationBarChart
        {...hydration}
        range={range}
        unit={waterUnit}
        goals={hydrationGoals}
        onSeeMore={seeMoreHandler('hydration')}
      />
    ),
    calories: () => (
      <CaloriesBarChart
        {...calories}
        range={range}
        goals={calorieGoals}
        onSeeMore={seeMoreHandler('calories')}
      />
    ),
    heartRate: () => (
      <HeartRateLineChart
        {...heartRate}
        range={range}
        onSeeMore={seeMoreHandler('heartRate')}
      />
    ),
    vo2max: () => <Vo2MaxLineChart {...vo2max} range={range} />,
    mood: () => (
      <MoodLineChart
        {...mood}
        range={range}
        title={t('charts.mood.title', { defaultValue: 'Mood' })}
        onSeeMore={seeMoreHandler('mood')}
      />
    ),
    bloodPressure: () => (
      <BloodPressureLineChart
        {...bloodPressure}
        range={range}
        onSeeMore={seeMoreHandler('bloodPressure')}
      />
    ),
    expenditure: () => (
      <ExpenditureLineChart
        data={expenditure.data}
        isLoading={expenditure.isLoading}
        isError={expenditure.isError}
        xLabels={range === '7d' ? '7d' : '30d90d'}
        compact
        onSeeMore={seeMoreHandler('expenditure')}
      />
    ),
  };

  const hasTrendData: Record<HealthTrendKey, () => boolean> = {
    steps: () => shouldShowTrend(steps),
    weight: () => shouldShowTrend(weight),
    // Sleep cannot use `shouldShowTrend`: its `data` is padded to one entry per day in the
    // window, so it is never empty and the page would show for users with no sleep at all.
    sleep: () => sleep.isLoading || sleep.isError || sleep.nightsWithData > 0,
    // Hydration cannot use `shouldShowTrend` either: `useHydrationRange` zero-fills every
    // day in the window, so `data` is never empty and the page would show for users who
    // have never logged water. A day of zero is real data; a window of them is not.
    hydration: () =>
      hydration.isLoading ||
      hydration.isError ||
      hydration.data.some((point) => point.milliliters > 0),
    // Same reasoning as hydration: `useCaloriesRange` zero-fills every day too.
    calories: () =>
      calories.isLoading ||
      calories.isError ||
      calories.data.some((point) => point.calories > 0),
    // Wearable-synced metrics wait for readings so users without them see no empty error card
    heartRate: () => heartRate.isLoading || heartRate.data.length > 0,
    vo2max: () => vo2max.data.length > 0,
    mood: () => shouldShowTrend(mood),
    // Waits for readings, like VO2 max, so a person who never logs one sees no empty card.
    bloodPressure: () => bloodPressure.data.length > 0,
    // Waits until the estimate has something learned from the person's own logs: a range
    // of formula baselines is not worth a page, and the empty state lives in the report.
    expenditure: () =>
      expenditure.isLoading ||
      (!expenditure.isError &&
        expenditure.data.length > 0 &&
        !hasNoMeasuredExpenditure(expenditure.data)),
  };

  // A trend the user configured to show but that has no data for in this window still hides itself
  const keysWithData = visibleTrends.filter((key) => hasTrendData[key]());
  // VO2 max, heart rate, blood pressure and expenditure wait for readings, so an empty one is never the
  // fallback page.
  const keysToRender =
    keysWithData.length > 0
      ? keysWithData
      : customReports.length > 0
        ? []
        : visibleTrends
            .filter(
              (key) =>
                key !== 'vo2max' &&
                key !== 'heartRate' &&
                key !== 'bloodPressure' &&
                key !== 'expenditure'
            )
            .slice(0, 1);

  // A pinned report asks for its own data inside its page, so it always has a page: an
  // empty window reads as such there. The built-in graphs' fallback page is only for
  // when none of them has data and no custom page can stand in.
  const pages: HealthTrendPage[] = [
    ...keysToRender.map((key) => ({
      key: key as string,
      content: renderTrend[key](),
    })),
    ...customReports.map((report) => ({
      key: customReportPageKey(report.id),
      content: <CustomReportTrendPage report={report} range={range} />,
    })),
  ];

  const pagerRef = useRef<PagerView>(null);

  const handlePageSelected = useCallback(
    (e: { nativeEvent: { position: number } }) => {
      onPageSelected(e.nativeEvent.position);
    },
    [onPageSelected]
  );

  // Clamp so the active dot stays in range when a page disappears
  const clampedPage = Math.min(activePage, pages.length - 1);

  const pageKeySignature = pages.map((page) => page.key).join('|');
  const pageKeySignatureRef = useRef(pageKeySignature);
  const selectedKeyRef = useRef<string | null>(null);

  // Which trend the user is on has to be remembered by key, because an index does not
  // survive the list changing shape underneath them.
  //
  // Three ways it changes: a trend disappears (a 403 arrives) and every later index shifts
  // down; a trend appears *earlier* in the order and every later index shifts up; or the
  // user reorders or hides graphs in Dashboard Settings. The second is routine — weight
  // hides itself until the window holds a weigh-in, so logging one turns [steps, sleep]
  // into [steps, weight, sleep] on the next focus refetch. Index 1 was Sleep and is now
  // Weight, so the chart under the user silently changes to one they did not ask for.
  //
  // Re-resolving the remembered key covers all three: it finds the page's new home when it
  // moved, and falls back to clamping only when the page is genuinely gone. The result
  // goes to the native pager and to the dashboard's `chartPage`, since correcting the
  // indicator alone would leave those two disagreeing with the visible chart.
  useEffect(() => {
    const pageKeys = pageKeySignature.split('|');

    // Same pages as last time, so `activePage` is the user's own doing and defines the
    // selection — this is also the mount case, and how a swipe is recorded.
    if (pageKeySignatureRef.current === pageKeySignature) {
      selectedKeyRef.current = pageKeys[activePage] ?? null;
      return;
    }
    pageKeySignatureRef.current = pageKeySignature;

    const rememberedKey = selectedKeyRef.current;
    const rememberedIndex =
      rememberedKey === null ? -1 : pageKeys.indexOf(rememberedKey);
    const nextPage =
      rememberedIndex >= 0
        ? rememberedIndex
        : Math.min(activePage, pageKeys.length - 1);

    selectedKeyRef.current = pageKeys[nextPage] ?? null;
    if (nextPage === activePage) return;

    pagerRef.current?.setPageWithoutAnimation(nextPage);
    onPageSelected(nextPage);
  }, [activePage, pageKeySignature, onPageSelected]);

  if (pages.length === 0) {
    return (
      <View className="bg-surface rounded-xl p-6 my-2 shadow-sm">
        <Text className="text-text-muted text-sm text-center">
          {visibleTrends.length > 0
            ? t('charts.noTrendData', {
                defaultValue: 'No data to graph yet.',
              })
            : t('charts.allTrendsHidden', {
                defaultValue:
                  'All graphs are hidden. Choose which to show in Dashboard Settings.',
              })}
        </Text>
      </View>
    );
  }

  if (pages.length === 1) {
    return <>{pages[0].content}</>;
  }

  return (
    <>
      <PagerView
        ref={pagerRef}
        style={{
          height:
            customReports.length > 0
              ? CUSTOM_REPORT_PAGER_HEIGHT
              : keysToRender.includes('expenditure')
                ? EXPENDITURE_PAGER_HEIGHT
                : PAGER_HEIGHT,
        }}
        initialPage={clampedPage}
        onPageSelected={handlePageSelected}
      >
        {pages.map((page) => (
          <View key={page.key}>{page.content}</View>
        ))}
      </PagerView>

      <View style={styles.dots}>
        {pages.map((page, index) => (
          <View
            key={page.key}
            testID={`health-trends-dot-${index}`}
            accessibilityState={{ selected: index === clampedPage }}
            className={`w-2 h-2 rounded-full mx-1 ${
              index === clampedPage ? 'bg-accent-primary' : 'bg-border'
            }`}
          />
        ))}
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 4,
  },
});

export default HealthTrendsPager;
