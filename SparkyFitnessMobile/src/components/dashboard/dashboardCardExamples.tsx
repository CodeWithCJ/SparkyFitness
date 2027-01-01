import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BowelDaySummaryResponse } from '@workspace/shared';
import { useCSSVariable } from 'uniwind';
import { addDays } from '../../utils/dateUtils';
import { formatLocalizedTimeOfDay } from '../../utils/medicationScheduleLocalization';
import { formatLocalizedNumber, useAppLocale } from '../../localization';
import { getNutrientLabel } from '../../constants/nutrients';
import type { DashboardCardInstance } from '../../utils/dashboardLayout';
import { dashboardCardDefinition } from '../../constants/dashboardCards';
import { getLabMarkerLabels } from '../../utils/labMarkerLabels';
import BloodAlcoholCard from '../BloodAlcoholCard';
import CaffeineCard from '../CaffeineCard';
import CalorieRingCard from '../CalorieRingCard';
import ExerciseProgressCard from '../ExerciseProgressCard';
import HydrationGauge from '../HydrationGauge';
import MacroCard from '../MacroCard';
import { BowelCardView } from '../bowel/BowelCard';
import { LabResultsCardView } from '../labs/LabResultsCard';
import { MindfulnessCard } from '../mindfulness/MindfulnessCard';
import { OralCareCardView } from '../oralCare/OralCareCard';
import { TrainingLoadDashboardView } from '../TrainingLoadDashboardCard';
import { DailyScoresView } from './cards/dailyScores/DailyScoresDashboardCard';
import DashboardCardPreview from './DashboardCardPreview';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import { CycleCardRingContent } from '../CycleCard';
import { FastingIdleCardView } from '../FastingCard';
import HealthTrendsPager from '../HealthTrendsPager';
import type { SleepTimelineChartNavigation } from '../SleepTimelineChart';
import Icon from '../Icon';
import { MedicationsCardFrame } from '../MedicationsCard';
import DoseRow from '../medications/DoseRow';
import { ProgressPhotoThumbnailCard } from '../ProgressPhotosCard';
import { RoutinesCardView } from '../RoutinesCard';
import SegmentedControl from '../SegmentedControl';
import { ChallengesCardFrame } from '../challenges/ChallengesCard';
import DashboardNutrientsFrame from './DashboardNutrientsFrame';

const noop = () => {};

function NutrientsExample() {
  const { t } = useTranslation();
  const [protein, carbs, fat, fiber, overfill] = useCSSVariable([
    '--color-macro-protein',
    '--color-macro-carbs',
    '--color-macro-fat',
    '--color-macro-fiber',
    '--color-progress-overfill',
  ]) as string[];
  const values = [
    { key: 'protein', consumed: 72, goal: 110, color: protein },
    { key: 'carbs', consumed: 145, goal: 225, color: carbs },
    { key: 'fat', consumed: 49, goal: 70, color: fat },
    { key: 'dietary_fiber', consumed: 19, goal: 30, color: fiber },
  ] as const;

  return (
    <DashboardNutrientsFrame>
      {(widthClassName) =>
        values.map(({ key, ...values }) => (
          <MacroCard
            key={key}
            {...values}
            widthClassName={widthClassName}
            label={getNutrientLabel(t, key)}
            overfillColor={overfill}
            unit="g"
          />
        ))
      }
    </DashboardNutrientsFrame>
  );
}

function LabResultsExample({ date }: { date: string }) {
  const { t } = useTranslation();
  const labels = getLabMarkerLabels(t);
  const values = [
    { key: 'fasting_glucose', unit: 'mg/dL', value: 91, low: 70, high: 99 },
    { key: 'hdl', unit: 'mg/dL', value: 56, low: 40, high: null },
  ] as const;
  return (
    <LabResultsCardView
      markers={values.map(({ key, unit, value, low, high }) => ({
        id: key,
        markerKey: key,
        markerId: null,
        name: labels[key],
        unit,
        ref_range_low: low,
        ref_range_high: high,
        ref_range_unit: unit,
        latest: {
          id: key,
          marker_key: key,
          custom_marker_id: null,
          entry_date: date,
          value_numeric: value,
          value_text: null,
          unit,
          ref_range_low: low,
          ref_range_high: high,
          lab_name: null,
          notes: null,
          source: 'manual',
          user_id: 'sample',
          created_at: date,
          updated_at: date,
        },
      }))}
    />
  );
}

