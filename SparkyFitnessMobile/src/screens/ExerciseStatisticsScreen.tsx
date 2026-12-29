import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  computeTrainingStatus,
  defaultBodyFigure,
  setsForMuscleKey,
  unmappedMuscleSets,
  type BodyFigure,
} from '@workspace/shared';

import { useScreenHeader } from '../hooks/useScreenHeader';
import { useToday } from '../hooks/useDeviceClock';
import { useExerciseDashboard } from '../hooks/useExerciseDashboard';
import { useTrainingConsistency } from '../hooks/useTrainingConsistency';
import { useStrengthVolume } from '../hooks/useStrengthVolume';
import { useCardioSessions } from '../hooks/useCardioSessions';
import { useMobilitySessions } from '../hooks/useMobilitySessions';
import { useRunningTrends } from '../hooks/useRunningTrends';
import { useBestEfforts } from '../hooks/useBestEfforts';
import { usePaceByZone } from '../hooks/usePaceByZone';
import { usePaceZones } from '../hooks/usePaceZones';
import { usePreferences } from '../hooks/usePreferences';
import { useProfile } from '../hooks/useProfile';
import { formatLocalizedNumber } from '../localization';
import { localizeExerciseTaxonomyValue } from '../localization/exerciseTaxonomy';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SegmentedControl from '../components/SegmentedControl';
import ReportRangeControl from '../components/reports/ReportRangeControl';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { ReportSectionKey } from '../constants/reports';
import StatusView from '../components/StatusView';
import CollapsibleSection from '../components/CollapsibleSection';
import RunningFormCard from '../components/exerciseStats/RunningFormCard';
import ExerciseSessionList from '../components/exerciseStats/ExerciseSessionList';
import RunningTrendsCard from '../components/exerciseStats/RunningTrendsCard';
import BestEffortsCard from '../components/exerciseStats/BestEffortsCard';
import PaceByZoneCard from '../components/exerciseStats/PaceByZoneCard';
import TrainingConsistencyCard from '../components/exerciseStats/TrainingConsistencyCard';
import StrengthVolumeCard from '../components/exerciseStats/StrengthVolumeCard';
import PaceZonesCard from '../components/exerciseStats/PaceZonesCard';
import TrainingLoadCard from '../components/exerciseStats/TrainingLoadCard';
import RunEstimatesCard from '../components/exerciseStats/RunEstimatesCard';
import FitnessFatigueCard from '../components/exerciseStats/FitnessFatigueCard';
import SportLoadCard from '../components/exerciseStats/SportLoadCard';
import PowerCurveCard from '../components/exerciseStats/PowerCurveCard';
import Zone2TrendCard from '../components/exerciseStats/Zone2TrendCard';
import TrainingStatusCard from '../components/exerciseStats/TrainingStatusCard';
import WatchTrainingCard from '../components/exerciseStats/WatchTrainingCard';
import { useTrainingCalendar } from '../hooks/useTrainingCalendar';
import { sportLoadRange } from '../utils/trainingCalendar';
import { useTrainingLoad } from '../hooks/useTrainingLoad';
import { useRunEstimates } from '../hooks/useRunEstimates';
import { usePowerCurve } from '../hooks/usePowerCurve';
import { useZone2Trend } from '../hooks/useZone2Trend';
import { useVo2MaxRange } from '../hooks/useVo2MaxRange';
import { useWatchTraining } from '../hooks/useWatchTraining';
import { useFitnessFatigue } from '../hooks/useFitnessFatigue';
import MuscleFigure, {
  MUSCLE_HEAT_COLORS,
} from '../components/exerciseStats/MuscleFigure';
import type { CustomRange, ReportRange } from '../utils/trendRange';
import { getTodayDate } from '../utils/dateUtils';
import { runFormTrend } from '../utils/runningForm';
import { weightFromKg } from '../utils/unitConversions';
import {
  muscleRecoveryRows,
  muscleSetRows,
  rankedMuscleValues,
} from '../utils/exerciseStats';
import type { RootStackScreenProps } from '../types/navigation';

type ExerciseStatisticsScreenProps = RootStackScreenProps<'ExerciseStatistics'>;

