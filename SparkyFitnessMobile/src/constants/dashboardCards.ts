import type { TFunction } from 'i18next';
import type { FeatureKey } from '@workspace/shared';
import type { IconName } from '../components/Icon';

export const DASHBOARD_CARD_KEYS = [
  'calorieRing',
  'dailyScores',
  'askSparky',
  'macros',
  'exercise',
  'trainingLoad',
  'hydration',
  'caffeine',
  'bloodAlcohol',
  'fasting',
  'cycle',
  'medications',
  'symptoms',
  'mood',
  'progressPhotos',
  'healthTrends',
  'mindfulness',
  'oralCare',
  'routines',
  'labResults',
  'challenges',
] as const;

export type DashboardCardKey = (typeof DASHBOARD_CARD_KEYS)[number];

/**
 * Cards that belong to an optional feature (Settings → Features): the
 * Dashboard and Dashboard Settings leave them out while it is off, and their
 * place and switch are kept for when it comes back.
 */
const DASHBOARD_CARD_FEATURES: Partial<Record<DashboardCardKey, FeatureKey>> = {
  cycle: 'cycle',
  medications: 'medications',
  labResults: 'labResults',
  oralCare: 'oralCare',
  routines: 'routines',
  symptoms: 'symptoms',
  fasting: 'fasting',
  mindfulness: 'mindfulness',
};

const DASHBOARD_CARD_TITLES: Record<
  DashboardCardKey,
  (t: TFunction) => string
> = {
  calorieRing: (t) =>
    t('dashboardSettings.calorieRing', { defaultValue: 'Calorie Summary' }),
  askSparky: (t) =>
    t('dashboardSettings.askSparky', { defaultValue: 'Ask Sparky' }),
  macros: (t) => t('dashboardSettings.macros', { defaultValue: 'Nutrients' }),
  exercise: (t) =>
    t('dashboardSettings.exercise', { defaultValue: 'Exercise Progress' }),
  trainingLoad: (t) =>
    t('dashboardSettings.trainingLoad', { defaultValue: 'Training Load' }),
  hydration: (t) =>
    t('dashboardSettings.hydration', { defaultValue: 'Hydration' }),
  caffeine: (t) =>
    t('dashboardSettings.caffeine', { defaultValue: 'Caffeine' }),
  bloodAlcohol: (t) =>
    t('dashboardSettings.bloodAlcohol', {
      defaultValue: 'Blood Alcohol Estimate',
    }),
  fasting: (t) => t('dashboardSettings.fasting', { defaultValue: 'Fasting' }),
  cycle: (t) =>
    t('dashboardSettings.cyclePregnancy', {
      defaultValue: 'Cycle & Pregnancy',
    }),
  medications: (t) =>
    t('dashboardSettings.medications', { defaultValue: 'Medications' }),
  symptoms: (t) =>
    t('dashboardSettings.symptoms', { defaultValue: 'Symptoms' }),
  mood: (t) => t('dashboardSettings.mood', { defaultValue: 'Mood' }),
  progressPhotos: (t) =>
    t('dashboardSettings.progressPhotos', {
      defaultValue: 'Progress Photos',
    }),
  healthTrends: (t) =>
    t('dashboardSettings.healthTrends', { defaultValue: 'Health Trends' }),
  mindfulness: (t) =>
    t('dashboardSettings.mindfulness', { defaultValue: 'Mindfulness' }),
  oralCare: (t) =>
    t('dashboardSettings.oralCare', { defaultValue: 'Oral care' }),
  routines: (t) =>
    t('dashboardSettings.routines', { defaultValue: 'Routines' }),
  labResults: (t) =>
    t('dashboardSettings.labResults', { defaultValue: 'Lab Results' }),
  challenges: (t) =>
    t('dashboardSettings.challenges', { defaultValue: 'Challenges' }),
  dailyScores: (t) =>
    t('dashboardSettings.dailyScores', { defaultValue: 'Daily Scores' }),
};

