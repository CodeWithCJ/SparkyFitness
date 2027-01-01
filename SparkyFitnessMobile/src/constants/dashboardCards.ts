import achievements from '../components/dashboard/cards/achievements';
import activityHeart from '../components/dashboard/cards/activityHeart';
import bodyComposition from '../components/dashboard/cards/bodyComposition';
import goalProgress from '../components/dashboard/cards/goalProgress';
import sleepSnapshot from '../components/dashboard/cards/sleepSnapshot';
import trainingCalendar from '../components/dashboard/cards/trainingCalendar';
import nextWorkout from '../components/dashboard/cards/nextWorkout';
import weeklyTraining from '../components/dashboard/cards/weeklyTraining';
import muscleMap from '../components/dashboard/cards/muscleMap';
import trainingReadiness from '../components/dashboard/cards/trainingReadiness';
import liveWorkoutHeartRate from '../components/dashboard/cards/liveWorkoutHeartRate';
import dailyScores, {
  isDailyScoresOverviewSize,
} from '../components/dashboard/cards/dailyScores';
import bodyBatteryStress from '../components/dashboard/cards/bodyBatteryStress';
import sampleChart from '../components/dashboard/cards/sampleChart';
import type {
  DashboardCardMetadata,
  DashboardCardRegistration,
  DashboardSize,
} from '../components/dashboard/cards/defineDashboardCard';

type CatalogEntry = DashboardCardMetadata &
  DashboardCardRegistration & {
    key: string;
    developmentOnly?: boolean;
  };