type AnalysisSection = 'recovery' | 'variety' | 'volume';
type StatisticsView = 'strength' | 'cardio' | 'mobility';

const muscleLabel = (t: TFunction, name: string) =>
  localizeExerciseTaxonomyValue(t, 'muscle', name);

const recoveryLabel = (t: TFunction, daysAgo: number | null, date: string) => {
  if (daysAgo === null) return date;
  if (daysAgo <= 0) {
    return t('exerciseStatistics.recovery.today', { defaultValue: 'Today' });
  }
  if (daysAgo === 1) {
    return t('exerciseStatistics.recovery.yesterday', {
      defaultValue: 'Yesterday',
    });
  }
  return t('exerciseStatistics.recovery.daysAgo', {
    count: daysAgo,
    defaultValue: '{{count}} days ago',
    defaultValue_one: '{{count}} day ago',
    defaultValue_other: '{{count}} days ago',
  });
};

const StatTile: React.FC<{ label: string; value: string; unit?: string }> = ({
  label,
  value,
  unit,
}) => (
  <View className="flex-1 items-center">
    <Text className="text-text-secondary text-xs mb-1">{label}</Text>
    <Text className="text-text-primary text-lg font-bold">
      {value}
      {unit ? (
        <Text className="text-text-secondary text-xs font-normal"> {unit}</Text>
      ) : null}
    </Text>
  </View>
);

const ValueRow: React.FC<{ label: string; value: string; last?: boolean }> = ({
  label,
  value,
  last,
}) => (
  <View
    className={`flex-row justify-between py-2.5 ${
      last ? '' : 'border-b border-border-subtle'
    }`}
  >
    <Text className="text-text-primary text-sm">{label}</Text>
    <Text className="text-text-secondary text-sm">{value}</Text>
  </View>
);