const DASHBOARD_CARD_SUBTITLES: Record<
  DashboardCardKey,
  (t: TFunction) => string
> = {
  calorieRing: (t) =>
    t('dashboardSettings.calorieRingSubtitle', {
      defaultValue: 'Show daily calorie balance and progress ring',
    }),
  askSparky: (t) =>
    t('dashboardSettings.askSparkySubtitle', {
      defaultValue: 'Show the Ask Sparky chat launcher on the Dashboard',
    }),
  macros: (t) =>
    t('dashboardSettings.macrosSubtitle', {
      defaultValue: 'Show macronutrient goals and custom nutrient totals',
    }),
  exercise: (t) =>
    t('dashboardSettings.exerciseSubtitle', {
      defaultValue: 'Show exercise minutes and calorie burn targets',
    }),
  trainingLoad: (t) =>
    t('dashboardSettings.trainingLoadSubtitle', {
      defaultValue:
        'Show this week against your usual training, with a nudge to rest',
    }),
  hydration: (t) =>
    t('dashboardSettings.hydrationSubtitle', {
      defaultValue: 'Show the hydration card on the Dashboard',
    }),
  caffeine: (t) =>
    t('dashboardSettings.caffeineSubtitle', {
      defaultValue: 'Show the active caffeine card on the Dashboard',
    }),
  bloodAlcohol: (t) =>
    t('dashboardSettings.bloodAlcoholSubtitle', {
      defaultValue:
        'Show a rough blood alcohol estimate from logged drinks on the Dashboard',
    }),
  fasting: (t) =>
    t('dashboardSettings.fastingSubtitle', {
      defaultValue: 'Show the fasting card on the Dashboard',
    }),
  cycle: (t) =>
    t('dashboardSettings.cyclePregnancySubtitle', {
      defaultValue: 'Show the wellness card on the Dashboard',
    }),
  medications: (t) =>
    t('dashboardSettings.medicationsSubtitle', {
      defaultValue: 'Show the medications card on the Dashboard',
    }),
  symptoms: (t) =>
    t('dashboardSettings.symptomsSubtitle', {
      defaultValue: 'Show symptom status, active episodes, and quick logging',
    }),
  mood: (t) =>
    t('dashboardSettings.moodSubtitle', {
      defaultValue: "Show today's mood, a 7-day trend, and quick logging",
    }),
  progressPhotos: (t) =>
    t('dashboardSettings.progressPhotosSubtitle', {
      defaultValue: 'Show the progress photos card on the Dashboard',
    }),
  healthTrends: (t) =>
    t('dashboardSettings.healthTrendsSubtitle', {
      defaultValue: 'Choose which graphs show on the Dashboard and their order',
    }),
  mindfulness: (t) =>
    t('dashboardSettings.mindfulnessSubtitle', {
      defaultValue:
        'Show mindfulness sessions, breathing, and meditation on the Dashboard',
    }),
  oralCare: (t) =>
    t('dashboardSettings.oralCareSubtitle', {
      defaultValue: 'Show brushing against your goal and your streak',
    }),
  routines: (t) =>
    t('dashboardSettings.routinesSubtitle', {
      defaultValue: "Show today's routines to tick off, with their streaks",
    }),
  labResults: (t) =>
    t('dashboardSettings.labResultsSubtitle', {
      defaultValue: 'Show your latest lab results and which are out of range',
    }),
  challenges: (t) =>
    t('dashboardSettings.challengesSubtitle', {
      defaultValue: 'Show your place in the challenges you are in',
    }),
  dailyScores: (t) =>
    t('dashboardSettings.dailyScoresSubtitle', {
      defaultValue:
        'Show Recovery, Strain and Sleep scores against your own history',
    }),
};

export type DashboardInstanceKey = DashboardCardKey | 'layoutDemo';
export type DashboardSize = { columnSpan: number; rowSpan: number };
type DashboardCategory = 'nutrition' | 'activity' | 'wellness' | 'general';
type DashboardDependency =
  'summary' | 'preferences' | 'nutrition' | 'water' | 'trends';
