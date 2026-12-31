import type { FeatureKey } from '@workspace/shared';
import type { AddMenuTint } from '../components/AddMenuIconTile';
import type { IconName } from '../components/Icon';
import type { CycleMode } from '../types/womensHealth';

/**
 * Every action a user can place in the app icon long-press menu (iOS Home
 * Screen and Android launcher) or pin to the Android home screen.
 *
 * Adding an id here requires an entry in `APP_ICON_SHORTCUTS`, a matching
 * Android adaptive-icon drawable in `targets/android-background-water/res`,
 * and a launch handler in `hooks/useQuickActions.ts`.
 */
export const APP_ICON_SHORTCUT_IDS = [
  'scan-food',
  'search-food',
  'log-water',
  'fasting',
  'food-photo',
  'describe-meal',
  'daily-checkin',
  'log-mood',
  'journal',
  'brush-timer',
  'oral-care',
  'ask-sparky',
  'start-workout',
  'log-workout',
  'record-activity',
  'log-activity',
  'measurements',
  'medications',
  'blood-pressure',
  'symptoms',
  'progress-photos',
  'wellness',
  'mindfulness',
] as const;

export type AppIconShortcutId = (typeof APP_ICON_SHORTCUT_IDS)[number];

/** Maximum shortcuts shown in the app-icon long-press menu on iOS and Android. */
export const MAX_APP_ICON_SHORTCUTS = 4;

/** The four shortcuts the app shipped with, in their original order. */
export const DEFAULT_APP_ICON_SHORTCUTS: readonly AppIconShortcutId[] = [
  'scan-food',
  'search-food',
  'log-water',
  'fasting',
];

export type AppIconShortcutCategory =
  'nutrition' | 'training' | 'health' | 'wellbeing';

export const APP_ICON_SHORTCUT_CATEGORIES: readonly AppIconShortcutCategory[] =
  ['nutrition', 'training', 'health', 'wellbeing'];

type ShortcutTranslator = (
  key: string,
  options: { defaultValue: string }
) => string;

export interface AppIconShortcutDefinition {
  id: AppIconShortcutId;
  category: AppIconShortcutCategory;
  /** Optional feature (Settings → Features) that gates this shortcut. */
  feature?: FeatureKey;
  /** SF Symbol string passed to expo-quick-actions on iOS. */
  iosIcon: `symbol:${string}`;
  /** Drawable resource name in targets/android-background-water/res/drawable. */
  androidIcon: string;
  /** In-app icon shown in settings and preview. */
  icon: IconName;
  /** Soft tile tint matching AddMenuIconTile. */
  tint: AddMenuTint;
  /**
   * Android handles `log-water` through its non-exported LogWaterActivity so it
   * logs without opening the app.
   */
  runsInBackgroundOnAndroid?: boolean;
  label: (t: ShortcutTranslator) => string;
  longLabel?: (t: ShortcutTranslator) => string;
}

export const APP_ICON_SHORTCUTS: Record<
  AppIconShortcutId,
  AppIconShortcutDefinition