const ExerciseStatisticsScreen: React.FC<ExerciseStatisticsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const today = useToday();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const defaultRange = useAppPreferencesStore((s) => s.reportDefaultRange);
  const hiddenSections = useAppPreferencesStore((s) => s.hiddenReportSections);
  const isSectionShown = (key: ReportSectionKey) =>
    !hiddenSections.includes(key);
  const [range, setRange] = useState<ReportRange>(defaultRange);
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  const [pickedMuscle, setPickedMuscle] = useState<string | null>(null);
  const togglePickedMuscle = (key: string) =>
    setPickedMuscle((current) => (current === key ? null : key));
  // Starts from the gender stored for BMR. Switching here is a view choice
  // and is never written back to the profile.
  const [chosenFigure, setChosenFigure] = useState<BodyFigure | null>(null);
  const { profile } = useProfile();
  const figure = chosenFigure ?? defaultBodyFigure(profile?.gender);
  const [openSection, setOpenSection] = useState<AnalysisSection | null>(null);
  const [view, setView] = useState<StatisticsView>('strength');

  const header = useScreenHeader({
    title: t('exerciseStatistics.title', {
      defaultValue: 'Exercise Statistics',
    }),
    left: { kind: 'back' },
  });

  const { data, isLoading } = useExerciseDashboard(range, customRange);
  // Under Strength only lifting days count; a walk or stretching does not (#3516).
  const consistency = useTrainingConsistency('strength');
  const strengthVolume = useStrengthVolume();
  const trainingLoad = useTrainingLoad();
  const runEstimates = useRunEstimates();
  const fitnessFatigue = useFitnessFatigue();
  const vo2Max = useVo2MaxRange({
    range: '30d',
    enabled: isSectionShown('exercise.load'),
  });
  const trainingStatus = useMemo(
    () =>
      fitnessFatigue.data
        ? computeTrainingStatus(
            fitnessFatigue.data.fitnessFatigue.points,
            fitnessFatigue.data.fitnessFatigue.status,
            vo2Max.vo2MaxData.map((point) => ({
              day: point.day,
              value: point.vo2max,
            }))
          )
        : null,
    [fitnessFatigue.data, vo2Max.vo2MaxData]
  );
  const watchTraining = useWatchTraining(isSectionShown('exercise.load'));
  const sportRange = sportLoadRange(getTodayDate());
  const sportLoad = useTrainingCalendar(sportRange.start, sportRange.end);
  const cardio = useCardioSessions(range, view === 'cardio', customRange);
  const mobility = useMobilitySessions(range, view === 'mobility', customRange);
  const running = useRunningTrends(view === 'cardio');
  const bestEfforts = useBestEfforts(view === 'cardio');
  const paceByZone = usePaceByZone(view === 'cardio');
  const paceZones = usePaceZones(view === 'cardio');
  const powerCurve = usePowerCurve(view === 'cardio');
  const zone2Trend = useZone2Trend(view === 'cardio');
  const formTrend = useMemo(
    () => runFormTrend(cardio.sessions),
    [cardio.sessions]
  );
  const { preferences } = usePreferences();
  const weightUnit: 'kg' | 'lbs' =
    preferences?.default_weight_unit === 'lbs' ||
    preferences?.default_weight_unit === 'st_lbs'
      ? 'lbs'
      : 'kg';

  const setsByMuscle = useMemo(() => data?.muscleGroupSets ?? {}, [data]);
  const setRows = useMemo(() => muscleSetRows(setsByMuscle), [setsByMuscle]);
  const notOnFigure = useMemo(
    () => unmappedMuscleSets(setsByMuscle),
    [setsByMuscle]
  );
  const recoveryRows = useMemo(
    () => muscleRecoveryRows(data?.recoveryData ?? {}, getTodayDate()),
    [data]
  );
  const varietyRows = useMemo(
    () => rankedMuscleValues(data?.exerciseVarietyData ?? {}),
    [data]
  );
  const volumeRows = useMemo(
    () => rankedMuscleValues(data?.muscleGroupVolume ?? {}),
    [data]
  );

  const selectRange = (next: ReportRange) => {
    setRange(next);
    setPickedMuscle(null);
  };
  const toggleSection = (section: AnalysisSection) =>
    setOpenSection((current) => (current === section ? null : section));

  const setsLabel = (count: number) =>
    t('exerciseStatistics.sets', {
      count,
      formattedCount: formatLocalizedNumber(count),
      defaultValue: '{{formattedCount}} sets',
      defaultValue_one: '{{formattedCount}} set',
      defaultValue_other: '{{formattedCount}} sets',
    });
  const maxRowSets = setRows[0]?.sets ?? 0;
  const hasActivity =
    (data?.keyStats.totalWorkouts ?? 0) > 0 || setRows.length > 0;

  // Fixed windows of their own (28 days, 90 days, eight weeks), so they still
  // have something to say, and the calendar stays reachable, when the selected
  // range holds no workouts.
  const loadSection = isSectionShown('exercise.load') ? (
    <>
      <TrainingLoadCard
        data={trainingLoad.load}
        isLoading={trainingLoad.isLoading}
        isError={trainingLoad.isError}
      />
      <TrainingStatusCard
        result={trainingStatus}
        vo2MaxIsEstimate={vo2Max.isEstimate}
      />
      <FitnessFatigueCard
        data={fitnessFatigue.data}
        isLoading={fitnessFatigue.isLoading}
        isError={fitnessFatigue.isError}
      />
      <WatchTrainingCard summary={watchTraining.summary} />
      <SportLoadCard
        data={sportLoad.data}
        isLoading={sportLoad.isLoading}
        isError={sportLoad.isError}
        onOpenCalendar={() => navigation.navigate('TrainingCalendar')}
      />
      <RunEstimatesCard
        data={runEstimates.data}
        isLoading={runEstimates.isLoading}
        isError={runEstimates.isError}
      />
    </>
  ) : null;

  // Also a fixed window, so it shows when the selected range holds no workouts.
  const volumeCard = isSectionShown('exercise.volume') ? (
    <StrengthVolumeCard
      data={strengthVolume.data}
      isLoading={strengthVolume.isLoading}
      isError={strengthVolume.isError}
    />
  ) : null;

  // Fixed four-month window: independent of the selected range, so it is
  // rendered even when the range holds no sessions.
  const paceBlock = paceByZone.isError ? (
    <StatusView
      inline
      icon="alert-circle"
      iconTone="danger"
      title={t('exerciseStatistics.cardio.paceByZoneFailed', {
        defaultValue: 'Failed to load pace by heart rate zone',
      })}
      subtitle={t('common.connectionRetry', {
        defaultValue: 'Please check your connection and try again.',
      })}
      action={{
        label: t('common.retry', { defaultValue: 'Retry' }),
        onPress: paceByZone.refetch,
      }}
    />
  ) : paceByZone.isLoading ? (
    <StatusView inline loading />
  ) : paceByZone.zones?.some((z) => z.months.some((m) => m.runs > 0)) ? (
    <PaceByZoneCard
      zones={paceByZone.zones}
      distanceUnit={cardio.distanceUnit}
    />
  ) : null;

  const renderCardio = () => {
    if (cardio.isLoading) {
      return <StatusView inline loading />;
    }
    if (cardio.sessions.length === 0) {
      const sessionListState = cardio.isError ? (
        <StatusView
          inline
          icon="alert-circle"
          iconTone="danger"
          title={t('exerciseStatistics.cardio.loadFailed', {
            defaultValue: 'Failed to load cardio sessions',
          })}
          subtitle={t('common.connectionRetry', {
            defaultValue: 'Please check your connection and try again.',
          })}
        />
      ) : (
        <StatusView
          inline
          icon="exercise-running"
          iconTone="muted"
          title={t('exerciseStatistics.cardio.empty', {
            defaultValue: 'No cardio workouts in this range',
          })}
        />
      );
      return (
        <>
          {paceBlock}
          <PowerCurveCard data={powerCurve.data} />
          {/* A fixed 12-week window, so a run outside the range still counts. */}
          <Zone2TrendCard trend={zone2Trend.data} />
          {sessionListState}
        </>
      );
    }
    return (
      <>
        {running.trends && running.trends.totalRuns > 0 ? (
          <RunningTrendsCard
            trends={running.trends}
            raceTimes={running.raceTimes}
            distanceUnit={cardio.distanceUnit}
          />
        ) : null}
        <Zone2TrendCard trend={zone2Trend.data} />
        {bestEfforts.efforts.length > 0 ? (
          <BestEffortsCard
            efforts={bestEfforts.efforts}
            distanceUnit={cardio.distanceUnit}
            runsAnalyzed={bestEfforts.runsAnalyzed}
            truncated={bestEfforts.truncated}
          />
        ) : bestEfforts.isLoading ? (
          <StatusView inline loading />
        ) : bestEfforts.isError ? (
          <StatusView
            inline
            icon="alert-circle"
            iconTone="danger"
            title={t('exerciseStatistics.cardio.bestEfforts.loadFailed', {
              defaultValue: 'Failed to load best efforts',
            })}
            subtitle={t('common.connectionRetry', {
              defaultValue: 'Please check your connection and try again.',
            })}
          />
        ) : null}
        {paceBlock}
        <PowerCurveCard data={powerCurve.data} />
        {paceZones.result ? (
          <PaceZonesCard
            result={paceZones.result}
            distanceUnit={cardio.distanceUnit}
          />
        ) : null}
        <RunningFormCard trend={formTrend} distanceUnit={cardio.distanceUnit} />
        <Text className="text-text-secondary text-xs mb-3">
          {t('exerciseStatistics.cardio.hint', {
            defaultValue: 'Tap a workout for its route and heart rate.',
          })}
        </Text>
        <ExerciseSessionList
          kind="cardio"
          sessions={cardio.sessions}
          distanceUnit={cardio.distanceUnit}
          today={today}
          hasMore={cardio.hasNextPage}
          isLoadingMore={cardio.isFetchingNextPage}
          onLoadMore={() => void cardio.fetchNextPage()}
          onOpen={(session) =>
            navigation.navigate('CardioSession', {
              session,
              distanceUnit: cardio.distanceUnit,
            })
          }
        />
      </>
    );
  };

  const renderMobility = () => {
    if (mobility.isLoading) return <StatusView inline loading />;

    return (
      <>
        {mobility.isError ? (
          <StatusView
            inline
            icon="alert-circle"
            iconTone="danger"
            title={t('exerciseStatistics.mobility.loadFailed', {
              defaultValue: 'Failed to load mobility sessions',
            })}
            action={{
              label: t('common.retry', { defaultValue: 'Retry' }),
              onPress: () =>
                void (mobility.isFetchNextPageError
                  ? mobility.fetchNextPage()
                  : mobility.refetch()),
            }}
          />
        ) : null}
        {mobility.sessions.length > 0 ? (
          <ExerciseSessionList
            kind="mobility"
            sessions={mobility.sessions}
            today={today}
            hasMore={mobility.hasNextPage}
            isLoadingMore={mobility.isFetchingNextPage}
            onLoadMore={() => void mobility.fetchNextPage()}
          />
        ) : !mobility.isError ? (
          <StatusView
            inline
            title={t('exerciseStatistics.mobility.empty', {
              defaultValue: 'No mobility sessions in this range',
            })}
          />
        ) : null}
      </>
    );
  };

  const renderBody = () => {
    if (isLoading) {
      return <StatusView inline loading />;
    }
    // A failed focus refetch keeps the cached range, so only an empty cache
    // is an error worth replacing the screen for.
    if (!data) {
      // The weekly volume card reads its own fixed window, so it stays
      // available when the range request fails.
      return (
        <>
          <StatusView
            inline
            icon="alert-circle"
            iconTone="danger"
            title={t('exerciseStatistics.states.loadFailed', {
              defaultValue: 'Failed to load exercise statistics',
            })}
            subtitle={t('common.connectionRetry', {
              defaultValue: 'Please check your connection and try again.',
            })}
          />
          {volumeCard}
        </>
      );
    }
    if (!hasActivity) {
      return (
        <>
          <StatusView
            inline
            icon="exercise-weights"
            iconTone="muted"
            title={t('exerciseStatistics.states.empty', {
              defaultValue: 'No workouts in this range',
            })}
            subtitle={t('exerciseStatistics.states.emptyHint', {
              defaultValue:
                'Log a workout and its sets will show up here by muscle.',
            })}
          />
          {loadSection}
          {volumeCard}
        </>
      );
    }

    return (
      <>
        {isSectionShown('exercise.overview') ? (
          <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm flex-row">
            <StatTile
              label={t('exerciseStatistics.stats.workouts', {
                defaultValue: 'Workouts',
              })}
              value={formatLocalizedNumber(data.keyStats.totalWorkouts)}
            />
            <StatTile
              label={t('exerciseStatistics.stats.volume', {
                defaultValue: 'Volume',
              })}
              value={formatLocalizedNumber(
                Math.round(weightFromKg(data.keyStats.totalVolume, weightUnit))
              )}
              unit={weightUnit}
            />
            <StatTile
              label={t('exerciseStatistics.stats.reps', {
                defaultValue: 'Reps',
              })}
              value={formatLocalizedNumber(data.keyStats.totalReps)}
            />
          </View>
        ) : null}

        {isSectionShown('exercise.setsPerMuscle') ? (
          <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
            <Text className="text-text-primary text-base font-bold">
              {t('exerciseStatistics.setsPerMuscle.title', {
                defaultValue: 'Sets per Muscle',
              })}
            </Text>
            <Text className="text-text-secondary text-xs mt-0.5 mb-3">
              {t('exerciseStatistics.setsPerMuscle.subtitle', {
                defaultValue: 'Working sets on primary muscles in this range',
              })}
            </Text>
            {setRows.length === 0 ? (
              <Text className="text-text-secondary text-sm">
                {t('exerciseStatistics.setsPerMuscle.none', {
                  defaultValue: 'No working sets with a primary muscle yet.',
                })}
              </Text>
            ) : (
              setRows.map((row) => (
                // A figure muscle's row picks it on the figure too. The figure's
                // regions are too small and repeated (left, right, front, back)
                // to be screen-reader targets, so the rows are.
                <Pressable
                  key={row.key}
                  className="mb-2.5"
                  disabled={!row.onFigure}
                  onPress={() => togglePickedMuscle(row.key)}
                  accessibilityRole={row.onFigure ? 'button' : undefined}
                  accessibilityState={
                    row.onFigure
                      ? { selected: pickedMuscle === row.key }
                      : undefined
                  }
                  testID={`muscle-row-${row.key}`}
                >
                  <View className="flex-row justify-between mb-1">
                    <Text
                      className={`text-sm text-text-primary ${
                        pickedMuscle === row.key ? 'font-semibold' : ''
                      }`}
                    >
                      {muscleLabel(t, row.name)}
                    </Text>
                    <Text className="text-text-secondary text-sm">
                      {setsLabel(row.sets)}
                    </Text>
                  </View>
                  <View className="h-1.5 rounded-full bg-progress-track overflow-hidden">
                    <View
                      className="h-1.5 rounded-full bg-exercise"
                      style={{
                        width: `${maxRowSets > 0 ? (row.sets / maxRowSets) * 100 : 0}%`,
                      }}
                    />
                  </View>
                </Pressable>
              ))
            )}
          </View>
        ) : null}

        {isSectionShown('exercise.heatMap') ? (
          <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm items-center">
            <Text className="text-text-primary text-base font-bold self-start">
              {t('exerciseStatistics.heatMap.title', {
                defaultValue: 'Muscle Heat Map',
              })}
            </Text>
            <Text className="text-text-secondary text-xs mt-0.5 mb-3 self-start">
              {t('exerciseStatistics.heatMap.subtitle', {
                defaultValue: 'Front and back, tinted by working sets',
              })}
            </Text>
            <View className="self-stretch mb-3">
              <SegmentedControl
                segments={[
                  {
                    key: 'male',
                    label: t('exerciseStatistics.heatMap.male', {
                      defaultValue: 'Male',
                    }),
                  },
                  {
                    key: 'female',
                    label: t('exerciseStatistics.heatMap.female', {
                      defaultValue: 'Female',
                    }),
                  },
                ]}
                activeKey={figure}
                onSelect={(next) => {
                  setChosenFigure(next);
                  setPickedMuscle(null);
                }}
              />
            </View>
            <MuscleFigure
              figure={figure}
              setsByMuscle={setsByMuscle}
              selectedKey={pickedMuscle}
              onSelect={togglePickedMuscle}
              accessibilityLabel={t('exerciseStatistics.heatMap.a11y', {
                defaultValue:
                  'Body figure tinted by working sets. The same counts are listed under Sets per Muscle, where selecting a muscle highlights it here.',
              })}
            />
            {pickedMuscle ? (
              <Pressable
                onPress={() => setPickedMuscle(null)}
                accessibilityRole="button"
                accessibilityLiveRegion="polite"
                className="mt-3 rounded-full border border-border-subtle bg-raised px-3 py-1.5"
              >
                <Text className="text-sm text-text-primary">
                  <Text className="font-semibold">
                    {muscleLabel(t, pickedMuscle)}
                  </Text>
                  <Text className="text-text-secondary">
                    {' · '}
                    {setsLabel(setsForMuscleKey(pickedMuscle, setsByMuscle))}
                  </Text>
                </Text>
              </Pressable>
            ) : (
              <Text className="mt-3 text-xs text-text-muted">
                {t('exerciseStatistics.heatMap.tap', {
                  defaultValue: 'Tap a muscle',
                })}
              </Text>
            )}
            <View className="flex-row items-center mt-3">
              <Text className="text-xs text-text-muted mr-1.5">
                {t('exerciseStatistics.heatMap.fewer', {
                  defaultValue: 'Fewer',
                })}
              </Text>
              <View className="w-3 h-3 rounded-sm mr-1 bg-progress-track" />
              {MUSCLE_HEAT_COLORS.map((color) => (
                <View
                  key={color}
                  className="w-3 h-3 rounded-sm mr-1"
                  style={{ backgroundColor: color }}
                />
              ))}
              <Text className="text-xs text-text-muted ml-0.5">
                {t('exerciseStatistics.heatMap.more', { defaultValue: 'More' })}
              </Text>
            </View>
            {notOnFigure.length > 0 ? (
              <View className="self-stretch mt-4">
                <Text className="text-xs uppercase text-text-muted mb-1">
                  {t('exerciseStatistics.heatMap.notOnFigure', {
                    defaultValue: 'Not on the figure',
                  })}
                </Text>
                {notOnFigure.map((row, index) => (
                  <ValueRow
                    key={row.muscle}
                    label={muscleLabel(t, row.muscle)}
                    value={setsLabel(row.sets)}
                    last={index === notOnFigure.length - 1}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {loadSection}

        {isSectionShown('exercise.consistency') ? (
          <TrainingConsistencyCard
            data={consistency.data}
            isLoading={consistency.isLoading}
            isError={consistency.isError}
          />
        ) : null}

        {volumeCard}

        {isSectionShown('exercise.analysis') ? (
          <>
            <Text className="text-text-primary text-base font-bold mt-2">
              {t('exerciseStatistics.analysis.title', {
                defaultValue: 'More Analysis',
              })}
            </Text>
            <CollapsibleSection
              title={t('exerciseStatistics.analysis.recovery', {
                defaultValue: 'Last Trained',
              })}
              expanded={openSection === 'recovery'}
              onToggle={() => toggleSection('recovery')}
              itemCount={recoveryRows.length}
            >
              {recoveryRows.map((row, index) => (
                <ValueRow
                  key={row.name}
                  label={muscleLabel(t, row.name)}
                  value={recoveryLabel(t, row.daysAgo, row.lastDate)}
                  last={index === recoveryRows.length - 1}
                />
              ))}
            </CollapsibleSection>
            <CollapsibleSection
              title={t('exerciseStatistics.analysis.variety', {
                defaultValue: 'Exercise Variety',
              })}
              expanded={openSection === 'variety'}
              onToggle={() => toggleSection('variety')}
              itemCount={varietyRows.length}
            >
              {varietyRows.map((row, index) => (
                <ValueRow
                  key={row.name}
                  label={muscleLabel(t, row.name)}
                  value={t('exerciseStatistics.analysis.exerciseCount', {
                    count: row.value,
                    defaultValue: '{{count}} exercises',
                    defaultValue_one: '{{count}} exercise',
                    defaultValue_other: '{{count}} exercises',
                  })}
                  last={index === varietyRows.length - 1}
                />
              ))}
            </CollapsibleSection>
            <CollapsibleSection
              title={t('exerciseStatistics.analysis.volume', {
                defaultValue: 'Volume by Muscle',
              })}
              expanded={openSection === 'volume'}
              onToggle={() => toggleSection('volume')}
              itemCount={volumeRows.length}
            >
              {volumeRows.map((row, index) => (
                <ValueRow
                  key={row.name}
                  label={muscleLabel(t, row.name)}
                  value={`${formatLocalizedNumber(
                    Math.round(weightFromKg(row.value, weightUnit))
                  )} ${weightUnit}`}
                  last={index === volumeRows.length - 1}
                />
              ))}
            </CollapsibleSection>
          </>
        ) : null}
      </>
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View className="mb-4">
          <ReportRangeControl
            range={range}
            onRangeChange={selectRange}
            customRange={customRange}
            onCustomRangeChange={setCustomRange}
          />
        </View>
        <View className="mb-4">
          <SegmentedControl
            segments={[
              {
                key: 'strength',
                label: t('exerciseStatistics.views.strength', {
                  defaultValue: 'Strength',
                }),
              },
              {
                key: 'cardio',
                label: t('exerciseStatistics.views.cardio', {
                  defaultValue: 'Cardio',
                }),
              },
              {
                key: 'mobility',
                label: t('exerciseStatistics.views.mobility', {
                  defaultValue: 'Mobility',
                }),
              },
            ]}
            activeKey={view}
            onSelect={setView}
          />
        </View>
        {view === 'strength' && renderBody()}
        {view === 'cardio' && renderCardio()}
        {view === 'mobility' && renderMobility()}
      </ScrollView>
    </View>
  );
};

export default ExerciseStatisticsScreen;
