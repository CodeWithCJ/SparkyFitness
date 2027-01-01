import {
  isFeatureOffered,
  FEATURE_KEYS,
  type FeatureKey,
  type SettingsSearchable,
} from '@workspace/shared';
import type { TFunction } from 'i18next';

/**
 * Every setting Settings search can find. A new setting adds an entry here and,
 * when it sits inside a screen, a `SettingsTarget` with the same `settingId`.
 */

export type SettingsSearchRoute =
  | 'ServerSettings'
  | 'OfflineSettings'
  | 'Sync'
  | 'FamilyMembers'
  | 'Goals'
  | 'CustomCategories'
  | 'ActionTags'
  | 'WhatsNew'
  | 'Logs'
  | 'About'
  | 'AppSettings'
  | 'NotificationSettings'
  | 'FeatureSettings'
  | 'CalorieSettings'
  | 'FoodSettings'
  | 'FastingSettings'
  | 'WorkoutSettings'
  | 'CycleSettings'
  | 'AiSettings'
  | 'CoachSettings'
  | 'ChatSettings'
  | 'WatchSettings'
  | 'DashboardSettings'
  | 'DiarySettings'
  | 'ReportsSettings'
  | 'AddMenuSettings'
  | 'AppIconShortcutsSettings'
  | 'WarmupSettings'
  | 'HeartRateZonesSettings'
  | 'HealthTrendsSettings'
  | 'TreadmillSettings'
  | 'RunWindowSettings';

export interface SettingsSearchEntry extends SettingsSearchable {
  id: string;
  /** The screen that opens. */
  route: SettingsSearchRoute;
  /** The `SettingsTarget` on that screen to scroll to. */
  settingId?: string;
}

/** What decides which settings show, so search never offers a hidden one. */
export interface SettingsAvailability {
  connected: boolean;
  hasServer: boolean;
  sessionAuth: boolean;
  isOn: (key: FeatureKey) => boolean;
  coaches: boolean;
  nfc: boolean;
  watch: boolean;
  headphoneHeartRate: boolean;
  liquidGlass: boolean;
  canRotate: boolean;
  isIOS: boolean;
  /** App notifications, and medication reminders: while off, their settings
   * lead to that switch. */
  alerts: boolean;
  medicationReminders: boolean;
  discreet: boolean;
  /** Cycle setup is finished; its details show only then. */
  cycleReady: boolean;
  onDeviceScan: boolean;
  /** The server has the "Suggest changes to today's workout" switch. */
  sessionAdjustments: boolean;
}