function CycleExample({ date }: { date: string }) {
  const { t } = useTranslation();
  const { discreetMode } = useDiscreetMode();
  const wellness = t('cycleCard.mode.wellness', { defaultValue: 'Wellness' });
  return (
    <View className="bg-surface rounded-xl p-4 mb-3 shadow-sm">
      {discreetMode ? (
        <Text className="text-md font-bold text-text-secondary">
          {wellness}
        </Text>
      ) : (
        <CycleCardRingContent
          title={t('cycleCard.mode.cycle', { defaultValue: 'Cycle Tracking' })}
          info={{
            day: 8,
            phase: 'follicular',
            avgCycleLength: 28,
            avgPeriodLength: 5,
            fertileStartDay: 10,
            fertileEndDay: 15,
            ovulationDay: 14,
            nextPeriodStart: addDays(date, 21),
            daysLate: 0,
          }}
        />
      )}
    </View>
  );
}

function MedicationsExample() {
  const { t } = useTranslation();
  const locale = useAppLocale();
  return (
    <MedicationsCardFrame>
      <DoseRow
        kind="scheduled"
        status="taken"
        title={t('dashboardPages.sampleMorningMedication', {
          defaultValue: 'Morning medication',
        })}
        time={formatLocalizedTimeOfDay('08:30', locale)}
        onToggle={noop}
        onTake={noop}
        onSkip={noop}
      />
      <DoseRow
        kind="scheduled"
        status="pending"
        title={t('dashboardPages.sampleEveningMedication', {
          defaultValue: 'Evening medication',
        })}
        time={formatLocalizedTimeOfDay('19:00', locale)}
        onToggle={noop}
        onTake={noop}
        onSkip={noop}
      />
    </MedicationsCardFrame>
  );
}

function RoutinesExample() {
  const { t } = useTranslation();
  const names = [
    t('dashboardPages.sampleMorningRoutine', { defaultValue: 'Morning walk' }),
    t('dashboardPages.sampleEveningRoutine', {
      defaultValue: 'Evening stretch',
    }),
  ];
  return (
    <RoutinesCardView
      routines={names.map((name, index) => ({
        id: `sample-${index}`,
        name,
        display_name: null,
        routine_group: null,
        notes: null,
        schedule_type: 'daily',
        schedule_days_of_week: null,
        schedule_interval_days: null,
        schedule_start_date: null,
        reminder_times: null,
        due: true,
        done: index === 0,
        streak: index === 0 ? 4 : 0,
      }))}
    />
  );
}

const EMPTY_TREND = { data: [], isLoading: false, isError: false };

// `visibleTrends` below only shows Steps, so the sleep page -- the only page that would
// call this -- never mounts; a stub is enough to satisfy the prop.
const previewNavigation = {
  navigate: noop,
} as unknown as SleepTimelineChartNavigation;

function HealthTrendsExample({ date }: { date: string }) {
  const { t } = useTranslation();
  return (
    <View className="mb-3">
      <Text className="text-text-primary text-xl font-bold mb-2">
        {t('dashboard.healthTrends', { defaultValue: 'Health Trends' })}
      </Text>
      <SegmentedControl
        segments={[
          { key: '7d', label: t('ranges.7d', { defaultValue: '7d' }) },
          { key: '30d', label: t('ranges.30d', { defaultValue: '30d' }) },
          { key: '90d', label: t('ranges.90d', { defaultValue: '90d' }) },
        ]}
        activeKey="7d"
        onSelect={noop}
      />
      <HealthTrendsPager
        steps={{
          ...EMPTY_TREND,
          data: [6800, 8500, 7400, 9650, 8000, 5920, 9130].map(
            (steps, index) => ({
              day: addDays(date, index - 6),
              steps,
            })
          ),
          stepsGoals: Array<number>(7).fill(8000),
        }}
        weight={EMPTY_TREND}
        sleep={{
          ...EMPTY_TREND,
          averageTimeInBedSeconds: null,
          averageTimeAsleepSeconds: null,
          nightsWithData: 0,
        }}
        hydration={EMPTY_TREND}
        calories={{ ...EMPTY_TREND, averageCalories: null, calorieGoals: [] }}
        range="7d"
        weightUnit="kg"
        waterUnit="ml"
        visibleTrends={['steps']}
        activePage={0}
        onPageSelected={noop}
        navigation={previewNavigation}
      />
    </View>
  );
}