> = {
  'scan-food': {
    id: 'scan-food',
    category: 'nutrition',
    iosIcon: 'symbol:barcode.viewfinder',
    androidIcon: 'ic_shortcut_scan_food',
    icon: 'scan',
    tint: 'accent',
    label: (t) => t('quickActions.scanFood', { defaultValue: 'Scan food' }),
  },
  'search-food': {
    id: 'search-food',
    category: 'nutrition',
    iosIcon: 'symbol:magnifyingglass',
    androidIcon: 'ic_shortcut_search_food',
    icon: 'food',
    tint: 'accent',
    label: (t) => t('quickActions.searchFood', { defaultValue: 'Log food' }),
  },
  'log-water': {
    id: 'log-water',
    category: 'nutrition',
    iosIcon: 'symbol:drop.fill',
    androidIcon: 'ic_shortcut_log_water',
    icon: 'water',
    tint: 'sky',
    runsInBackgroundOnAndroid: true,
    label: (t) => t('quickActions.logWater', { defaultValue: 'Log water' }),
    longLabel: (t) =>
      t('quickActions.logWaterInBackground', {
        defaultValue: 'Log water without opening the app',
      }),
  },
  fasting: {
    id: 'fasting',
    category: 'nutrition',
    feature: 'fasting',
    iosIcon: 'symbol:timer',
    androidIcon: 'ic_shortcut_fasting',
    icon: 'timer',
    tint: 'amber',
    label: (t) => t('quickActions.fasting', { defaultValue: 'Fasting' }),
  },
  'food-photo': {
    id: 'food-photo',
    category: 'nutrition',
    iosIcon: 'symbol:camera.fill',
    androidIcon: 'ic_shortcut_food_photo',
    icon: 'camera',
    tint: 'accent',
    label: (t) => t('quickActions.foodPhoto', { defaultValue: 'Food photo' }),
  },
  'describe-meal': {
    id: 'describe-meal',
    category: 'nutrition',
    iosIcon: 'symbol:mic.fill',
    androidIcon: 'ic_shortcut_describe_meal',
    icon: 'microphone',
    tint: 'accent',
    label: (t) =>
      t('quickActions.describeMeal', { defaultValue: 'Describe meal' }),
  },
  'daily-checkin': {
    id: 'daily-checkin',
    category: 'wellbeing',
    iosIcon: 'symbol:checklist',
    androidIcon: 'ic_shortcut_daily_checkin',
    icon: 'check-in',
    tint: 'green',
    label: (t) =>
      t('quickActions.dailyCheckIn', { defaultValue: 'Daily check-in' }),
  },
  'log-mood': {
    id: 'log-mood',
    category: 'wellbeing',
    iosIcon: 'symbol:face.smiling',
    androidIcon: 'ic_shortcut_log_mood',
    icon: 'mood',
    tint: 'amber',
    label: (t) => t('quickActions.logMood', { defaultValue: 'Log mood' }),
  },
  journal: {
    id: 'journal',
    category: 'wellbeing',
    iosIcon: 'symbol:square.and.pencil',
    androidIcon: 'ic_shortcut_journal',
    icon: 'journal',
    tint: 'amber',
    label: (t) => t('quickActions.journal', { defaultValue: 'Journal' }),
  },
  'brush-timer': {
    id: 'brush-timer',
    category: 'health',
    feature: 'oralCare',
    iosIcon: 'symbol:stopwatch.fill',
    androidIcon: 'ic_shortcut_brush_timer',
    icon: 'timer',
    tint: 'sky',
    label: (t) => t('quickActions.brushTimer', { defaultValue: 'Brush timer' }),
  },
  'oral-care': {
    id: 'oral-care',
    category: 'health',
    feature: 'oralCare',
    iosIcon: 'symbol:mouth.fill',
    androidIcon: 'ic_shortcut_oral_care',
    icon: 'oral-care',
    tint: 'sky',
    label: (t) => t('quickActions.oralCare', { defaultValue: 'Oral care' }),
  },
  'ask-sparky': {
    id: 'ask-sparky',
    category: 'wellbeing',
    iosIcon: 'symbol:sparkles',
    androidIcon: 'ic_shortcut_ask_sparky',
    icon: 'sparkles',
    tint: 'accent',
    label: (t) => t('quickActions.askSparky', { defaultValue: 'Ask Sparky' }),
  },
  'start-workout': {
    id: 'start-workout',
    category: 'training',
    iosIcon: 'symbol:dumbbell.fill',
    androidIcon: 'ic_shortcut_start_workout',
    icon: 'workout-settings',
    tint: 'accent',
    label: (t) =>
      t('quickActions.startWorkout', { defaultValue: 'Start workout' }),
  },
  'log-workout': {
    id: 'log-workout',
    category: 'training',
    iosIcon: 'symbol:figure.strengthtraining.traditional',
    androidIcon: 'ic_shortcut_log_workout',
    icon: 'exercise-weights',
    tint: 'accent',
    label: (t) => t('quickActions.logWorkout', { defaultValue: 'Log workout' }),
  },
  'record-activity': {
    id: 'record-activity',
    category: 'training',
    iosIcon: 'symbol:figure.run',
    androidIcon: 'ic_shortcut_record_activity',
    icon: 'exercise-running',
    tint: 'green',
    label: (t) =>
      t('quickActions.recordActivity', { defaultValue: 'Record activity' }),
  },
  'log-activity': {
    id: 'log-activity',
    category: 'training',
    iosIcon: 'symbol:flame.fill',
    androidIcon: 'ic_shortcut_log_activity',
    icon: 'exercise',
    tint: 'green',
    label: (t) =>
      t('quickActions.logActivity', { defaultValue: 'Log activity' }),
  },
  measurements: {
    id: 'measurements',
    category: 'health',
    iosIcon: 'symbol:scalemass.fill',
    androidIcon: 'ic_shortcut_measurements',
    icon: 'measurements',
    tint: 'accent',
    label: (t) =>
      t('quickActions.measurements', { defaultValue: 'Measurements' }),
  },
  medications: {
    id: 'medications',
    category: 'health',
    feature: 'medications',
    iosIcon: 'symbol:pills.fill',
    androidIcon: 'ic_shortcut_medications',
    icon: 'medication',
    tint: 'violet',
    label: (t) =>
      t('quickActions.medications', { defaultValue: 'Medications' }),
  },
  'blood-pressure': {
    id: 'blood-pressure',
    category: 'health',
    feature: 'bloodPressure',
    iosIcon: 'symbol:gauge.with.dots.needle.bottom.50percent',
    androidIcon: 'ic_shortcut_blood_pressure',
    icon: 'blood-pressure',
    tint: 'red',
    label: (t) =>
      t('quickActions.bloodPressure', { defaultValue: 'Blood pressure' }),
  },
  symptoms: {
    id: 'symptoms',
    category: 'health',
    feature: 'symptoms',
    iosIcon: 'symbol:cross.case.fill',
    androidIcon: 'ic_shortcut_symptoms',
    icon: 'symptoms',
    tint: 'red',
    label: (t) => t('quickActions.symptoms', { defaultValue: 'Symptoms' }),
  },
  'progress-photos': {
    id: 'progress-photos',
    category: 'health',
    iosIcon: 'symbol:photo.on.rectangle',
    androidIcon: 'ic_shortcut_progress_photos',
    icon: 'photo-library',
    tint: 'violet',
    label: (t) =>
      t('quickActions.progressPhotos', { defaultValue: 'Progress photos' }),
  },
  wellness: {
    id: 'wellness',
    category: 'health',
    feature: 'cycle',
    // Neutral leaf icon so the launcher/home screen never reveals cycle tracking
    // when discreet mode is on.
    iosIcon: 'symbol:leaf.fill',
    androidIcon: 'ic_shortcut_wellness',
    icon: 'wellness-filled',
    tint: 'pink',
    label: (t) => t('quickActions.wellness', { defaultValue: 'Wellness' }),
  },
  mindfulness: {
    id: 'mindfulness',
    category: 'wellbeing',
    feature: 'mindfulness',
    iosIcon: 'symbol:figure.yoga',
    androidIcon: 'ic_shortcut_mindfulness',
    icon: 'exercise-yoga',
    tint: 'sky',
    label: (t) =>
      t('quickActions.mindfulness', { defaultValue: 'Mindfulness' }),
  },
};

export interface AppIconShortcutLabelContext {
  /** True while cycle settings are loading or discreet mode is enabled. */
  cycleDiscreet?: boolean;
  cycleMode?: CycleMode;
}

/**
 * Resolves the user-facing shortcut title. Respects discreet mode for the
 * cycle/wellness shortcut so sensitive labels never appear on the home screen.
 */
export function resolveAppIconShortcutLabel(
  id: AppIconShortcutId,
  t: ShortcutTranslator,
  context?: AppIconShortcutLabelContext
): string {
  if (id === 'wellness') {
    if (context?.cycleDiscreet !== false) {
      return t('quickActions.wellness', { defaultValue: 'Wellness' });
    }
    if (
      context.cycleMode === 'pregnant' ||
      context.cycleMode === 'postpartum'
    ) {
      return t('quickActions.logPregnancy', { defaultValue: 'Log pregnancy' });
    }
    return t('quickActions.logCycle', { defaultValue: 'Log cycle' });
  }
  return APP_ICON_SHORTCUTS[id].label(t);
}