export function buildSettingsSearchIndex(
  t: TFunction,
  a: SettingsAvailability
): SettingsSearchEntry[] {
  const cycleName = a.discreet
    ? t('settings.rows.wellness', { defaultValue: 'Wellness' })
    : t('settings.rows.cyclePregnancy', { defaultValue: 'Cycle & Pregnancy' });
  const watchName = a.isIOS
    ? t('settings.rows.watch', { defaultValue: 'Apple Watch' })
    : t('settings.rows.wearOs', { defaultValue: 'Wear OS' });
  const featuresName = t('settings.rows.features', {
    defaultValue: 'Features',
  });

  const featureTitles: Record<FeatureKey, string> = {
    cycle: a.discreet
      ? t('featureSettings.cycle.discreetTitle', { defaultValue: 'Wellness' })
      : t('featureSettings.cycle.title', { defaultValue: 'Cycle & Pregnancy' }),
    medications: t('featureSettings.medications.title', {
      defaultValue: 'Medications',
    }),
    labResults: t('featureSettings.labResults.title', {
      defaultValue: 'Lab results',
    }),
    oralCare: t('featureSettings.oralCare.title', {
      defaultValue: 'Oral care',
    }),
    bowelTracking: t('featureSettings.bowelTracking.title', {
      defaultValue: 'Bowel movements',
    }),
    routines: t('featureSettings.routines.title', { defaultValue: 'Routines' }),
    fasting: t('featureSettings.fasting.title', { defaultValue: 'Fasting' }),
    mindfulness: t('featureSettings.mindfulness.title', {
      defaultValue: 'Mindfulness',
    }),
    aiCoaches: t('featureSettings.aiCoaches.title', {
      defaultValue: 'Coaches',
    }),
    recipeBook: t('featureSettings.recipeBook.title', {
      defaultValue: 'Recipe book',
    }),
    recipesTab: t('featureSettings.recipesTab.title', {
      defaultValue: 'Recipes tab',
    }),
    nutriScore: t('featureSettings.nutriScore.title', {
      defaultValue: 'Nutri-Score',
    }),
    bloodPressure: t('featureSettings.bloodPressure.title', {
      defaultValue: 'Blood pressure',
    }),
    social: t('featureSettings.social.title', { defaultValue: 'Social' }),
    achievements: t('achievements.title', { defaultValue: 'Achievements' }),
    immunizations: t('featureSettings.immunizations.title', {
      defaultValue: 'Immunizations',
    }),
    injuries: t('injuries.title', { defaultValue: 'Injuries' }),
    symptoms: t('featureSettings.symptoms.title', { defaultValue: 'Symptoms' }),
    seasonal: t('featureSettings.seasonal.title', {
      defaultValue: 'Seasonal effects',
    }),
    repCounting: t('featureSettings.repCounting.title', {
      defaultValue: 'Rep counting (beta)',
    }),
  };

  const entries: (SettingsSearchEntry | false)[] = [
    {
      id: 'server',
      title: t('settings.rows.server', { defaultValue: 'Server' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.server', {
        defaultValue: 'url address connection sign in account',
      }),
      route: 'ServerSettings',
    },
    a.hasServer && {
      id: 'offline',
      title: t('settings.rows.offline', { defaultValue: 'Offline' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.offline', {
        defaultValue: 'sync upload queue no connection',
      }),
      route: 'OfflineSettings',
    },
    {
      id: 'healthSync',
      title: t('settings.rows.healthSync', {
        defaultValue: 'Health Data Sync',
      }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.healthSync', {
        defaultValue: 'apple health connect import steps',
      }),
      route: 'Sync',
    },
    a.connected && {
      id: 'family',
      title: t('familyDiary.title', { defaultValue: 'Family Diaries' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.family', {
        defaultValue: 'share members',
      }),
      route: 'FamilyMembers',
    },
    a.connected && {
      id: 'goals',
      title: t('settings.rows.goals', { defaultValue: 'Goals' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.goals', {
        defaultValue: 'target weight macros protein carbs fat',
      }),
      route: 'Goals',
    },
    a.connected && {
      id: 'customMeasurements',
      title: t('settings.rows.customMeasurements', {
        defaultValue: 'Custom Measurements',
      }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.customMeasurements', {
        defaultValue: 'categories routines habits',
      }),
      route: 'CustomCategories',
    },
    a.nfc && {
      id: 'nfc',
      title: t('settings.rows.nfcTags', { defaultValue: 'NFC tags' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.nfc', {
        defaultValue: 'sticker tap',
      }),
      route: 'ActionTags',
    },
    {
      id: 'whatsNew',
      title: t('settings.rows.whatsNew', { defaultValue: "What's New" }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.whatsNew', {
        defaultValue: 'release notes update',
      }),
      route: 'WhatsNew',
    },
    {
      id: 'logs',
      title: t('settings.rows.logs', { defaultValue: 'View Logs' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.logs', {
        defaultValue: 'debug errors',
      }),
      route: 'Logs',
    },
    {
      id: 'about',
      title: t('settings.rows.about', { defaultValue: 'About' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.about', {
        defaultValue: 'version privacy licenses',
      }),
      route: 'About',
    },
    {
      id: 'appSettings',
      title: t('settings.rows.app', { defaultValue: 'App Settings' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.appSettings', {
        defaultValue: 'general preferences',
      }),
      route: 'AppSettings',
    },
    {
      id: 'notifications',
      title: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.notifications', {
        defaultValue: 'alerts reminders',
      }),
      route: 'NotificationSettings',
    },
    a.connected && {
      id: 'features',
      title: t('settings.rows.features', { defaultValue: 'Features' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.features', {
        defaultValue: 'turn on off enable disable',
      }),
      route: 'FeatureSettings',
    },
    a.connected && {
      id: 'calories',
      title: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      route: 'CalorieSettings',
    },
    a.connected && {
      id: 'food',
      title: t('settings.rows.food', { defaultValue: 'Food' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      route: 'FoodSettings',
    },
    a.connected &&
      a.isOn('fasting') && {
        id: 'fasting',
        title: t('settings.rows.fasting', { defaultValue: 'Fasting' }),
        path: t('settings.title', { defaultValue: 'Settings' }),
        route: 'FastingSettings',
      },
    {
      id: 'workout',
      title: t('settings.rows.workout', { defaultValue: 'Workout' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.workout', {
        defaultValue: 'exercise',
      }),
      route: 'WorkoutSettings',
    },
    a.connected && {
      id: 'cycle',
      title: cycleName,
      path: t('settings.title', { defaultValue: 'Settings' }),
      route: 'CycleSettings',
    },
    a.connected && {
      id: 'ai',
      title: t('settings.rows.ai', { defaultValue: 'AI' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.ai', {
        defaultValue: 'sparky assistant provider',
      }),
      route: 'AiSettings',
    },
    a.connected &&
      a.coaches && {
        id: 'coaches',
        title: t('coaches.settings.title', { defaultValue: 'Coaches' }),
        path: t('settings.title', { defaultValue: 'Settings' }),
        route: 'CoachSettings',
      },
    a.connected && {
      id: 'voice',
      title: t('voiceSettings.open', { defaultValue: 'Voice settings' }),
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.voice', {
        defaultValue: 'microphone speech',
      }),
      route: 'ChatSettings',
    },
    a.watch && {
      id: 'watch',
      title: watchName,
      path: t('settings.title', { defaultValue: 'Settings' }),
      keywords: t('settings.search.keywords.watch', {
        defaultValue: 'wear os',
      }),
      route: 'WatchSettings',
    },
    {
      id: 'dashboard',
      title: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.dashboard', {
        defaultValue: 'cards home',
      }),
      route: 'DashboardSettings',
    },
    a.connected && {
      id: 'diary',
      title: t('settings.rows.diary', { defaultValue: 'Diary' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      route: 'DiarySettings',
    },
    a.connected && {
      id: 'reports',
      title: t('settings.rows.reports', { defaultValue: 'Reports' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.reports', {
        defaultValue: 'charts',
      }),
      route: 'ReportsSettings',
    },
    {
      id: 'quickActions',
      title: t('settings.rows.addMenu', { defaultValue: 'Quick Actions' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.quickActions', {
        defaultValue: 'plus button add menu',
      }),
      route: 'AddMenuSettings',
    },
    {
      id: 'appIconShortcuts',
      title: t('settings.rows.appIconShortcuts', {
        defaultValue: 'App Icon Shortcuts',
      }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.appIconShortcuts', {
        defaultValue: 'launcher long press home screen pin quick actions',
      }),
      route: 'AppIconShortcutsSettings',
    },
    a.connected &&
      a.sessionAuth && {
        id: 'passkeys',
        title: t('screens.passkeys', { defaultValue: 'Passkeys' }),
        path: t('settings.rows.server', { defaultValue: 'Server' }),
        keywords: t('settings.search.keywords.passkeys', {
          defaultValue: 'face id fingerprint sign in',
        }),
        route: 'ServerSettings',
        settingId: 'passkeys',
      },
    a.connected &&
      a.sessionAuth && {
        id: 'changePassword',
        title: t('changePassword.title', { defaultValue: 'Change password' }),
        path: t('settings.rows.server', { defaultValue: 'Server' }),
        route: 'ServerSettings',
        settingId: 'changePassword',
      },
    {
      id: 'addServer',
      title: t('auth.addServer', { defaultValue: 'Add Server' }),
      path: t('settings.rows.server', { defaultValue: 'Server' }),
      route: 'ServerSettings',
      settingId: 'addServer',
    },
    a.hasServer && {
      id: 'offlineRefresh',
      title: t('offline.refreshRow', { defaultValue: 'Refresh now' }),
      path: t('settings.rows.offline', { defaultValue: 'Offline' }),
      keywords: t('settings.search.keywords.offlineRefresh', {
        defaultValue: 'download',
      }),
      route: 'OfflineSettings',
      settingId: 'offlineRefresh',
    },
    a.hasServer && {
      id: 'offlinePictures',
      title: t('offline.picturesOnMobileData', {
        defaultValue: 'Download pictures on mobile data',
      }),
      path: t('settings.rows.offline', { defaultValue: 'Offline' }),
      keywords: t('settings.search.keywords.offlinePictures', {
        defaultValue: 'cellular data images',
      }),
      route: 'OfflineSettings',
      settingId: 'offlinePictures',
    },
    a.hasServer && {
      id: 'offlineClear',
      title: t('offline.clearRow', { defaultValue: 'Clear offline data' }),
      path: t('settings.rows.offline', { defaultValue: 'Offline' }),
      keywords: t('settings.search.keywords.offlineClear', {
        defaultValue: 'cache delete storage',
      }),
      route: 'OfflineSettings',
      settingId: 'offlineClear',
    },
    {
      id: 'theme',
      title: t('settings.theme.title', { defaultValue: 'Theme' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.theme', {
        defaultValue: 'dark mode light amoled appearance colour color',
      }),
      route: 'AppSettings',
      settingId: 'theme',
    },
    {
      id: 'language',
      title: t('settings.language.title', { defaultValue: 'Language' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.language', {
        defaultValue: 'translation locale',
      }),
      route: 'AppSettings',
      settingId: 'language',
    },
    a.canRotate && {
      id: 'orientation',
      title: t('settings.screenOrientation.title', {
        defaultValue: 'Screen orientation',
      }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.orientation', {
        defaultValue: 'rotate landscape portrait',
      }),
      route: 'AppSettings',
      settingId: 'orientation',
    },
    a.liquidGlass && {
      id: 'liquidGlass',
      title: t('settings.liquidGlass.title', {
        defaultValue: 'Liquid Glass navigation',
      }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.liquidGlass', {
        defaultValue: 'tab bar ios 26',
      }),
      route: 'AppSettings',
      settingId: 'liquidGlass',
    },
    a.connected && {
      id: 'glucoseUnit',
      title: t('settings.glucoseUnit.title', { defaultValue: 'Glucose unit' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.glucoseUnit', {
        defaultValue: 'blood sugar mmol mg/dl',
      }),
      route: 'AppSettings',
      settingId: 'glucoseUnit',
    },
    a.connected && {
      id: 'weightTrend',
      title: t('settings.weightTrendSmoothing.title', {
        defaultValue: 'Weight trend smoothing',
      }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.weightTrend', {
        defaultValue: 'average chart',
      }),
      route: 'AppSettings',
      settingId: 'weightTrend',
    },
    a.connected && {
      id: 'frontOfPack',
      title: t('settings.nutriScore.regionTitle', {
        defaultValue: 'Front-of-pack warnings',
      }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.frontOfPack', {
        defaultValue: 'warning labels nutri-score',
      }),
      route: 'AppSettings',
      settingId: 'frontOfPack',
    },
    {
      id: 'haptics',
      title: t('settings.haptics.title', { defaultValue: 'Haptic Feedback' }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.haptics', {
        defaultValue: 'vibration vibrate',
      }),
      route: 'AppSettings',
      settingId: 'haptics',
    },
    {
      id: 'cameraShutter',
      title: t('settings.cameraShutter.title', {
        defaultValue: 'Camera shutter',
      }),
      path: t('settings.rows.app', { defaultValue: 'App Settings' }),
      keywords: t('settings.search.keywords.cameraShutter', {
        defaultValue: 'sound mute photo',
      }),
      route: 'AppSettings',
      settingId: 'cameraShutter',
    },
    {
      id: 'allowNotifications',
      title: t('notificationSettings.allow', {
        defaultValue: 'Allow Notifications',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.allowNotifications', {
        defaultValue: 'enable disable alerts',
      }),
      route: 'NotificationSettings',
      settingId: 'allowNotifications',
    },
    {
      id: 'restTimerAlert',
      title: t('notificationSettings.restTimer', {
        defaultValue: 'Rest Timer',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.restTimerAlert', {
        defaultValue: 'workout',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'restTimerAlert' : 'allowNotifications',
    },
    a.isOn('fasting') && {
      id: 'fastingGoals',
      title: t('notificationSettings.fastingGoals', {
        defaultValue: 'Fasting Goals',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'fastingGoals' : 'allowNotifications',
    },
    a.isOn('fasting') && {
      id: 'fastingTimer',
      title: t('notificationSettings.fastingLiveTimer', {
        defaultValue: 'Fasting Timer',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.fastingTimer', {
        defaultValue: 'live activity lock screen',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'fastingTimer' : 'allowNotifications',
    },
    a.isOn('medications') && {
      id: 'medicationReminders',
      title: t('notificationSettings.medicationReminders', {
        defaultValue: 'Medication Reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.medicationReminders', {
        defaultValue: 'pills dose',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'medicationReminders' : 'allowNotifications',
    },
    a.isOn('medications') && {
      id: 'repeatReminders',
      title: t('notificationSettings.repeatReminders', {
        defaultValue: 'Repeat Reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.repeatReminders', {
        defaultValue: 'medication',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts
        ? a.medicationReminders
          ? 'repeatReminders'
          : 'medicationReminders'
        : 'allowNotifications',
    },
    a.isOn('medications') && {
      id: 'hideMedicationNames',
      title: t('notificationSettings.hideMedicationNames', {
        defaultValue: 'Hide Medication Names',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.hideMedicationNames', {
        defaultValue: 'privacy',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts
        ? a.medicationReminders
          ? 'hideMedicationNames'
          : 'medicationReminders'
        : 'allowNotifications',
    },
    a.isOn('medications') && {
      id: 'consolidateReminders',
      title: t('notificationSettings.consolidateReminders', {
        defaultValue: 'Consolidate Reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.consolidateReminders', {
        defaultValue: 'group medication',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts
        ? a.medicationReminders
          ? 'consolidateReminders'
          : 'medicationReminders'
        : 'allowNotifications',
    },
    a.isOn('medications') && {
      id: 'snoozeInterval',
      title: t('notificationSettings.medicationSnoozeInterval', {
        defaultValue: 'Remind In',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.snoozeInterval', {
        defaultValue: 'remind later',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts
        ? a.medicationReminders
          ? 'snoozeInterval'
          : 'medicationReminders'
        : 'allowNotifications',
    },
    {
      id: 'waterReminders',
      title: t('notificationSettings.waterReminders', {
        defaultValue: 'Water Reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.waterReminders', {
        defaultValue: 'drink hydration',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'waterReminders' : 'allowNotifications',
    },
    {
      id: 'moodReminders',
      title: t('notificationSettings.moodCheckinReminders', {
        defaultValue: 'Check-in reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.moodReminders', {
        defaultValue: 'mood, journal, daily check-in',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'moodReminders' : 'allowNotifications',
    },
    {
      id: 'bedtimeReminder',
      title: t('notificationSettings.bedtimeReminder', {
        defaultValue: 'Bedtime reminder',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.bedtimeReminder', {
        defaultValue: 'sleep, wind down, bedtime',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'bedtimeReminder' : 'allowNotifications',
    },
    a.isOn('bowelTracking') && {
      id: 'bowelReminder',
      title: t('notificationSettings.bowelReminder', {
        defaultValue: 'Check-in reminder',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.bowelReminder', {
        defaultValue: 'bowel toilet constipation stool',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'bowelReminder' : 'allowNotifications',
    },
    a.isOn('oralCare') && {
      id: 'brushingReminders',
      title: t('notificationSettings.oralCareReminders', {
        defaultValue: 'Brushing reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.brushingReminders', {
        defaultValue: 'teeth oral care',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'brushingReminders' : 'allowNotifications',
    },
    a.isOn('routines') && {
      id: 'routineReminders',
      title: t('notificationSettings.routineReminders', {
        defaultValue: 'Routine reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.routineReminders', {
        defaultValue: 'habits',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'routineReminders' : 'allowNotifications',
    },
    a.isOn('immunizations') && {
      id: 'vaccineReminders',
      title: t('notificationSettings.immunizationReminders', {
        defaultValue: 'Vaccine reminders',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.vaccineReminders', {
        defaultValue: 'immunization',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'vaccineReminders' : 'allowNotifications',
    },
    {
      id: 'challengeWeek',
      title: t('notificationSettings.challengeWeek', {
        defaultValue: 'Week leader',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.challengeWeek', {
        defaultValue: 'leaderboard',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'challengeWeek' : 'allowNotifications',
    },
    {
      id: 'energyUnit',
      title: t('calorieSettings.energyUnitLabel', {
        defaultValue: 'Energy Unit',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.energyUnit', {
        defaultValue: 'kcal kilojoules kj',
      }),
      route: 'CalorieSettings',
      settingId: 'energyUnit',
    },
    {
      id: 'calorieMode',
      title: t('calorieSettings.modeLabel', { defaultValue: 'Calorie Mode' }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.calorieMode', {
        defaultValue: 'budget dynamic fixed adaptive tdee',
      }),
      route: 'CalorieSettings',
      settingId: 'calorieMode',
    },
    {
      id: 'workoutRefuel',
      title: t('calorieSettings.workoutRefuel.title', {
        defaultValue: 'Workout refuel',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.workoutRefuel', {
        defaultValue: 'exercise eat back run carbs adaptive',
      }),
      route: 'CalorieSettings',
      settingId: 'workoutRefuel',
    },
    {
      id: 'exerciseMacros',
      title: t('calorieSettings.adjustMacrosWithExercise', {
        defaultValue: 'Adjust macro goals with exercise calories',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.exerciseMacros', {
        defaultValue: 'protein carbs fat workout',
      }),
      route: 'CalorieSettings',
      settingId: 'exerciseMacros',
    },
    {
      id: 'weighInMacros',
      title: t('calorieSettings.autoUpdateMacrosWithWeighIn', {
        defaultValue: 'Auto-update g/kg macro goals after weigh-ins',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.weighInMacros', {
        defaultValue: 'weight',
      }),
      route: 'CalorieSettings',
      settingId: 'weighInMacros',
    },
    {
      id: 'includeResting',
      title: t('calorieSettings.includeResting', {
        defaultValue: 'Include Resting Calories',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.includeResting', {
        defaultValue: 'bmr',
      }),
      route: 'CalorieSettings',
      settingId: 'includeResting',
    },
    {
      id: 'goalMode',
      title: t('calorieSettings.goalMode.title', { defaultValue: 'Goal Mode' }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.goalMode', {
        defaultValue: 'cut bulk maintain deficit weekly',
      }),
      route: 'CalorieSettings',
      settingId: 'goalMode',
    },
    {
      id: 'safetyFloor',
      title: t('calorieSettings.safetyFloor.title', {
        defaultValue: 'Safety Floor',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.safetyFloor', {
        defaultValue: 'minimum calories',
      }),
      route: 'CalorieSettings',
      settingId: 'safetyFloor',
    },
    {
      id: 'externalBmr',
      title: t('calorieSettings.useExternalBmr', {
        defaultValue: 'Use measured BMR from check-ins and synced devices',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.externalBmr', {
        defaultValue: 'metabolic rate watch',
      }),
      route: 'CalorieSettings',
      settingId: 'externalBmr',
    },
    a.isIOS && {
      id: 'moveRing',
      title: t('calorieSettings.useMoveRingActiveCalories', {
        defaultValue: 'Use Move ring for active calories',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.moveRing', {
        defaultValue: 'apple watch active calories',
      }),
      route: 'CalorieSettings',
      settingId: 'moveRing',
    },
    {
      id: 'mealTypes',
      title: t('foodSettings.mealTypes.title', { defaultValue: 'Meal Types' }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.mealTypes', {
        defaultValue: 'breakfast lunch dinner snack custom meals',
      }),
      route: 'FoodSettings',
      settingId: 'mealTypes',
    },
    {
      id: 'allergens',
      title: t('foodSettings.allergens.title', { defaultValue: 'Allergens' }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.allergens', {
        defaultValue: 'warning gluten nuts',
      }),
      route: 'FoodSettings',
      settingId: 'allergens',
    },
    {
      id: 'customNutrients',
      title: t('foodSettings.nutrients.custom', {
        defaultValue: 'Custom Nutrients',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.customNutrients', {
        defaultValue: 'vitamins',
      }),
      route: 'FoodSettings',
      settingId: 'customNutrients',
    },
    {
      id: 'nutrientDisplay',
      title: t('foodSettings.nutrients.display', {
        defaultValue: 'Nutrient Display',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.nutrientDisplay', {
        defaultValue: 'show hide order',
      }),
      route: 'FoodSettings',
      settingId: 'nutrientDisplay',
    },
    {
      id: 'netCarbs',
      title: t('foodSettings.netCarbs.title', {
        defaultValue: 'Show Net Carbs',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.netCarbs', {
        defaultValue: 'fiber keto',
      }),
      route: 'FoodSettings',
      settingId: 'netCarbs',
    },
    {
      id: 'startQuantity',
      title: t('foodSettings.startQuantity.title', {
        defaultValue: 'Starting Quantity',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.startQuantity', {
        defaultValue: 'default serving amount',
      }),
      route: 'FoodSettings',
      settingId: 'startQuantity',
    },
    {
      id: 'shareFoods',
      title: t('foodSettings.shareFoods.title', {
        defaultValue: 'Share New Foods Publicly',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.shareFoods', {
        defaultValue: 'public',
      }),
      route: 'FoodSettings',
      settingId: 'shareFoods',
    },
    {
      id: 'shareExercises',
      title: t('foodSettings.shareExercises.title', {
        defaultValue: 'Share New Exercises Publicly',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.shareExercises', {
        defaultValue: 'public',
      }),
      route: 'FoodSettings',
      settingId: 'shareExercises',
    },
    {
      id: 'carbBasis',
      title: t('foodSettings.carbBasis.title', {
        defaultValue: 'UK/EU Carb Labels (Excl. Fiber)',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      route: 'FoodSettings',
      settingId: 'carbBasis',
    },
    {
      id: 'servingUnit',
      title: t('foodSettings.servingUnit.title', {
        defaultValue: 'Imperial Food Serving Units (oz)',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.servingUnit', {
        defaultValue: 'imperial oz ounces grams',
      }),
      route: 'FoodSettings',
      settingId: 'servingUnit',
    },
    {
      id: 'foodSource',
      title: t('foodSettings.foodSource.title', {
        defaultValue: 'Default Food Provider',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.foodSource', {
        defaultValue: 'provider openfoodfacts usda search',
      }),
      route: 'FoodSettings',
      settingId: 'foodSource',
    },
    {
      id: 'autoScale',
      title: t('foodSettings.openFacts.title', {
        defaultValue: 'Adjust Open Food Facts Values',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.autoScale', {
        defaultValue: 'online import',
      }),
      route: 'FoodSettings',
      settingId: 'autoScale',
    },
    {
      id: 'barcode',
      title: t('foodSettings.barcode.title', {
        defaultValue: 'Barcode Scanning',
      }),
      path: t('settings.rows.food', { defaultValue: 'Food' }),
      keywords: t('settings.search.keywords.barcode', {
        defaultValue: 'scan provider',
      }),
      route: 'FoodSettings',
      settingId: 'barcode',
    },
    a.connected &&
      a.isOn('fasting') && {
        id: 'fastingAuto',
        title: t('fastingSettings.autoCalculate', {
          defaultValue: 'Auto-calculate fasting from meals',
        }),
        path: t('settings.rows.fasting', { defaultValue: 'Fasting' }),
        route: 'FastingSettings',
        settingId: 'fastingAuto',
      },
    a.connected &&
      a.isOn('fasting') && {
        id: 'fastingProtocol',
        title: t('fastingSettings.protocol', {
          defaultValue: 'Default fasting protocol',
        }),
        path: t('settings.rows.fasting', { defaultValue: 'Fasting' }),
        keywords: t('settings.search.keywords.fastingProtocol', {
          defaultValue: '16:8 eating window',
        }),
        route: 'FastingSettings',
        settingId: 'fastingProtocol',
      },
    a.connected &&
      a.isOn('fasting') && {
        id: 'fastingCalorieThreshold',
        title: t('fastingSettings.calorieThreshold', {
          defaultValue: 'Calorie threshold',
        }),
        path: t('settings.rows.fasting', { defaultValue: 'Fasting' }),
        keywords: t('settings.search.keywords.fastingCalorieThreshold', {
          defaultValue: 'snack drink break fast',
        }),
        route: 'FastingSettings',
        settingId: 'fastingCalorieThreshold',
      },
    a.connected &&
      a.isOn('fasting') && {
        id: 'fastingMealDuration',
        title: t('fastingSettings.mealDuration', {
          defaultValue: 'Meal duration',
        }),
        path: t('settings.rows.fasting', { defaultValue: 'Fasting' }),
        keywords: t('settings.search.keywords.fastingMealDuration', {
          defaultValue: 'eating time automatic fast start',
        }),
        route: 'FastingSettings',
        settingId: 'fastingMealDuration',
      },
    a.connected &&
      a.isOn('fasting') && {
        id: 'fastingPreEnd',
        title: t('fastingSettings.preEndAlert', {
          defaultValue: 'Pre-goal warning (minutes)',
        }),
        path: t('settings.rows.fasting', { defaultValue: 'Fasting' }),
        keywords: t('settings.search.keywords.fastingPreEnd', {
          defaultValue: 'reminder before goal',
        }),
        route: 'FastingSettings',
        settingId: 'fastingPreEnd',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady &&
      !a.discreet && {
        id: 'cycleLength',
        title: t('cycleSettings.fields.averageCycleLength', {
          defaultValue: 'Average Cycle Length',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.cycleLength', {
          defaultValue: 'days override',
        }),
        route: 'CycleSettings',
        settingId: 'cycleLength',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady &&
      !a.discreet && {
        id: 'periodLength',
        title: t('cycleSettings.fields.averagePeriodLength', {
          defaultValue: 'Average Period Length',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.periodLength', {
          defaultValue: 'days override',
        }),
        route: 'CycleSettings',
        settingId: 'periodLength',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady &&
      !a.discreet && {
        id: 'lutealLength',
        title: t('cycleSettings.fields.lutealLength', {
          defaultValue: 'Luteal Phase Length',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.lutealLength', {
          defaultValue: 'ovulation',
        }),
        route: 'CycleSettings',
        settingId: 'lutealLength',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady &&
      !a.discreet && {
        id: 'fertileWindow',
        title: t('cycleSettings.fields.showFertileWindow', {
          defaultValue: 'Show Fertile Window',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.fertileWindow', {
          defaultValue: 'ovulation calendar',
        }),
        route: 'CycleSettings',
        settingId: 'fertileWindow',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady && {
        id: 'cycleTerminology',
        title: t('cycleSettings.fields.terminology', {
          defaultValue: 'Terminology',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.cycleTerminology', {
          defaultValue: 'wording labels',
        }),
        route: 'CycleSettings',
        settingId: 'cycleTerminology',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady &&
      !a.discreet && {
        id: 'cycleExport',
        title: t('cycleSettings.fields.export', {
          defaultValue: 'Export Cycle & Pregnancy Data',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.cycleExport', {
          defaultValue: 'download json',
        }),
        route: 'CycleSettings',
        settingId: 'cycleExport',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady && {
        id: 'cycleReset',
        title: t('cycleSettings.fields.reset', {
          defaultValue: 'Reset Onboarding Wizard',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.cycleReset', {
          defaultValue: 'setup again',
        }),
        route: 'CycleSettings',
        settingId: 'cycleReset',
      },
    a.watch &&
      a.isIOS && {
        id: 'watchSetMetrics',
        title: t('watchSettings.setScreenMetricsTitle', {
          defaultValue: 'Metrics on the set screen',
        }),
        path: watchName,
        keywords: t('settings.search.keywords.watchSetMetrics', {
          defaultValue: 'heart rate calories elapsed',
        }),
        route: 'WatchSettings',
        settingId: 'watchSetMetrics',
      },
    a.watch &&
      a.isIOS && {
        id: 'watchUpNext',
        title: t('watchSettings.upNextTitle', {
          defaultValue: 'Up Next page',
        }),
        path: watchName,
        keywords: t('settings.search.keywords.watchUpNext', {
          defaultValue: 'swap next exercise',
        }),
        route: 'WatchSettings',
        settingId: 'watchUpNext',
      },
    a.watch &&
      a.isIOS && {
        id: 'watchLargerText',
        title: t('watchSettings.largerTextTitle', {
          defaultValue: 'Larger text on the watch',
        }),
        path: watchName,
        keywords: t('settings.search.keywords.watchLargerText', {
          defaultValue: 'font size',
        }),
        route: 'WatchSettings',
        settingId: 'watchLargerText',
      },
    a.watch && {
      id: 'watchHoldCountdown',
      title: t('watchSettings.holdCountdownTitle', {
        defaultValue: 'Countdown before holds',
      }),
      path: watchName,
      keywords: t('settings.search.keywords.watchHoldCountdown', {
        defaultValue: 'get ready timed',
      }),
      route: 'WatchSettings',
      settingId: 'watchHoldCountdown',
    },
    a.connected &&
      a.coaches && {
        id: 'coachCheckInNow',
        title: t('coaches.checkInNow.title', {
          defaultValue: 'Check in now',
        }),
        path: t('coaches.settings.title', { defaultValue: 'Coaches' }),
        keywords: t('settings.search.keywords.coachCheckInNow', {
          defaultValue: 'run coaches',
        }),
        route: 'CoachSettings',
        settingId: 'coachCheckInNow',
      },
    a.connected &&
      a.coaches && {
        id: 'coachSchedule',
        title: t('coaches.schedule.title', {
          defaultValue: 'When coaches check in',
        }),
        path: t('coaches.settings.title', { defaultValue: 'Coaches' }),
        keywords: t('settings.search.keywords.coachSchedule', {
          defaultValue: 'time schedule',
        }),
        route: 'CoachSettings',
        settingId: 'coachSchedule',
      },
    a.connected &&
      a.coaches && {
        id: 'coachMaxMessages',
        title: t('coaches.schedule.maxMessages', {
          defaultValue: 'At most this many messages a day',
        }),
        path: t('coaches.settings.title', { defaultValue: 'Coaches' }),
        keywords: t('settings.search.keywords.coachMaxMessages', {
          defaultValue: 'daily limit',
        }),
        route: 'CoachSettings',
        settingId: 'coachMaxMessages',
      },
    a.connected && {
      id: 'activityLevel',
      title: t('calorieSettings.activityLevel', {
        defaultValue: 'Activity Level',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.activityLevel', {
        defaultValue: 'sedentary active',
      }),
      route: 'CalorieSettings',
      settingId: 'activityLevel',
    },
    a.connected && {
      id: 'goalCalculation',
      title: t('calorieSettings.goalMode.calculationMethod', {
        defaultValue: 'Calculation Method',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.goalCalculation', {
        defaultValue: 'goal mode',
      }),
      route: 'CalorieSettings',
      settingId: 'goalCalculation',
    },
    a.connected && {
      id: 'voiceModel',
      title: t('voiceSettings.model', {
        defaultValue: 'Voice model',
      }),
      path: t('voiceSettings.open', { defaultValue: 'Voice settings' }),
      keywords: t('settings.search.keywords.voiceModel', {
        defaultValue: 'ai speech',
      }),
      route: 'ChatSettings',
      settingId: 'voiceModel',
    },
    {
      id: 'restSoundSilent',
      title: t('workoutSettings.restSoundSilent', {
        defaultValue: 'Play through silent mode',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.restSoundSilent', {
        defaultValue: 'mute chime',
      }),
      route: 'WorkoutSettings',
      settingId: 'restSoundSilent',
    },
    a.connected && {
      id: 'exerciseCalorieShare',
      title: t('calorieSettings.exerciseCaloriesApplied', {
        defaultValue: 'Exercise Calories Applied',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.exerciseCalorieShare', {
        defaultValue: 'eat back percentage',
      }),
      route: 'CalorieSettings',
      settingId: 'exerciseCalorieShare',
    },
    a.connected && {
      id: 'allowNegative',
      title: t('calorieSettings.allowNegative', {
        defaultValue: 'Allow Lower Fallback Projection',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      keywords: t('settings.search.keywords.allowNegative', {
        defaultValue: 'below goal',
      }),
      route: 'CalorieSettings',
      settingId: 'allowNegative',
    },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady &&
      !a.discreet && {
        id: 'cycleConditions',
        title: t('cycleSettings.groups.conditions', {
          defaultValue: 'Conditions',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.cycleConditions', {
          defaultValue: 'pcos endometriosis',
        }),
        route: 'CycleSettings',
        settingId: 'cycleConditions',
      },
    a.connected && {
      id: 'displayZones',
      title: t('heartRateZones.display.searchTitle', {
        defaultValue: 'Zones shown',
      }),
      path: t('settings.rows.heartRateZones', {
        defaultValue: 'Heart Rate Zones',
      }),
      keywords: t('settings.search.keywords.displayZones', {
        defaultValue: 'number of zones',
      }),
      route: 'HeartRateZonesSettings',
      settingId: 'displayZones',
    },
    {
      id: 'waterReminderInterval',
      title: t('notificationSettings.waterReminderInterval', {
        defaultValue: 'Remind After',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.waterReminderInterval', {
        defaultValue: 'water drink how often',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'waterReminderInterval' : 'allowNotifications',
    },
    {
      id: 'waterReminderStart',
      title: t('notificationSettings.waterReminderStart', {
        defaultValue: 'Start Time',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.waterReminderStart', {
        defaultValue: 'water reminder from',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'waterReminderStart' : 'allowNotifications',
    },
    {
      id: 'waterReminderEnd',
      title: t('notificationSettings.waterReminderEnd', {
        defaultValue: 'End Time',
      }),
      path: t('settings.notifications.title', {
        defaultValue: 'Notifications',
      }),
      keywords: t('settings.search.keywords.waterReminderEnd', {
        defaultValue: 'water reminder until',
      }),
      route: 'NotificationSettings',
      settingId: a.alerts ? 'waterReminderEnd' : 'allowNotifications',
    },
    {
      id: 'runWindow',
      title: t('workoutSettings.runWindow', {
        defaultValue: 'Best time to run',
      }),
      path: t('screens.workoutSettings', {
        defaultValue: 'Workout Settings',
      }),
      keywords: t('settings.search.keywords.runWindow', {
        defaultValue: 'weather forecast running hour',
      }),
      route: 'WorkoutSettings',
      settingId: 'runWindow',
    },
    {
      id: 'runWindowEarliest',
      title: t('runWindowSettings.earliest', {
        defaultValue: 'Earliest I can run',
      }),
      path: t('workoutSettings.runWindow', {
        defaultValue: 'Best time to run',
      }),
      keywords: t('settings.search.keywords.runWindowEarliest', {
        defaultValue: 'morning start hour',
      }),
      route: 'RunWindowSettings',
      settingId: 'runWindowEarliest',
    },
    {
      id: 'runWindowLatest',
      title: t('runWindowSettings.latest', {
        defaultValue: 'Done running by',
      }),
      path: t('workoutSettings.runWindow', {
        defaultValue: 'Best time to run',
      }),
      keywords: t('settings.search.keywords.runWindowLatest', {
        defaultValue: 'evening end hour',
      }),
      route: 'RunWindowSettings',
      settingId: 'runWindowLatest',
    },
    {
      id: 'runWindowAvoidDark',
      title: t('runWindowSettings.avoidDark', {
        defaultValue: 'Avoid the dark',
      }),
      path: t('workoutSettings.runWindow', {
        defaultValue: 'Best time to run',
      }),
      keywords: t('settings.search.keywords.runWindowAvoidDark', {
        defaultValue: 'daylight night sunrise sunset',
      }),
      route: 'RunWindowSettings',
      settingId: 'runWindowAvoidDark',
    },
    {
      id: 'runWindowArea',
      title: t('runWindowSettings.area', {
        defaultValue: 'My area',
      }),
      path: t('workoutSettings.runWindow', {
        defaultValue: 'Best time to run',
      }),
      keywords: t('settings.search.keywords.runWindowArea', {
        defaultValue: 'home town place weather',
      }),
      route: 'RunWindowSettings',
      settingId: 'runWindowArea',
    },
    {
      id: 'treadmillStride',
      title: t('treadmillSettings.strideSection', {
        defaultValue: 'Your stride',
      }),
      path: t('workoutSettings.treadmillStride', {
        defaultValue: 'Treadmill & stride',
      }),
      keywords: t('settings.search.keywords.treadmillStride', {
        defaultValue: 'step length walk run',
      }),
      route: 'TreadmillSettings',
      settingId: 'treadmillStride',
    },
    {
      id: 'treadmillDisplay',
      title: t('treadmillSettings.treadmillRow', {
        defaultValue: 'Treadmill display',
      }),
      path: t('workoutSettings.treadmillStride', {
        defaultValue: 'Treadmill & stride',
      }),
      keywords: t('settings.search.keywords.treadmillDisplay', {
        defaultValue: 'accuracy calibrate distance',
      }),
      route: 'TreadmillSettings',
      settingId: 'treadmillDisplay',
    },
    {
      id: 'treadmillWatchEstimate',
      title: t('treadmillSettings.watchScale', {
        defaultValue: 'Watch’s own estimate',
      }),
      path: t('workoutSettings.treadmillStride', {
        defaultValue: 'Treadmill & stride',
      }),
      keywords: t('settings.search.keywords.treadmillWatchEstimate', {
        defaultValue: 'calibrate distance',
      }),
      route: 'TreadmillSettings',
      settingId: 'treadmillWatchEstimate',
    },
    a.watch && {
      id: 'watchTopLine',
      title: t('watchSettings.topLineTitle', {
        defaultValue: 'Top line',
      }),
      path: watchName,
      keywords: t('settings.search.keywords.watchTopLine', {
        defaultValue: 'elapsed time heart rate',
      }),
      route: 'WatchSettings',
      settingId: 'watchTopLine',
    },
    a.watch && {
      id: 'watchCountdown',
      title: t('watchSettings.countdownTitle', {
        defaultValue: 'Countdown sound & haptic',
      }),
      path: watchName,
      keywords: t('settings.search.keywords.watchCountdown', {
        defaultValue: 'rest timer beep',
      }),
      route: 'WatchSettings',
      settingId: 'watchCountdown',
    },
    a.connected && {
      id: 'aiActiveService',
      title: t('aiServices.activeLabel', {
        defaultValue: 'Used for chat and AI features',
      }),
      path: t('settings.rows.ai', { defaultValue: 'AI' }),
      keywords: t('settings.search.keywords.aiActiveService', {
        defaultValue: 'model provider',
      }),
      route: 'AiSettings',
      settingId: 'aiActiveService',
    },
    a.connected && {
      id: 'aiVisionService',
      title: t('aiServices.visionLabel', {
        defaultValue: 'Used for photos and labels',
      }),
      path: t('settings.rows.ai', { defaultValue: 'AI' }),
      keywords: t('settings.search.keywords.aiVisionService', {
        defaultValue: 'vision model',
      }),
      route: 'AiSettings',
      settingId: 'aiVisionService',
    },
    {
      id: 'guidedMode',
      title: t('guidedWorkout.settings.enabled', {
        defaultValue: 'Guided mode',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.guidedMode', {
        defaultValue: 'voice coach cues',
      }),
      route: 'WorkoutSettings',
      settingId: 'guidedMode',
    },
    {
      id: 'guidedVoice',
      title: t('guidedWorkout.settings.voice', {
        defaultValue: 'Voice',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.guidedVoice', {
        defaultValue: 'spoken guided speech',
      }),
      route: 'WorkoutSettings',
      settingId: 'guidedVoice',
    },
    {
      id: 'guidedRate',
      title: t('guidedWorkout.settings.rate', {
        defaultValue: 'Speech rate',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.guidedRate', {
        defaultValue: 'guided speech speed',
      }),
      route: 'WorkoutSettings',
      settingId: 'guidedRate',
    },
    {
      id: 'guidedCountdown',
      title: t('guidedWorkout.settings.countdown', {
        defaultValue: 'Get-ready countdown',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.guidedCountdown', {
        defaultValue: 'guided count in',
      }),
      route: 'WorkoutSettings',
      settingId: 'guidedCountdown',
    },
    a.connected &&
      a.isOn('fasting') && {
        id: 'eatingWindowAlert',
        title: t('fastingSettings.eatingWindowAlert', {
          defaultValue: 'Goal & eating window alerts',
        }),
        path: t('settings.rows.fasting', { defaultValue: 'Fasting' }),
        keywords: t('settings.search.keywords.eatingWindowAlert', {
          defaultValue: 'notification',
        }),
        route: 'FastingSettings',
        settingId: 'eatingWindowAlert',
      },
    {
      id: 'defaultRest',
      title: t('workoutSettings.defaultRest', {
        defaultValue: 'Default rest period',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.defaultRest', {
        defaultValue: 'between sets',
      }),
      route: 'WorkoutSettings',
      settingId: 'defaultRest',
    },
    {
      id: 'restSound',
      title: t('workoutSettings.restSound', {
        defaultValue: 'Rest timer sound',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.restSound', {
        defaultValue: 'beep chime',
      }),
      route: 'WorkoutSettings',
      settingId: 'restSound',
    },
    {
      id: 'liveEvents',
      title: t('workoutSettings.liveEvents', {
        defaultValue: 'Live workout webhooks',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.liveEvents', {
        defaultValue: 'webhooks home assistant',
      }),
      route: 'WorkoutSettings',
      settingId: 'liveEvents',
    },
    {
      id: 'duckMusic',
      title: t('workoutSettings.duckMusic', {
        defaultValue: 'Lower music during cues',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.duckMusic', {
        defaultValue: 'volume audio',
      }),
      route: 'WorkoutSettings',
      settingId: 'duckMusic',
    },
    a.headphoneHeartRate && {
      id: 'headphoneHeartRate',
      title: t('workoutSettings.headphoneHeartRate', {
        defaultValue: 'Headphone heart rate',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.headphoneHeartRate', {
        defaultValue: 'airpods',
      }),
      route: 'WorkoutSettings',
      settingId: 'headphoneHeartRate',
    },
    {
      id: 'keepAwake',
      title: t('workoutSettings.keepAwake', {
        defaultValue: 'Keep screen awake',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.keepAwake', {
        defaultValue: 'screen sleep lock',
      }),
      route: 'WorkoutSettings',
      settingId: 'keepAwake',
    },
    {
      id: 'restEndFocus',
      title: t('workoutSettings.restEndFocus', {
        defaultValue: 'Focus the next set when a rest ends',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      route: 'WorkoutSettings',
      settingId: 'restEndFocus',
    },
    {
      id: 'plannedPlaceholders',
      title: t('workoutSettings.plannedPlaceholders', {
        defaultValue: 'Use planned values as placeholders',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.plannedPlaceholders', {
        defaultValue: 'preset weight reps',
      }),
      route: 'WorkoutSettings',
      settingId: 'plannedPlaceholders',
    },
    {
      id: 'exercisePhoto',
      title: t('workoutSettings.focusMedia', {
        defaultValue: 'Exercise photo',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.exercisePhoto', {
        defaultValue: 'image size',
      }),
      route: 'WorkoutSettings',
      settingId: 'exercisePhoto',
    },
    {
      id: 'exerciseSearchLanguage',
      title: t('workoutSettings.exerciseSearchLanguage', {
        defaultValue: 'Exercise search language',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      route: 'WorkoutSettings',
      settingId: 'exerciseSearchLanguage',
    },
    {
      id: 'warmup',
      title: t('workoutSettings.warmupCalculator', {
        defaultValue: 'Warm-up calculator',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.warmup', {
        defaultValue: 'warm-up sets',
      }),
      route: 'WorkoutSettings',
      settingId: 'warmup',
    },
    {
      id: 'treadmill',
      title: t('workoutSettings.treadmillStride', {
        defaultValue: 'Treadmill & stride',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.treadmill', {
        defaultValue: 'stride distance',
      }),
      route: 'WorkoutSettings',
      settingId: 'treadmill',
    },
    {
      id: 'adaptiveCoaching',
      title: t('workoutSettings.adaptiveCoaching', {
        defaultValue: 'Adaptive suggestions',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.adaptiveCoaching', {
        defaultValue: 'progression deload',
      }),
      route: 'WorkoutSettings',
      settingId: 'adaptiveCoaching',
    },
    a.sessionAdjustments && {
      id: 'sessionAdjustments',
      title: t('workoutSettings.sessionAdjustments', {
        defaultValue: "Suggest changes to today's workout",
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.sessionAdjustments', {
        defaultValue: 'recovery tired muscles short on time',
      }),
      route: 'WorkoutSettings',
      settingId: 'sessionAdjustments',
    },
    {
      id: 'variations',
      title: t('workoutSettings.variationSuggestions', {
        defaultValue: 'Variation suggestions',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.variations', {
        defaultValue: 'alternatives',
      }),
      route: 'WorkoutSettings',
      settingId: 'variations',
    },
    {
      id: 'heartRateZones',
      title: t('settings.rows.heartRateZones', {
        defaultValue: 'Heart Rate Zones',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.heartRateZones', {
        defaultValue: 'max resting',
      }),
      route: 'WorkoutSettings',
      settingId: 'heartRateZones',
    },
    {
      id: 'guidedWorkout',
      title: t('guidedWorkout.settings.section', {
        defaultValue: 'Guided workouts',
      }),
      path: t('settings.rows.workout', { defaultValue: 'Workout' }),
      keywords: t('settings.search.keywords.guidedWorkout', {
        defaultValue: 'voice countdown speech',
      }),
      route: 'WorkoutSettings',
      settingId: 'guidedWorkout',
    },
    {
      id: 'warmupEnabled',
      title: t('warmupSettings.enabled', {
        defaultValue: 'Warm-up Calculator',
      }),
      path: t('workoutSettings.warmupCalculator', {
        defaultValue: 'Warm-up calculator',
      }),
      keywords: t('settings.search.keywords.warmupEnabled', {
        defaultValue: 'warm-up',
      }),
      route: 'WarmupSettings',
      settingId: 'warmupEnabled',
    },
    {
      id: 'warmupMethod',
      title: t('warmupSettings.method', { defaultValue: 'Warmup Method' }),
      path: t('workoutSettings.warmupCalculator', {
        defaultValue: 'Warm-up calculator',
      }),
      keywords: t('settings.search.keywords.warmupMethod', {
        defaultValue: 'percent reps',
      }),
      route: 'WarmupSettings',
      settingId: 'warmupMethod',
    },
    {
      id: 'plateRounding',
      title: t('warmupSettings.plateRounding', {
        defaultValue: 'Plate rounding',
      }),
      path: t('workoutSettings.warmupCalculator', {
        defaultValue: 'Warm-up calculator',
      }),
      route: 'WarmupSettings',
      settingId: 'plateRounding',
    },
    {
      id: 'dumbbellRounding',
      title: t('warmupSettings.dumbbellRounding', {
        defaultValue: 'Dumbbell rounding',
      }),
      path: t('workoutSettings.warmupCalculator', {
        defaultValue: 'Warm-up calculator',
      }),
      route: 'WarmupSettings',
      settingId: 'dumbbellRounding',
    },
    a.connected && {
      id: 'zoneMethod',
      title: t('heartRateZones.method.title', {
        defaultValue: 'How zones are worked out',
      }),
      path: t('settings.rows.heartRateZones', {
        defaultValue: 'Heart Rate Zones',
      }),
      route: 'HeartRateZonesSettings',
      settingId: 'zoneMethod',
    },
    a.connected && {
      id: 'maxHeartRate',
      title: t('heartRateZones.maxHr', {
        defaultValue: 'Max heart rate (bpm)',
      }),
      path: t('settings.rows.heartRateZones', {
        defaultValue: 'Heart Rate Zones',
      }),
      keywords: t('settings.search.keywords.maxHeartRate', {
        defaultValue: 'resting',
      }),
      route: 'HeartRateZonesSettings',
      settingId: 'maxHeartRate',
    },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady && {
        id: 'trackingMode',
        title: t('cycleSettings.fields.trackingMode', {
          defaultValue: 'Tracking Mode',
        }),
        path: cycleName,
        route: 'CycleSettings',
        settingId: 'trackingMode',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady &&
      !a.discreet && {
        id: 'birthControl',
        title: t('cycleSettings.fields.birthControl', {
          defaultValue: 'Birth Control Method',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.birthControl', {
          defaultValue: 'pill iud contraception',
        }),
        route: 'CycleSettings',
        settingId: 'birthControl',
      },
    a.connected &&
      a.isOn('cycle') &&
      a.cycleReady && {
        id: 'discreetMode',
        title: t('cycleSettings.fields.discreetMode', {
          defaultValue: 'Discreet Mode',
        }),
        path: cycleName,
        keywords: t('settings.search.keywords.discreetMode', {
          defaultValue: 'privacy',
        }),
        route: 'CycleSettings',
        settingId: 'discreetMode',
      },
    a.connected && {
      id: 'chatTimestamps',
      title: t('aiSettings.chatTimestamps.title', {
        defaultValue: 'Show message timestamps',
      }),
      path: t('settings.rows.ai', { defaultValue: 'AI' }),
      keywords: t('settings.search.keywords.chatTimestamps', {
        defaultValue: 'date time clock history sparky coach',
      }),
      route: 'AiSettings',
      settingId: 'chatTimestamps',
    },
    a.connected &&
      a.onDeviceScan && {
        id: 'onDeviceScan',
        title: t('aiSettings.onDevice.labelScan.title', {
          defaultValue: 'Scan Labels On Device',
        }),
        path: t('settings.rows.ai', { defaultValue: 'AI' }),
        keywords: t('settings.search.keywords.onDeviceScan', {
          defaultValue: 'label apple intelligence gemini',
        }),
        route: 'AiSettings',
        settingId: 'onDeviceScan',
      },
    a.connected && {
      id: 'voiceInput',
      title: t('voiceSettings.title', { defaultValue: 'Voice input' }),
      path: t('voiceSettings.open', { defaultValue: 'Voice settings' }),
      keywords: t('settings.search.keywords.voiceInput', {
        defaultValue: 'microphone dictation',
      }),
      route: 'ChatSettings',
      settingId: 'voiceInput',
    },
    a.connected &&
      a.coaches && {
        id: 'coachPause',
        title: t('coaches.pause.title', { defaultValue: 'Pause coaches' }),
        path: t('coaches.settings.title', { defaultValue: 'Coaches' }),
        keywords: t('settings.search.keywords.coachPause', {
          defaultValue: 'mute snooze',
        }),
        route: 'CoachSettings',
        settingId: 'coachPause',
      },
    a.connected &&
      a.coaches && {
        id: 'coachAboutMe',
        title: t('coaches.aboutMe.title', { defaultValue: 'About me' }),
        path: t('coaches.settings.title', { defaultValue: 'Coaches' }),
        keywords: t('settings.search.keywords.coachAboutMe', {
          defaultValue: 'diet tone',
        }),
        route: 'CoachSettings',
        settingId: 'coachAboutMe',
      },
    a.connected &&
      a.coaches && {
        id: 'coachNotifications',
        title: t('coaches.notifications.title', {
          defaultValue: 'Phone notifications',
        }),
        path: t('coaches.settings.title', { defaultValue: 'Coaches' }),
        keywords: t('settings.search.keywords.coachNotifications', {
          defaultValue: 'alerts',
        }),
        route: 'CoachSettings',
        settingId: 'coachNotifications',
      },
    a.watch && {
      id: 'watchComplications',
      title: t('watchSettings.complicationsRow', {
        defaultValue: 'Your complications',
      }),
      path: watchName,
      keywords: t('settings.search.keywords.watchComplications', {
        defaultValue: 'watch face',
      }),
      route: 'WatchSettings',
      settingId: 'watchComplications',
    },
    a.watch &&
      a.isIOS && {
        id: 'doubleTap',
        title: t('watchSettings.doubleTapTitle', {
          defaultValue: 'Double-tap to log a set',
        }),
        path: watchName,
        keywords: t('settings.search.keywords.doubleTap', {
          defaultValue: 'gesture',
        }),
        route: 'WatchSettings',
        settingId: 'doubleTap',
      },
    a.watch && {
      id: 'watchRpe',
      title: t('watchSettings.rpeTitle', {
        defaultValue: 'Ask for effort (RPE) after each set',
      }),
      path: watchName,
      keywords: t('settings.search.keywords.watchRpe', {
        defaultValue: 'effort',
      }),
      route: 'WatchSettings',
      settingId: 'watchRpe',
    },
    a.watch && {
      id: 'setInput',
      title: t('watchSettings.setInputTitle', { defaultValue: 'Set input' }),
      path: watchName,
      keywords: t('settings.search.keywords.setInput', {
        defaultValue: 'keypad crown wheel',
      }),
      route: 'WatchSettings',
      settingId: 'setInput',
    },
    a.watch && {
      id: 'watchWorkoutView',
      title: t('watchSettings.newWorkoutTitle', {
        defaultValue: 'New workout view',
      }),
      path: watchName,
      keywords: t('settings.search.keywords.watchWorkoutView', {
        defaultValue: 'layout',
      }),
      route: 'WatchSettings',
      settingId: 'watchWorkoutView',
    },
    a.watch && {
      id: 'watchPages',
      title: t('watchSettings.pagesTitle', { defaultValue: 'Pages' }),
      path: watchName,
      keywords: t('settings.search.keywords.watchPages', {
        defaultValue: 'order hide',
      }),
      route: 'WatchSettings',
      settingId: 'watchPages',
    },
    a.connected && {
      id: 'diarySummary',
      title: t('diarySettings.summary', { defaultValue: 'Diary Summary' }),
      path: t('settings.rows.diary', { defaultValue: 'Diary' }),
      keywords: t('settings.search.keywords.diarySummary', {
        defaultValue: 'macros totals',
      }),
      route: 'DiarySettings',
      settingId: 'diarySummary',
    },
    a.connected && {
      id: 'liveTotals',
      title: t('diarySettings.liveDailyTotals', {
        defaultValue: 'Live Daily Totals',
      }),
      path: t('settings.rows.diary', { defaultValue: 'Diary' }),
      route: 'DiarySettings',
      settingId: 'liveTotals',
    },
    a.connected && {
      id: 'diaryNutrients',
      title: t('diarySettings.customNutrientDisplay', {
        defaultValue: 'Custom Nutrient Display',
      }),
      path: t('settings.rows.diary', { defaultValue: 'Diary' }),
      route: 'DiarySettings',
      settingId: 'diaryNutrients',
    },
    {
      id: 'dashboardCards',
      title: t('dashboardSettings.title', {
        defaultValue: 'Dashboard Settings',
      }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.dashboardCards', {
        defaultValue: 'reorder hide cards',
      }),
      route: 'DashboardSettings',
    },
    {
      id: 'dashboardPages',
      title: t('dashboardPages.title', { defaultValue: 'Dashboard pages' }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.dashboardPages', {
        defaultValue: 'pages tabs layout add edit rename reorder icons cards',
      }),
      route: 'DashboardSettings',
      settingId: 'dashboardPages',
    },
    {
      id: 'dashboardOpeningMode',
      title: t('dashboardPages.opening', { defaultValue: 'Starting page' }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.dashboardOpeningMode', {
        defaultValue: 'first last used launch',
      }),
      route: 'DashboardSettings',
      settingId: 'dashboardOpeningMode',
    },
    {
      id: 'dashboardExport',
      title: t('dashboardPages.export', { defaultValue: 'Export layout' }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.dashboardExport', {
        defaultValue: 'backup share file json',
      }),
      route: 'DashboardSettings',
      settingId: 'dashboardExport',
    },
    {
      id: 'dashboardImport',
      title: t('dashboardPages.import', { defaultValue: 'Import layout' }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.dashboardImport', {
        defaultValue: 'restore append replace backup file',
      }),
      route: 'DashboardSettings',
      settingId: 'dashboardImport',
    },
    {
      id: 'dashboardReset',
      title: t('dashboardPages.reset', {
        defaultValue: 'Reset Dashboard layout',
      }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.dashboardReset', {
        defaultValue: 'default restore clear pages',
      }),
      route: 'DashboardSettings',
      settingId: 'dashboardReset',
    },
    a.connected && {
      id: 'dashboardNutrients',
      title: t('dashboardSettings.nutrientsHeading', {
        defaultValue: 'Dashboard Nutrients',
      }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.dashboardNutrients', {
        defaultValue:
          'nutrients card, macros, salt, sodium, sugar, saturated fat, custom nutrients',
      }),
      route: 'DashboardSettings',
      settingId: 'dashboardNutrients',
    },
    a.connected && {
      id: 'healthTrends',
      title: t('dashboardSettings.healthTrends', {
        defaultValue: 'Health Trends',
      }),
      path: t('settings.rows.dashboard', { defaultValue: 'Dashboard' }),
      keywords: t('settings.search.keywords.healthTrends', {
        defaultValue: 'graphs charts order',
      }),
      route: 'HealthTrendsSettings',
    },
    a.connected && {
      id: 'reportsList',
      title: t('reportsSettings.reportsTitle', { defaultValue: 'Reports' }),
      path: t('settings.rows.reports', { defaultValue: 'Reports' }),
      keywords: t('settings.search.keywords.reportsList', {
        defaultValue: 'hide order',
      }),
      route: 'ReportsSettings',
      settingId: 'reportsList',
    },
    a.connected && {
      id: 'defaultRange',
      title: t('reportsSettings.rangeTitle', { defaultValue: 'Default range' }),
      path: t('settings.rows.reports', { defaultValue: 'Reports' }),
      keywords: t('settings.search.keywords.defaultRange', {
        defaultValue: 'days period',
      }),
      route: 'ReportsSettings',
      settingId: 'defaultRange',
    },
    a.connected && {
      id: 'reportNutrients',
      title: t('reportsSettings.nutrientsTitle', {
        defaultValue: 'Nutrition report nutrients',
      }),
      path: t('settings.rows.reports', { defaultValue: 'Reports' }),
      route: 'ReportsSettings',
      settingId: 'reportNutrients',
    },
    {
      id: 'quickActionTiles',
      title: t('addMenuSettings.cardsTitle', { defaultValue: 'Tiles' }),
      path: t('settings.rows.addMenu', { defaultValue: 'Quick Actions' }),
      keywords: t('settings.search.keywords.quickActionTiles', {
        defaultValue: 'shortcuts plus button',
      }),
      route: 'AddMenuSettings',
      settingId: 'quickActionTiles',
    },
    a.connected && {
      id: 'weeklyBudget',
      title: t('calorieSettings.weeklyBudget.title', {
        defaultValue: 'Weekly calorie budget',
      }),
      keywords: t('settings.search.keywords.weeklyBudget', {
        defaultValue: 'carry over carryover largest daily change cap percent',
      }),
      path: t('settings.rows.calories', { defaultValue: 'Calories & BMR' }),
      route: 'CalorieSettings',
      settingId: 'weeklyBudget',
    },
    {
      id: 'appIconShortcutsMenu',
      title: t('appIconShortcuts.searchMenuTitle', {
        defaultValue: 'Menu shortcuts',
      }),
      path: t('settings.rows.appIconShortcuts', {
        defaultValue: 'App Icon Shortcuts',
      }),
      keywords: t('settings.search.keywords.appIconShortcutsMenu', {
        defaultValue: 'launcher long press home screen pin reorder',
      }),
      route: 'AppIconShortcutsSettings',
      settingId: 'appIconShortcutsMenu',
    },
    ...FEATURE_KEYS.filter(
      (key) => a.connected && isFeatureOffered(key, 'mobile')
    ).map((key) => ({
      id: `feature.${key}`,
      title: featureTitles[key],
      ...(key === 'injuries'
        ? {
            keywords: t('settings.search.keywords.injuries', {
              defaultValue: 'pain recovery hurt strain',
            }),
          }
        : {}),
      path: featuresName,
      ...(key === 'achievements'
        ? {
            keywords: t('settings.search.keywords.featureAchievements', {
              defaultValue:
                'xp points levels badges quests streak leaderboard awards',
            }),
          }
        : {}),
      route: 'FeatureSettings' as const,
      settingId: `feature.${key}`,
    })),
  ];
  return entries.filter((e): e is SettingsSearchEntry => e !== false);
}