export type DashboardPresentation = {
  display: 'bars' | 'line';
  values: boolean;
  labels: boolean;
};

const intrinsicSize = { columnSpan: 4, rowSpan: 1 };
export const DEFAULT_DEMO_PRESENTATION: DashboardPresentation = {
  display: 'bars',
  values: true,
  labels: true,
};

const groups: Record<DashboardCategory, readonly DashboardCardKey[]> = {
  nutrition: [
    'calorieRing',
    'macros',
    'hydration',
    'caffeine',
    'bloodAlcohol',
    'fasting',
  ],
  activity: ['exercise', 'trainingLoad', 'dailyScores'],
  wellness: [
    'cycle',
    'medications',
    'symptoms',
    'mood',
    'progressPhotos',
    'healthTrends',
    'mindfulness',
    'oralCare',
    'routines',
    'labResults',
  ],
  general: ['askSparky', 'challenges'],
};

const dependencies: Partial<Record<DashboardCardKey, DashboardDependency[]>> = {
  calorieRing: ['summary'],
  macros: ['summary', 'preferences', 'nutrition'],
  exercise: ['summary'],
  hydration: ['summary', 'water'],
  healthTrends: ['trends', 'preferences'],
};

const previews: Record<
  DashboardCardKey,
  IconName | 'ring' | 'bars' | 'progress'
> = {
  calorieRing: 'ring',
  dailyScores: 'progress',
  askSparky: 'sparkles',
  macros: 'progress',
  exercise: 'progress',
  trainingLoad: 'bars',
  hydration: 'water',
  caffeine: 'coffee',
  bloodAlcohol: 'wine',
  fasting: 'timer',
  cycle: 'health-data-sync',
  medications: 'notifications',
  symptoms: 'page-activity',
  mood: 'heart-rate',
  progressPhotos: 'camera',
  healthTrends: 'bars',
  mindfulness: 'page-moon',
  oralCare: 'health-data-sync',
  routines: 'checkmark-circle',
  labResults: 'document-text',
  challenges: 'trophy',
};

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

export function dashboardCardDefinition(key: DashboardInstanceKey) {
  if (key === 'layoutDemo') {
    return {
      category: 'general' as DashboardCategory,
      title: (t: TFunction) =>
        t('dashboardPages.demo', { defaultValue: 'Sample chart' }),
      description: (t: TFunction) =>
        t('dashboardPages.demoDescription', {
          defaultValue: 'Try different chart sizes and display settings.',
        }),
      preview: 'demo' as const,
      defaultVisible: false,
      feature: undefined,
      dependencies: [] as DashboardDependency[],
      defaultSize: { columnSpan: 2, rowSpan: 2 },
      minSize: { columnSpan: 2, rowSpan: 1 },
      maxSize: { columnSpan: 4, rowSpan: 3 },
      heightMode: 'grid' as const,
      presentation: DEFAULT_DEMO_PRESENTATION,
      isNew: true,
    };
  }
  const category =
    (Object.keys(groups) as DashboardCategory[]).find((group) =>
      groups[group].includes(key)
    ) ?? 'general';
  return {
    category,
    title: DASHBOARD_CARD_TITLES[key],
    description: DASHBOARD_CARD_SUBTITLES[key],
    preview: previews[key],
    defaultVisible: key !== 'oralCare' && key !== 'routines',
    feature: DASHBOARD_CARD_FEATURES[key],
    dependencies: dependencies[key] ?? [],
    defaultSize: intrinsicSize,
    minSize: intrinsicSize,
    maxSize: intrinsicSize,
    heightMode: 'intrinsic' as const,
    presentation: undefined,
    isNew: false,
  };
}

export const DASHBOARD_INSTANCE_KEYS: readonly DashboardInstanceKey[] = __DEV__
  ? [...DASHBOARD_CARD_KEYS, 'layoutDemo']
  : DASHBOARD_CARD_KEYS;