const catalog = [
  {
    key: 'calorieRing',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.calorieRing', { defaultValue: 'Calorie Summary' }),
    description: (t) =>
      t('dashboardSettings.calorieRingSubtitle', {
        defaultValue: 'Show daily calorie balance and progress ring',
      }),
    category: 'nutrition',
    preview: 'ring',
    defaultVisible: true,
    dependencies: ['summary'],
  },
  dailyScores,
  bodyBatteryStress,
  {
    key: 'askSparky',
    title: (t) =>
      t('dashboardSettings.askSparky', { defaultValue: 'Ask Sparky' }),
    description: (t) =>
      t('dashboardSettings.askSparkySubtitle', {
        defaultValue: 'Show the Ask Sparky chat launcher on the Dashboard',
      }),
    category: 'general',
    preview: 'sparkles',
    defaultVisible: true,
  },
  {
    key: 'macros',
    title: (t) => t('dashboardSettings.macros', { defaultValue: 'Nutrients' }),
    description: (t) =>
      t('dashboardSettings.macrosSubtitle', {
        defaultValue: 'Show the nutrients you choose below, with their goals',
      }),
    category: 'nutrition',
    preview: 'progress',
    defaultVisible: true,
    dependencies: ['summary', 'preferences', 'nutrition'],
  },
  {
    key: 'exercise',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.exercise', { defaultValue: 'Exercise Progress' }),
    description: (t) =>
      t('dashboardSettings.exerciseSubtitle', {
        defaultValue: 'Show exercise minutes and calorie burn targets',
      }),
    category: 'activity',
    preview: 'progress',
    defaultVisible: true,
    dependencies: ['summary'],
  },
  {
    key: 'trainingLoad',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.trainingLoad', { defaultValue: 'Training Load' }),
    description: (t) =>
      t('dashboardSettings.trainingLoadSubtitle', {
        defaultValue:
          'Show this week against your usual training, with a nudge to rest',
      }),
    category: 'activity',
    preview: 'bars',
    defaultVisible: true,
  },
  {
    key: 'hydration',
    title: (t) =>
      t('dashboardSettings.hydration', { defaultValue: 'Hydration' }),
    description: (t) =>
      t('dashboardSettings.hydrationSubtitle', {
        defaultValue: 'Show the hydration card on the Dashboard',
      }),
    category: 'nutrition',
    preview: 'water',
    defaultVisible: true,
    dependencies: ['summary', 'water'],
  },
  {
    key: 'caffeine',
    hidesWithoutData: true,
    title: (t) => t('dashboardSettings.caffeine', { defaultValue: 'Caffeine' }),
    description: (t) =>
      t('dashboardSettings.caffeineSubtitle', {
        defaultValue: 'Show the active caffeine card on the Dashboard',
      }),
    category: 'nutrition',
    preview: 'coffee',
    defaultVisible: true,
  },
  {
    key: 'bloodAlcohol',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.bloodAlcohol', {
        defaultValue: 'Blood Alcohol Estimate',
      }),
    description: (t) =>
      t('dashboardSettings.bloodAlcoholSubtitle', {
        defaultValue:
          'Show a rough blood alcohol estimate from logged drinks on the Dashboard',
      }),
    category: 'nutrition',
    preview: 'wine',
    defaultVisible: true,
  },
  {
    key: 'fasting',
    title: (t) => t('dashboardSettings.fasting', { defaultValue: 'Fasting' }),
    description: (t) =>
      t('dashboardSettings.fastingSubtitle', {
        defaultValue: 'Show the fasting card on the Dashboard',
      }),
    category: 'nutrition',
    preview: 'timer',
    defaultVisible: true,
    feature: 'fasting',
  },
  {
    key: 'cycle',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.cyclePregnancy', {
        defaultValue: 'Cycle & Pregnancy',
      }),
    description: (t) =>
      t('dashboardSettings.cyclePregnancySubtitle', {
        defaultValue: 'Show the wellness card on the Dashboard',
      }),
    category: 'wellness',
    preview: 'health-data-sync',
    defaultVisible: true,
    feature: 'cycle',
  },
  {
    key: 'medications',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.medications', { defaultValue: 'Medications' }),
    description: (t) =>
      t('dashboardSettings.medicationsSubtitle', {
        defaultValue: 'Show the medications card on the Dashboard',
      }),
    category: 'wellness',
    preview: 'notifications',
    defaultVisible: true,
    feature: 'medications',
  },
  {
    key: 'symptoms',
    title: (t) => t('dashboardSettings.symptoms', { defaultValue: 'Symptoms' }),
    description: (t) =>
      t('dashboardSettings.symptomsSubtitle', {
        defaultValue: 'Show symptom status, active episodes, and quick logging',
      }),
    category: 'wellness',
    preview: 'page-activity',
    defaultVisible: true,
    feature: 'symptoms',
  },
  {
    key: 'mood',
    title: (t) => t('dashboardSettings.mood', { defaultValue: 'Mood' }),
    description: (t) =>
      t('dashboardSettings.moodSubtitle', {
        defaultValue: "Show today's mood, a 7-day trend, and quick logging",
      }),
    category: 'wellness',
    preview: 'heart-rate',
    defaultVisible: true,
  },
  {
    key: 'progressPhotos',
    title: (t) =>
      t('dashboardSettings.progressPhotos', {
        defaultValue: 'Progress Photos',
      }),
    description: (t) =>
      t('dashboardSettings.progressPhotosSubtitle', {
        defaultValue: 'Show the progress photos card on the Dashboard',
      }),
    category: 'wellness',
    preview: 'camera',
    defaultVisible: true,
  },
  {
    key: 'healthTrends',
    title: (t) =>
      t('dashboardSettings.healthTrends', { defaultValue: 'Health Trends' }),
    description: (t) =>
      t('dashboardSettings.healthTrendsSubtitle', {
        defaultValue:
          'Choose which graphs show on the Dashboard and their order',
      }),
    category: 'wellness',
    preview: 'bars',
    defaultVisible: true,
    dependencies: ['trends', 'preferences'],
  },
  {
    key: 'mindfulness',
    title: (t) =>
      t('dashboardSettings.mindfulness', { defaultValue: 'Mindfulness' }),
    description: (t) =>
      t('dashboardSettings.mindfulnessSubtitle', {
        defaultValue:
          'Show mindfulness sessions, breathing, and meditation on the Dashboard',
      }),
    category: 'wellness',
    preview: 'page-moon',
    defaultVisible: true,
    feature: 'mindfulness',
  },
  {
    key: 'oralCare',
    title: (t) =>
      t('dashboardSettings.oralCare', { defaultValue: 'Oral care' }),
    description: (t) =>
      t('dashboardSettings.oralCareSubtitle', {
        defaultValue: 'Show brushing against your goal and your streak',
      }),
    category: 'wellness',
    preview: 'health-data-sync',
    defaultVisible: false,
    feature: 'oralCare',
  },
  {
    key: 'bowel',
    title: (t) =>
      t('dashboardSettings.bowel', { defaultValue: 'Bowel movements' }),
    description: (t) =>
      t('dashboardSettings.bowelSubtitle', {
        defaultValue: "Show the day's movements and the last seven days",
      }),
    category: 'wellness',
    preview: 'bowel',
    defaultVisible: false,
    feature: 'bowelTracking',
  },
  {
    key: 'routines',
    hidesWithoutData: true,
    title: (t) => t('dashboardSettings.routines', { defaultValue: 'Routines' }),
    description: (t) =>
      t('dashboardSettings.routinesSubtitle', {
        defaultValue: "Show today's routines to tick off, with their streaks",
      }),
    category: 'wellness',
    preview: 'checkmark-circle',
    defaultVisible: false,
    feature: 'routines',
  },
  {
    key: 'labResults',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.labResults', { defaultValue: 'Lab Results' }),
    description: (t) =>
      t('dashboardSettings.labResultsSubtitle', {
        defaultValue: 'Show your latest lab results and which are out of range',
      }),
    category: 'wellness',
    preview: 'document-text',
    defaultVisible: true,
    feature: 'labResults',
  },
  {
    key: 'challenges',
    hidesWithoutData: true,
    title: (t) =>
      t('dashboardSettings.challenges', { defaultValue: 'Challenges' }),
    description: (t) =>
      t('dashboardSettings.challengesSubtitle', {
        defaultValue: 'Show your place in the challenges you are in',
      }),
    category: 'general',
    preview: 'trophy',
    defaultVisible: true,
  },
  achievements,
  {
    key: 'shareLoggingStreak',
    title: (t) =>
      t('share.shareStreak', { defaultValue: 'Share logging streak' }),
    description: (t) =>
      t('dashboardSettings.shareLoggingStreakSubtitle', {
        defaultValue: 'Create a picture or text with your food logging streak',
      }),
    category: 'general',
    preview: 'share',
    defaultVisible: true,
  },
  activityHeart,
  bodyComposition,
  goalProgress,
  sleepSnapshot,
  trainingCalendar,
  nextWorkout,
  weeklyTraining,
  muscleMap,
  trainingReadiness,
  liveWorkoutHeartRate,
  { ...sampleChart, developmentOnly: true },
] as const satisfies readonly CatalogEntry[];

