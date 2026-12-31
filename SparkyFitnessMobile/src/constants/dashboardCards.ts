import type { TFunction } from 'i18next';
import type { FeatureKey } from '@workspace/shared';

export const DASHBOARD_CARD_KEYS = [
  'calorieRing',
  'dailyScores',
  'bodyBatteryStress',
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
  'bowel',
  'routines',
  'labResults',
  'challenges',
  'achievements',
] as const;

export type DashboardCardKey = (typeof DASHBOARD_CARD_KEYS)[number];

/**
 * Cards that belong to an optional feature (Settings → Features): the
 * Dashboard and Dashboard Settings leave them out while it is off, and their
 * place and switch are kept for when it comes back.
 */
export const DASHBOARD_CARD_FEATURES: Partial<
  Record<DashboardCardKey, FeatureKey>
> = {
  cycle: 'cycle',
  medications: 'medications',
  labResults: 'labResults',
  oralCare: 'oralCare',
  bowel: 'bowelTracking',
  routines: 'routines',
  symptoms: 'symptoms',
  fasting: 'fasting',
  mindfulness: 'mindfulness',
  achievements: 'achievements',
};

export const DASHBOARD_CARD_TITLES: Record<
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
  bowel: (t) =>
    t('dashboardSettings.bowel', { defaultValue: 'Bowel movements' }),
  routines: (t) =>
    t('dashboardSettings.routines', { defaultValue: 'Routines' }),
  labResults: (t) =>
    t('dashboardSettings.labResults', { defaultValue: 'Lab Results' }),
  challenges: (t) =>
    t('dashboardSettings.challenges', { defaultValue: 'Challenges' }),
  achievements: (t) =>
    t('achievements.title', { defaultValue: 'Achievements' }),
  dailyScores: (t) =>
    t('dashboardSettings.dailyScores', { defaultValue: 'Daily Scores' }),
  bodyBatteryStress: (t) =>
    t('dashboardSettings.bodyBatteryStress', {
      defaultValue: 'Body Battery & Stress',
    }),
};

export const DASHBOARD_CARD_SUBTITLES: Record<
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
      defaultValue: 'Show the nutrients you choose below, with their goals',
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
  bowel: (t) =>
    t('dashboardSettings.bowelSubtitle', {
      defaultValue: "Show the day's movements and the last seven days",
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
  achievements: (t) =>
    t('dashboardSettings.achievementsSubtitle', {
      defaultValue: "Show your level, today's XP and weekly quests",
    }),
  dailyScores: (t) =>
    t('dashboardSettings.dailyScoresSubtitle', {
      defaultValue:
        'Show Recovery, Strain and Sleep scores against your own history',
    }),
  bodyBatteryStress: (t) =>
    t('dashboardSettings.bodyBatteryStressSubtitle', {
      defaultValue: "Show your watch's Body Battery over the day's stress",
    }),
};