function ChallengesExample() {
  const { t } = useTranslation();
  return (
    <ChallengesCardFrame>
      <View className="flex-row items-center justify-between py-2">
        <Text className="flex-1 mr-3 text-base font-semibold text-text-primary">
          {t('dashboardPages.sampleChallenge', {
            defaultValue: 'Step challenge',
          })}
        </Text>
        <Text className="text-sm font-semibold text-text-primary">
          {t('challenges.card.yourPlace', {
            defaultValue: '#{{rank}} of {{members}} · {{total}}',
            rank: 2,
            members: 8,
            total: formatLocalizedNumber(12500),
          })}
        </Text>
      </View>
    </ChallengesCardFrame>
  );
}

function AskSparkyExample() {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  return (
    <View className="flex-row items-center bg-surface rounded-lg px-4 py-3 mb-3 shadow-sm">
      <Icon name="sparkles" size={18} color={accent} />
      <Text className="text-text-muted text-base ml-3">
        {t('dashboard.askSparky', { defaultValue: 'Ask Sparky…' })}
      </Text>
    </View>
  );
}

/**
 * Examples use sample diary data. Cycle still respects discreet mode, and
 * Caffeine and Blood Alcohol still use the account's display preferences.
 */
export function renderDashboardCardExample(
  card: DashboardCardInstance,
  date: string
) {
  const instant = (time: string) =>
    new Date(`${date}T${time}:00`).toISOString();
  switch (card.cardKey) {
    case 'askSparky':
      return <AskSparkyExample />;
    case 'cycle':
      return <CycleExample date={date} />;
    case 'fasting':
      return <FastingIdleCardView />;
    case 'medications':
      return <MedicationsExample />;
    case 'routines':
      return <RoutinesExample />;
    case 'challenges':
      return <ChallengesExample />;
    case 'healthTrends':
      return <HealthTrendsExample date={date} />;
    case 'progressPhotos':
      return (
        <ProgressPhotoThumbnailCard
          date={date}
          weight={72}
          weightMode="kg"
          source={null}
        />
      );
    case 'calorieRing':
      return (
        <CalorieRingCard
          caloriesConsumed={1360}
          caloriesBurned={280}
          calorieGoal={2280}
          remainingCalories={920}
          progressPercent={1360 / 2280}
        />
      );
    case 'macros':
      return <NutrientsExample />;
    case 'exercise':
      return (
        <ExerciseProgressCard
          exerciseMinutes={35}
          exerciseMinutesGoal={45}
          exerciseCalories={270}
          exerciseCaloriesGoal={350}
          onPressDetails={noop}
        />
      );
    case 'hydration':
      return (
        <HydrationGauge
          consumed={1250}
          goal={2000}
          containerVolume={250}
          onPressHistory={noop}
          onIncrement={noop}
          onDecrement={noop}
          onCustomAmount={noop}
        />
      );
    case 'caffeine':
      return (
        <CaffeineCard
          nowMs={Date.parse(instant('15:00'))}
          isLoading={false}
          kinetics={{
            half_life_hours: 5,
            target_bedtime: '22:30',
            bedtime_at: instant('22:30'),
            doses: [
              { at: instant('09:00'), mg: 90 },
              { at: instant('13:00'), mg: 50 },
            ],
            active_mg_now: 77,
            at_bedtime_mg: 27,
            latest_safe_dose_time: null,
            cutoff_state: 'over',
            bedtime_headroom_mg: -2,
            cutoff_dose_mg: 80,
            threshold_mg: 25,
            has_estimated_times: false,
          }}
        />
      );
    case 'bloodAlcohol':
      return (
        <BloodAlcoholCard
          date={date}
          nowMs={Date.parse(instant('19:00'))}
          isLoading={false}
          estimate={{
            status: 'ok',
            missing_inputs: [],
            formula: 'widmark',
            fell_back_from: null,
            display_unit: 'permille',
            elimination_rate: 0.15,
            distribution_factor: 0.68,
            weight_kg: 75,
            doses: [{ at: instant('18:00'), grams: 14 }],
            estimated_now_permille: 0.15,
            peak: { at: instant('18:45'), permille: 0.18 },
            has_estimated_times: false,
          }}
        />
      );
    case 'dailyScores':
      return (
        <DailyScoresView
          showTitle={
            (
              dashboardCardDefinition('dailyScores').resolveSettings?.(
                card.settings
              ) as { showTitle: boolean } | undefined
            )?.showTitle
          }
          morning={{
            dataUpdatedAt: 0,
            isFuture: false,
            isLoading: false,
            isError: false,
            isUnsupported: true,
            rows: undefined,
          }}
          scores={{
            date,
            recovery: {
              score: 76,
              status: 'ok',
              readiness: {
                score: 76,
                level: 'moderate',
                factors: {},
                weakest: null,
              },
            },
            strain: {
              score: 59,
              status: 'ok',
              level: 'moderate',
              raw: 100,
              anchor: 240,
              components: { cardio: 65, muscular: 25, allDay: 10 },
              effortAssumed: false,
            },
            sleep: {
              score: 84,
              scoreSource: 'sparky',
              status: 'ok',
              parts: [],
              needHours: 8,
              deviceScore: null,
              source: null,
            },
          }}
        />
      );
    case 'trainingLoad':
      return (
        <TrainingLoadDashboardView
          load={{
            weeks: [248, 280, 265, 295].map((load, index) => ({
              start: addDays(date, (index - 3) * 7 - 6),
              load,
            })),
            acute: 295,
            chronic: 272,
            ratio: 1.08,
            status: 'steady',
            restDays: 1,
            recovery: 'ok',
          }}
        />
      );
    case 'labResults':
      return <LabResultsExample date={date} />;
    case 'oralCare':
      return (
        <OralCareCardView
          day={{
            settings: { daily_target: 2, target_seconds: 120 },
            brushing_count: 1,
            brushing_seconds: 115,
            streak: 6,
          }}
        />
      );
    case 'bowel':
      return (
        <BowelCardView
          sampleHistory={
            [0, 1, 3, 4].map((index) => ({
              id: `sample-${index}`,
              user_id: 'sample',
              entry_date: addDays(date, index - 6),
              occurred_at: instant('08:10'),
              bristol_type: index % 2 === 0 ? 4 : 3,
            })) as BowelDaySummaryResponse['entries']
          }
          day={{
            count: 1,
            no_movement: false,
            week: Array.from({ length: 7 }, (_, index) => ({
              date: addDays(date, index - 6),
              count: index % 3 === 2 ? 0 : 1,
              no_movement: false,
              typical: 1,
              hard: 0,
              loose: 0,
            })),
            entries: [
              {
                id: 'sample',
                user_id: 'sample',
                entry_date: date,
                occurred_at: instant('08:10'),
                bristol_type: 4,
              },
            ] as BowelDaySummaryResponse['entries'],
          }}
        />
      );
    case 'mindfulness':
      return (
        <MindfulnessCard
          selectedDate={date}
          totalMindfulMinutes={12}
          sessions={[
            {
              id: 'sample',
              user_id: 'sample',
              entry_date: date,
              start_time: instant('09:00'),
              end_time: instant('09:12'),
              duration_seconds: 720,
              session_type: 'meditation',
              provider: 'manual',
              external_id: null,
              heart_rate_avg: 66,
              heart_rate_start: null,
              heart_rate_end: null,
              hrv_rmssd: null,
              stress_level_start: null,
              stress_level_end: null,
              mood_entry_id: null,
              notes: null,
              created_at: null,
              updated_at: null,
            },
          ]}
          onSaveSession={async () => {}}
          onDeleteSession={async () => {}}
          onPressDetails={noop}
        />
      );
    default:
      return dashboardCardDefinition(card.cardKey).Preview ? (
        <DashboardCardPreview cardKey={card.cardKey} settings={card.settings} />
      ) : null;
  }
}