export type DashboardInstanceKey = (typeof catalog)[number]['key'];
type ProductionCard = Exclude<
  (typeof catalog)[number],
  { developmentOnly: true }
>;
export type DashboardCardKey = ProductionCard['key'];
export type { DashboardSize };

export const DASHBOARD_CARD_KEYS = catalog
  .filter((card): card is ProductionCard => !('developmentOnly' in card))
  .map(({ key }) => key);
export const DASHBOARD_INSTANCE_KEYS: readonly DashboardInstanceKey[] = __DEV__
  ? catalog.map(({ key }) => key)
  : DASHBOARD_CARD_KEYS;

export const DASHBOARD_PAGE_ICONS = [
  'home',
  'fitness',
  'moon',
  'nutrition',
  'water',
  'heart',
  'pulse',
  'star',
  'journal',
  'person',
] as const;

const intrinsicSize = { columnSpan: 4, rowSpan: 1 };
const definitions = new Map(
  catalog.map((entry) => {
    const card: CatalogEntry = entry;
    const defaultSize = card.defaultSize ?? intrinsicSize;
    return [
      entry.key,
      {
        ...card,
        defaultSize,
        minSize: card.minSize ?? defaultSize,
        maxSize: card.maxSize ?? defaultSize,
        heightMode: card.heightMode ?? 'intrinsic',
        dependencies: card.dependencies ?? [],
      },
    ] as const;
  })
);

if (definitions.size !== catalog.length)
  throw new Error('Duplicate Dashboard card key');

export function dashboardCardDefinition(key: DashboardInstanceKey) {
  return definitions.get(key)!;
}

export function usesIntrinsicDashboardHeight(
  card: DashboardSize & { cardKey: DashboardInstanceKey }
) {
  return (
    dashboardCardDefinition(card.cardKey).heightMode === 'intrinsic' ||
    (card.cardKey === 'dailyScores' && isDailyScoresOverviewSize(card))
  );
}
