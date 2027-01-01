import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_CHECKIN_REMINDER_TIME,
  DEFAULT_ORAL_CARE_REMINDER_TIMES,
  normalizeCheckinReminderTimes,
  normalizeOralCareReminderTimes,
} from '../utils/checkinReminderTimes';
import {
  type ActivitySport,
  type ActivityStreamMetric,
  type DepthGoal,
  type FormCheckId,
  type FormExercise,
  type FormView,
  clampGuidedCountdownSec,
  clampGuidedSpeechRate,
  type CompareQuestion,
  type TrainingConflictKind,
  DEFAULT_GUIDED_COUNTDOWN_SEC,
  DEFAULT_GUIDED_SPEECH_RATE,
  DEFAULT_WARMUP_DUMBBELL_ROUNDING,
  DEFAULT_WARMUP_METHOD,
  DEFAULT_WARMUP_PLATE_ROUNDING,
  normalizeWarmupMethod,
  type PaceReferenceRace,
  RUN_WINDOW_DEFAULT_EARLIEST_HOUR,
  RUN_WINDOW_DEFAULT_LATEST_HOUR,
  type WarmupMethodStep,
  withRecentQuestion,
} from '@workspace/shared';
import { create } from 'zustand';
import type { SupportedLanguage } from '../localization/localeRegistry';
import { createJSONStorage, persist } from 'zustand/middleware';
import { deleteDashboardImage } from '../services/dashboardImages';
import {
  ADD_MENU_ITEM_KEYS,
  ADD_MENU_ITEM_ROW_STYLES,
  DEFAULT_ADD_MENU_CARDS,
  isAddMenuOptInItem,
  type AddMenuItemKey,
  type AddMenuRowStyle,
} from '../constants/addMenuItems';
import {
  resolveAddMenuCards,
  type AddMenuRowStyleOverrides,
} from '../utils/addMenu';
import type { AppIconShortcutId } from '../constants/appIconShortcuts';
import { resolveAppIconShortcuts } from '../utils/appIconShortcuts';
import {
  HEALTH_TREND_KEYS,
  type HealthTrendKey,
} from '../constants/healthTrends';
import {
  DEFAULT_WATCH_NUTRIENTS,
  WATCH_PAGE_KEYS,
  type WatchPageKey,
  type WatchSetInputStyle,
  type WatchWorkoutCountdown,
  type WearSetInputStyle,
  type WatchWorkoutTopLine,
} from '../constants/watchPages';
import type {
  WatchBuiltInStyles,
  WatchComplicationDefinition,
} from '../utils/watchComplications';
import {
  DEFAULT_REPORT_NUTRIENTS,
  DEFAULT_REPORT_RANGE,
  REPORT_KEYS,
  type ReportKey,
  type ReportSectionKey,
} from '../constants/reports';
import type { LanguagePreference } from '../localization';
import type { TrendRange } from '../utils/trendRange';
import type { OwnershipFilter } from '../utils/shareStatus';
import {
  clampTreadmillPercent,
  type TreadmillCorrection,
} from '../utils/treadmillCorrection';
import type { ScreenOrientationPreference } from '../utils/screenOrientation';
import { newUuid } from '../utils/ids';
import {
  movePinnedCustomReport,
  withCustomReportPinned,
} from '../utils/pinnedCustomReports';
import {
  withActivityChartOverlay,
  type ActivityChartOverlays,
  type ActivityChartXAxis,
} from '../utils/activityChartOverlays';

import {
  defaultDashboardLayout,
  migrateDashboardLayout,
  reconcileDashboardLayout,
  type DashboardLayout,
} from '../utils/dashboardLayout';

const STORE_KEY = '@SparkyFitness/app-preferences';
const STORE_VERSION = 3;

/**
 * Legacy per-key AsyncStorage entries that existed before this store was
 * introduced. The custom storage adapter reads these when no combined key is
 * found, so existing users' toggle choices survive the upgrade.
 */
const LEGACY_KEYS = {
  hapticsEnabled: '@HealthConnect:hapticsEnabled',
  soundsEnabled: '@HealthConnect:soundsEnabled',
  notificationsEnabled: '@HealthConnect:notificationsEnabled',
  hydrationCardVisible: '@HealthConnect:hydrationCardVisible',
  caffeineCardVisible: '@HealthConnect:caffeineCardVisible',
  fastingCardVisible: '@HealthConnect:fastingCardVisible',
  askSparkyVisible: '@HealthConnect:askSparkyVisible',
  liquidGlassTabBarEnabled: '@HealthConnect:liquidGlassTabBarEnabled',
} as const;

type LegacyKey = keyof typeof LEGACY_KEYS;

export const BEDTIME_REMINDER_LEAD_OPTIONS = [15, 30, 45, 60] as const;
export type BedtimeReminderLead =
  (typeof BEDTIME_REMINDER_LEAD_OPTIONS)[number];
export type BedtimeReminderSource = 'suggestion' | 'target';

export type FocusMediaDefault = 'expanded' | 'minimized';
/**
 * Language exercise providers are searched in: `app` follows the app's
 * language, any other value is a shipped locale key (#2002).
 */
export type ExerciseSearchLanguage = 'app' | SupportedLanguage;
/** What a timed hold does at its planned length in the focus view. */
export type FocusHoldAtZero = 'keep' | 'log';
export type FocusSetInput = 'keyboard' | 'wheels';

/** Which stat the active-workout log shows in its per-set metric column. */
export type ActiveWorkoutMetricColumn =
  'rpe' | 'rir' | 'volume' | 'e1rm' | 'tenrm';

/** Hours without a water log before a hydration reminder fires. */
export const WATER_REMINDER_INTERVAL_OPTIONS = [1, 2, 3, 4] as const;
export type WaterReminderIntervalHours =
  (typeof WATER_REMINDER_INTERVAL_OPTIONS)[number];

/** Minutes before a snoozed ("Remind in") medication reminder fires again. */
export const MEDICATION_REMINDER_SNOOZE_OPTIONS = [10, 15, 30, 60] as const;
export type MedicationReminderSnoozeMinutes =
  (typeof MEDICATION_REMINDER_SNOOZE_OPTIONS)[number];

/** Factory default rest period between sets, in seconds. */
export const DEFAULT_REST_SEC = 90;

export const PREFERENCE_DEFAULTS = {
  hapticsEnabled: true,
  soundsEnabled: true,
  screenOrientation: 'auto' as ScreenOrientationPreference,
  notificationsEnabled: true,
  restTimerNotificationsEnabled: true,
  fastingGoalNotificationsEnabled: true,
  fastingLiveTimerEnabled: true,
  onDeviceLabelScanEnabled: true,
  dashboardLayout: defaultDashboardLayout(),
  chatTimestampsVisible: true,
  medicationRemindersEnabled: true,
  medicationReminderRepeats: true,
  medicationReminderHideNames: false,
  medicationReminderConsolidate: true,
  medicationReminderSnoozeMinutes: 30 as MedicationReminderSnoozeMinutes,
  waterReminderEnabled: false,
  waterReminderIntervalHours: 2 as WaterReminderIntervalHours,
  waterReminderWindowStart: '08:00' as string,
  waterReminderWindowEnd: '22:00' as string,
  checkinRemindersEnabled: false,
  checkinReminderTimes: [DEFAULT_CHECKIN_REMINDER_TIME] as string[],
  oralCareRemindersEnabled: false,
  bowelReminderEnabled: false,
  bowelReminderDays: 2,
  routineRemindersEnabled: true,
  immunizationRemindersEnabled: true,
  coachNotificationsEnabled: true,
  mutedCoachNotificationIds: [] as string[],
  oralCareReminderTimes: [...DEFAULT_ORAL_CARE_REMINDER_TIMES] as string[],
  bedtimeReminderEnabled: false,
  bedtimeReminderLeadMinutes: 30 as BedtimeReminderLead,
  bedtimeReminderSource: 'suggestion' as BedtimeReminderSource,
  challengeWeekNotificationsEnabled: true,
  liquidGlassTabBarEnabled: false,
  activeWorkoutMetricColumn: 'rpe' as ActiveWorkoutMetricColumn,
  diarySummaryVisible: false,
  diarySummaryExpanded: false,
  liveDailyTotalsEnabled: true,
  liveDailyTotalsDisplayMode: 'consumed' as 'consumed' | 'remaining',
  defaultRestSec: DEFAULT_REST_SEC as number,
  treadmillCorrectionEnabled: false,
  treadmillCorrectionPercent: 0,
  runWindowEarliestHour: RUN_WINDOW_DEFAULT_EARLIEST_HOUR,
  runWindowLatestHour: RUN_WINDOW_DEFAULT_LATEST_HOUR,
  runWindowAvoidDark: false,
  runWindowArea: null,
  paceReferenceRace: null as PaceReferenceRace | null,
  paceReferenceOnWatch: false,
  showRaceAgeGrade: false,
  liveWorkoutEvents: false,
  restTimerSoundEnabled: true,
  restChimeThroughSilent: false,
  duckMusicDuringCues: false,
  phoneHeartRateEnabled: false,
  workoutKeepAwakeEnabled: false,
  focusNextSetOnRestEnd: true,
  plannedValuesAsPlaceholders: false,
  warmupCalculatorEnabled: true,
  offlinePicturesOnMobileData: false,
  warmupMethod: DEFAULT_WARMUP_METHOD.map((step) => ({ ...step })),
  warmupPlateRounding: { ...DEFAULT_WARMUP_PLATE_ROUNDING },
  warmupDumbbellRounding: { ...DEFAULT_WARMUP_DUMBBELL_ROUNDING },
  guidedWorkoutEnabled: false,
  guidedVoiceId: null as string | null,
  guidedSpeechRate: DEFAULT_GUIDED_SPEECH_RATE as number,
  guidedCountdownSec: DEFAULT_GUIDED_COUNTDOWN_SEC as number,
  languagePreference: 'system' as LanguagePreference,
  healthTrendOrder: [...HEALTH_TREND_KEYS] as HealthTrendKey[],
  hiddenHealthTrends: [] as HealthTrendKey[],
  pinnedCustomReportIds: [] as string[],
  activityChartOverlays: {} as ActivityChartOverlays,
  activityChartXAxis: 'time' as ActivityChartXAxis,
  addMenuCards: [...DEFAULT_ADD_MENU_CARDS] as AddMenuItemKey[],
  addMenuOrder: [...ADD_MENU_ITEM_KEYS] as AddMenuItemKey[],
  hiddenAddMenuItems: [] as AddMenuItemKey[],
  shownOptInAddMenuItems: [] as AddMenuItemKey[],
  addMenuRowStyles: {} as AddMenuRowStyleOverrides,
  appIconShortcuts: null as AppIconShortcutId[] | null,
  watchPageOrder: [...WATCH_PAGE_KEYS] as WatchPageKey[],
  hiddenWatchPages: [] as WatchPageKey[],
  watchComplications: null as WatchComplicationDefinition[] | null,
  watchBuiltInStyles: {} as WatchBuiltInStyles,
  watchDoubleTapEnabled: true,
  watchRpeEnabled: true,
  watchSetScreenMetrics: true,
  watchUpNextPage: false,
  watchLargerText: false,
  watchNewWorkout: false,
  watchWorkoutCountdown: 3 as WatchWorkoutCountdown,
  watchHoldCountdown: true,
  watchWorkoutTopLine: 'time' as WatchWorkoutTopLine,
  focusMediaDefault: 'expanded' as FocusMediaDefault,
  exerciseSearchLanguage: 'app' as ExerciseSearchLanguage,
  focusNowBanner: true,
  focusHoldAtZero: 'keep' as FocusHoldAtZero,
  focusShowPrevious: true,
  focusSetInput: 'keyboard' as FocusSetInput,
  focusCelebrateRecords: true,
  watchNutrientOrder: [] as string[],
  shownWatchNutrients: [...DEFAULT_WATCH_NUTRIENTS] as string[],
  watchSetInputStyle: 'crown' as WatchSetInputStyle,
  wearSetInputStyle: 'keypad' as WearSetInputStyle,
  reportOrder: [...REPORT_KEYS] as ReportKey[],
  hiddenReports: [] as ReportKey[],
  reportDefaultRange: DEFAULT_REPORT_RANGE as TrendRange,
  hiddenReportSections: [] as ReportSectionKey[],
  hiddenTrainingTips: [] as TrainingConflictKind[],
  runnerStrengthHintSeen: false,
  compareRecentQuestions: [] as CompareQuestion[],
  weightPlateauDismissedEnd: {} as Record<string, string>,
  seasonalGreetingShown: {} as Record<string, string>,
  yearInReviewDismissed: {} as Record<string, number>,
  yearInReviewAutoShown: {} as Record<string, number>,
  chatConversationId: null as string | null,
  chatConversationServiceId: null as string | null,
  reportNutrientOrder: [] as string[],
  nutritionMinimumPercent: 0,
  shownReportNutrients: [...DEFAULT_REPORT_NUTRIENTS] as string[],
  foodSearchOwnershipFilter: 'all' as OwnershipFilter,
  foodsLibraryOwnershipFilter: 'all' as OwnershipFilter,
  mealsLibraryOwnershipFilter: 'all' as OwnershipFilter,
  exercisesLibraryOwnershipFilter: 'all' as OwnershipFilter,
  workoutPresetsLibraryOwnershipFilter: 'all' as OwnershipFilter,
  exerciseSearchOwnershipFilter: 'all' as OwnershipFilter,
  presetSearchOwnershipFilter: 'all' as OwnershipFilter,
  formCuesEnabled: true,
  formSpokenCuesEnabled: false,
  recordRepSet: false,
  formSafetyNoticeVersion: 0,
  formDisabledChecksByExercise: {} as Partial<
    Record<FormExercise, FormCheckId[]>
  >,
  formDepthGoalByExercise: {} as Partial<Record<FormExercise, DepthGoal>>,
  formLastViewByExercise: {} as Partial<Record<FormExercise, FormView>>,
  formGuideOutdatedBanner: false,
} as const;

export type AppPreferencesData = {
  hapticsEnabled: boolean;
  soundsEnabled: boolean;
  screenOrientation: ScreenOrientationPreference;
  notificationsEnabled: boolean;
  restTimerNotificationsEnabled: boolean;
  fastingGoalNotificationsEnabled: boolean;
  fastingLiveTimerEnabled: boolean;
  onDeviceLabelScanEnabled: boolean;
  dashboardLayout: DashboardLayout;
  /** Whether Sparky chat and AI Coach messages show date and time stamps. */
  chatTimestampsVisible: boolean;
  medicationRemindersEnabled: boolean;
  medicationReminderRepeats: boolean;
  medicationReminderHideNames: boolean;
  medicationReminderConsolidate: boolean;
  medicationReminderSnoozeMinutes: MedicationReminderSnoozeMinutes;
  waterReminderEnabled: boolean;
  waterReminderIntervalHours: WaterReminderIntervalHours;
  waterReminderWindowStart: string;
  waterReminderWindowEnd: string;
  checkinRemindersEnabled: boolean;
  checkinReminderTimes: string[];
  oralCareRemindersEnabled: boolean;
  /** A nudge after `bowelReminderDays` days with nothing logged (#4798). */
  bowelReminderEnabled: boolean;
  bowelReminderDays: number;
  routineRemindersEnabled: boolean;
  immunizationRemindersEnabled: boolean;
  /** Phone notifications for AI coach messages (#2013). */
  coachNotificationsEnabled: boolean;
  /** Coaches whose messages do not notify; they still arrive in chat. */
  mutedCoachNotificationIds: string[];
  oralCareReminderTimes: string[];
  bedtimeReminderEnabled: boolean;
  /** How long before the bedtime the reminder arrives. */
  bedtimeReminderLeadMinutes: BedtimeReminderLead;
  /** The suggested bedtime, or the one in settings. */
  bedtimeReminderSource: BedtimeReminderSource;
  challengeWeekNotificationsEnabled: boolean;
  liquidGlassTabBarEnabled: boolean;
  activeWorkoutMetricColumn: ActiveWorkoutMetricColumn;
  diarySummaryVisible: boolean;
  diarySummaryExpanded: boolean;
  liveDailyTotalsEnabled: boolean;
  liveDailyTotalsDisplayMode: 'consumed' | 'remaining';
  defaultRestSec: number;
  /**
   * Treadmill display correction (device-local): when on, a distance typed or
   * read from a treadmill is divided by `1 + percent / 100` before it is stored.
   */
  treadmillCorrectionEnabled: boolean;
  /** How far the treadmill display reads over (positive) or under (negative) the true distance. */
  treadmillCorrectionPercent: number;
  /** Best time to run: the hours the person can run, on this phone. */
  runWindowEarliestHour: number;
  /** The hour a run must be over by. */
  runWindowLatestHour: number;
  runWindowAvoidDark: boolean;
  /** A home area used when the phone has no last known place. */
  runWindowArea: RunWindowArea | null;
  /**
   * A recent race result the training paces are worked out from (device-local),
   * or null to use the pace of recent sessions.
   */
  paceReferenceRace: PaceReferenceRace | null;
  /** Also put the race-based pace ranges on the program workout offered on the Apple Watch. */
  paceReferenceOnWatch: boolean;
  /** Also show each road race's age grade in the race list. */
  showRaceAgeGrade: boolean;
  liveWorkoutEvents: boolean;
  restTimerSoundEnabled: boolean;
  /**
   * Play the rest chime even with the ringer/silent switch off (#2506). On iOS
   * it also sounds with the app in the background, which keeps the audio
   * session alive for the length of each rest. Off by default.
   */
  restChimeThroughSilent: boolean;
  /**
   * Lower other apps' music while an interval cue or guided line plays
   * (#1560). Off by default: cues normally mix over music untouched.
   */
  duckMusicDuringCues: boolean;
  /**
   * Read heart rate from headphones with a sensor (AirPods Pro 3) through a
   * workout session on the iPhone during a live strength workout. Off by
   * default: it opens a HealthKit workout session, so it is the person's
   * choice (Settings > Workout Settings).
   */
  phoneHeartRateEnabled: boolean;
  workoutKeepAwakeEnabled: boolean;
  /**
   * When a rest runs out on its own, put the cursor in the next set's first
   * value cell and open the keyboard (#3581). On by default; off keeps the
   * keyboard closed and the next set just becomes the active one.
   */
  focusNextSetOnRestEnd: boolean;
  /**
   * Live workouts started from a plan or saved workout show its planned
   * values as placeholders before last session's (#3417). Read once at live
   * start. Off by default: placeholders follow the last session and
   * progression.
   */
  plannedValuesAsPlaceholders: boolean;
  /** Offer "Add warm-ups" on an exercise's menu. */
  warmupCalculatorEnabled: boolean;
  /** Download exercise pictures for offline use on mobile data too (#1983). */
  offlinePicturesOnMobileData: boolean;
  /** The warm-up ramp: percent of the working weight x reps, ascending. */
  warmupMethod: WarmupMethodStep[];
  /** Step warm-up weights round to on a bar, per display unit. */
  warmupPlateRounding: { kg: number; lbs: number };
  /** Step warm-up weights round to for dumbbell exercises, per display unit. */
  warmupDumbbellRounding: { kg: number; lbs: number };
  /** Guided workout mode (#1507): spoken cues + guided card. Off by default. */
  guidedWorkoutEnabled: boolean;
  /** expo-speech voice identifier; null uses the device default for the app language. */
  guidedVoiceId: string | null;
  guidedSpeechRate: number;
  guidedCountdownSec: number;
  languagePreference: LanguagePreference;
  healthTrendOrder: HealthTrendKey[];
  hiddenHealthTrends: HealthTrendKey[];
  /** Saved custom reports shown as pages after the built-in graphs, in the order pinned. */
  pinnedCustomReportIds: string[];
  /** The metric laid over each workout chart, per sport. */
  activityChartOverlays: ActivityChartOverlays;
  /** Whether the workout charts run along time or distance. */
  activityChartXAxis: ActivityChartXAxis;
  /** The four items in the + sheet's big card slots, in order. */
  addMenuCards: AddMenuItemKey[];
  /** Order of the rows under the cards in the + sheet. */
  addMenuOrder: AddMenuItemKey[];
  /** + sheet rows turned off in Settings → Quick Actions. */
  hiddenAddMenuItems: AddMenuItemKey[];
  /**
   * The opt-in items (the sync items) the person turned on. They start off, so
   * this is the list of what shows rather than what is hidden.
   */
  shownOptInAddMenuItems: AddMenuItemKey[];
  /** Items shown as another style than their default (list, pair or button). */
  addMenuRowStyles: AddMenuRowStyleOverrides;
  /**
   * Ordered list of up to 4 shortcuts shown on app icon long-press; null uses
   * the shipped defaults.
   */
  appIconShortcuts: AppIconShortcutId[] | null;
  /** Swipe order of the Apple Watch app's pages; sent to the watch. */
  watchPageOrder: WatchPageKey[];
  /** Watch pages turned off in Settings → Apple Watch. */
  hiddenWatchPages: WatchPageKey[];
  /** The wearer's custom watch complications; null until they make or import one (the starter set is sent meanwhile). */
  watchComplications: WatchComplicationDefinition[] | null;
  /** The colour and icon the wearer chose for the built-in watch complications; only what differs from the built-in's own. */
  watchBuiltInStyles: WatchBuiltInStyles;
  /** Order of the reports on the Reports hub. */
  reportOrder: ReportKey[];
  /** Reports turned off in Reports → Customize. */
  hiddenReports: ReportKey[];
  /** The 7/30/90d window a report opens on. */
  reportDefaultRange: TrendRange;
  /** Sections turned off inside a report, namespaced by report (`sleep.stages`). */
  hiddenReportSections: ReportSectionKey[];
  /** Kinds of training calendar tips the person does not want to see. */
  hiddenTrainingTips: TrainingConflictKind[];
  /** The run programs screen's line on strength was opened or hidden. */
  runnerStrengthHintSeen: boolean;
  /** Recent Compare questions, newest first (at most five). */
  compareRecentQuestions: CompareQuestion[];
  addCompareRecentQuestion: (q: CompareQuestion) => void;
  /** End date of the last dismissed weight plateau, by account id. */
  weightPlateauDismissedEnd: Record<string, string>;
  setWeightPlateauDismissedEnd: (userId: string, day: string) => void;
  // Not saved: the splash shows again each time the app is launched.
  seasonalGreetingShown: Record<string, string>;
  setSeasonalGreetingShown: (userId: string, day: string) => void;
  /** The year of the Year in Review card each account dismissed. */
  yearInReviewDismissed: Record<string, number>;
  /** The year of the Year in Review each account had opened for it. */
  yearInReviewAutoShown: Record<string, number>;
  setYearInReviewAutoShown: (userId: string, year: number) => void;
  setYearInReviewDismissed: (userId: string, year: number) => void;
  /** The Sparky chat conversation ID, kept across reopening the chat; null until first use. */
  chatConversationId: string | null;
  /** The AI provider the conversation ID was started with; a new provider starts a new conversation. */
  chatConversationServiceId: string | null;
  startChatConversation: (serviceConfigId: string | null) => void;
  /** Order of the nutrients the Nutrition report can average; unknown ones follow in catalog order. */
  reportNutrientOrder: string[];
  /** Minimum logged share of the calorie goal for historical averages. Zero disables the estimate. */
  nutritionMinimumPercent: number;
  /** Nutrients (standard keys or custom names) the Nutrition report's "Your nutrients" card shows. */
  shownReportNutrients: string[];
  /** Whether the watch's double-tap gesture logs the current set. */
  watchDoubleTapEnabled: boolean;
  /** Whether the watch asks for an effort (RPE) after each logged set. */
  watchRpeEnabled: boolean;
  /**
   * Whether the watch's set screen shows elapsed time, heart rate and
   * calories. Off moves them to a metrics page one swipe away.
   */
  watchSetScreenMetrics: boolean;
  /** Whether the watch workout has the Up Next page after the set screen. */
  watchUpNextPage: boolean;
  /** Whether the watch uses larger text. */
  watchLargerText: boolean;
  /** Whether the watch workout uses the new workout view. */
  watchNewWorkout: boolean;
  /** Seconds of audible countdown before a rest or hold ends. 0 is off. */
  watchWorkoutCountdown: WatchWorkoutCountdown;
  watchHoldCountdown: boolean;
  /** What the new workout view's top line shows first. */
  watchWorkoutTopLine: WatchWorkoutTopLine;
  /** Whether the focus view opens with the large photo card or a thumbnail. */
  focusMediaDefault: FocusMediaDefault;
  /** Language exercise providers are searched and imported in. */
  exerciseSearchLanguage: ExerciseSearchLanguage;
  /** Whether the focus view opens the effort sheet after Log set. */
  /** Whether the focus view shows the Now banner while another exercise is open. */
  focusNowBanner: boolean;
  /** A timed hold keeps counting up past its plan, or logs at zero. */
  focusHoldAtZero: FocusHoldAtZero;
  /** Whether the focus view's set table shows the Previous column. */
  focusShowPrevious: boolean;
  /** What a tap on the current set's weight or reps opens in the focus view. */
  focusSetInput: FocusSetInput;
  /** Whether a personal record logged in the focus view opens the full-screen PR card. */
  focusCelebrateRecords: boolean;
  /**
   * Order of the nutrients the watch's Goals page can list (standard keys and
   * custom nutrient names). Empty until the wearer drags one.
   */
  watchNutrientOrder: string[];
  /** The nutrients the Goals page lists under the calorie ring. */
  shownWatchNutrients: string[];
  /** How the watch takes a set's weight and reps: keypad or Digital Crown. */
  watchSetInputStyle: WatchSetInputStyle;
  /** The same choice on Wear OS: keypad or number wheel. */
  wearSetInputStyle: WearSetInputStyle;
  foodSearchOwnershipFilter: OwnershipFilter;
  foodsLibraryOwnershipFilter: OwnershipFilter;
  mealsLibraryOwnershipFilter: OwnershipFilter;
  exercisesLibraryOwnershipFilter: OwnershipFilter;
  workoutPresetsLibraryOwnershipFilter: OwnershipFilter;
  exerciseSearchOwnershipFilter: OwnershipFilter;
  presetSearchOwnershipFilter: OwnershipFilter;
  formCuesEnabled: boolean;
  formSpokenCuesEnabled: boolean;
  /** Keep a temporary video of a camera set, to check the count against. */
  recordRepSet: boolean;
  formSafetyNoticeVersion: number;
  formDisabledChecksByExercise: Partial<Record<FormExercise, FormCheckId[]>>;
  formDepthGoalByExercise: Partial<Record<FormExercise, DepthGoal>>;
  formLastViewByExercise: Partial<Record<FormExercise, FormView>>;
  formGuideOutdatedBanner: boolean;
};

export interface AppPreferencesState extends AppPreferencesData {
  setHapticsEnabled: (value: boolean) => void;
  setSoundsEnabled: (value: boolean) => void;
  setScreenOrientation: (value: ScreenOrientationPreference) => void;
  setNotificationsEnabled: (value: boolean) => void;
  setRestTimerNotificationsEnabled: (value: boolean) => void;
  setFastingGoalNotificationsEnabled: (value: boolean) => void;
  setFastingLiveTimerEnabled: (value: boolean) => void;
  setOnDeviceLabelScanEnabled: (value: boolean) => void;
  updateDashboardLayout: (
    update: (layout: DashboardLayout) => DashboardLayout
  ) => Promise<void>;
  setChatTimestampsVisible: (value: boolean) => void;
  setMedicationRemindersEnabled: (value: boolean) => void;
  setMedicationReminderRepeats: (value: boolean) => void;
  setMedicationReminderHideNames: (value: boolean) => void;
  setMedicationReminderConsolidate: (value: boolean) => void;
  setMedicationReminderSnoozeMinutes: (
    value: MedicationReminderSnoozeMinutes
  ) => void;
  setWaterReminderEnabled: (value: boolean) => void;
  setWaterReminderIntervalHours: (value: WaterReminderIntervalHours) => void;
  setWaterReminderWindow: (start: string, end: string) => void;
  setCheckinRemindersEnabled: (enabled: boolean) => void;
  setCheckinReminderTimes: (times: string[]) => void;
  setOralCareRemindersEnabled: (enabled: boolean) => void;
  setBowelReminderEnabled: (value: boolean) => void;
  setBowelReminderDays: (value: number) => void;
  setRoutineRemindersEnabled: (enabled: boolean) => void;
  setImmunizationRemindersEnabled: (enabled: boolean) => void;
  setCoachNotificationsEnabled: (enabled: boolean) => void;
  setCoachNotificationMuted: (coachId: string, muted: boolean) => void;
  setOralCareReminderTimes: (times: string[]) => void;
  setBedtimeReminderEnabled: (enabled: boolean) => void;
  setBedtimeReminderLeadMinutes: (minutes: BedtimeReminderLead) => void;
  setBedtimeReminderSource: (source: BedtimeReminderSource) => void;
  setChallengeWeekNotificationsEnabled: (enabled: boolean) => void;
  setLiquidGlassTabBarEnabled: (value: boolean) => void;
  setActiveWorkoutMetricColumn: (value: ActiveWorkoutMetricColumn) => void;
  setDiarySummaryVisible: (value: boolean) => void;
  setDiarySummaryExpanded: (value: boolean) => void;
  setLiveDailyTotalsEnabled: (value: boolean) => void;
  setLiveDailyTotalsDisplayMode: (value: 'consumed' | 'remaining') => void;
  setDefaultRestSec: (value: number) => void;
  setPaceReferenceRace: (value: PaceReferenceRace | null) => void;
  setPaceReferenceOnWatch: (value: boolean) => void;
  setShowRaceAgeGrade: (value: boolean) => void;
  setTreadmillCorrectionEnabled: (value: boolean) => void;
  setTreadmillCorrectionPercent: (value: number) => void;
  setLiveWorkoutEvents: (value: boolean) => void;
  setRestTimerSoundEnabled: (value: boolean) => void;
  setRestChimeThroughSilent: (value: boolean) => void;
  setDuckMusicDuringCues: (value: boolean) => void;
  setPhoneHeartRateEnabled: (value: boolean) => void;
  setWorkoutKeepAwakeEnabled: (value: boolean) => void;
  setFocusNextSetOnRestEnd: (value: boolean) => void;
  setPlannedValuesAsPlaceholders: (value: boolean) => void;
  setWarmupCalculatorEnabled: (value: boolean) => void;
  setOfflinePicturesOnMobileData: (value: boolean) => void;
  setWarmupMethod: (steps: readonly WarmupMethodStep[]) => void;
  setWarmupPlateRounding: (unit: 'kg' | 'lbs', value: number) => void;
  setWarmupDumbbellRounding: (unit: 'kg' | 'lbs', value: number) => void;
  setGuidedWorkoutEnabled: (value: boolean) => void;
  setGuidedVoiceId: (value: string | null) => void;
  setGuidedSpeechRate: (value: number) => void;
  setGuidedCountdownSec: (value: number) => void;
  setLanguagePreference: (value: LanguagePreference) => void;
  setHealthTrendOrder: (order: HealthTrendKey[]) => void;
  setHealthTrendHidden: (key: HealthTrendKey, isHidden: boolean) => void;
  /** Pins or unpins a saved custom report on the Dashboard (at most `MAX_PINNED_CUSTOM_REPORTS`). */
  setCustomReportPinned: (
    id: string,
    pinned: boolean,
    knownIds?: readonly string[]
  ) => void;
  /** Moves a pinned custom report one place earlier or later among the pinned pages. */
  moveCustomReportPin: (id: string, delta: -1 | 1) => void;
  /** Sets or clears (null) the overlay on one workout chart for one sport. */
  setActivityChartOverlay: (
    sport: ActivitySport,
    primary: ActivityStreamMetric,
    overlay: ActivityStreamMetric | null
  ) => void;
  setActivityChartXAxis: (value: ActivityChartXAxis) => void;
  setAddMenuCards: (cards: AddMenuItemKey[]) => void;
  setAddMenuOrder: (order: AddMenuItemKey[]) => void;
  setAddMenuItemHidden: (key: AddMenuItemKey, isHidden: boolean) => void;
  /** Shows an item as `style`; its own default style clears the choice. */
  setAddMenuRowStyle: (key: AddMenuItemKey, style: AddMenuRowStyle) => void;
  resetAddMenu: () => void;
  setAppIconShortcuts: (ids: AppIconShortcutId[]) => void;
  resetAppIconShortcuts: () => void;
  setWatchPageOrder: (order: WatchPageKey[]) => void;
  setWatchComplications: (list: WatchComplicationDefinition[] | null) => void;
  setWatchBuiltInStyles: (styles: WatchBuiltInStyles) => void;
  setWatchPageHidden: (key: WatchPageKey, isHidden: boolean) => void;
  setReportOrder: (order: ReportKey[]) => void;
  setReportHidden: (key: ReportKey, isHidden: boolean) => void;
  setReportDefaultRange: (value: TrendRange) => void;
  setReportSectionHidden: (key: ReportSectionKey, isHidden: boolean) => void;
  hideTrainingTip: (kind: TrainingConflictKind) => void;
  showAllTrainingTips: () => void;
  setRunnerStrengthHintSeen: () => void;
  setNutritionMinimumPercent: (value: number) => void;
  setReportNutrientOrder: (order: string[]) => void;
  setReportNutrientShown: (key: string, isShown: boolean) => void;
  resetReportCustomization: () => void;
  setWatchDoubleTapEnabled: (value: boolean) => void;
  setWatchRpeEnabled: (value: boolean) => void;
  setWatchSetScreenMetrics: (value: boolean) => void;
  setWatchUpNextPage: (value: boolean) => void;
  setWatchLargerText: (value: boolean) => void;
  setWatchNewWorkout: (value: boolean) => void;
  setWatchWorkoutCountdown: (value: WatchWorkoutCountdown) => void;
  setWatchHoldCountdown: (value: boolean) => void;
  setWatchWorkoutTopLine: (value: WatchWorkoutTopLine) => void;
  setFocusMediaDefault: (value: FocusMediaDefault) => void;
  setExerciseSearchLanguage: (value: ExerciseSearchLanguage) => void;
  setFocusNowBanner: (value: boolean) => void;
  setFocusHoldAtZero: (value: FocusHoldAtZero) => void;
  setFocusShowPrevious: (value: boolean) => void;
  setFocusSetInput: (value: FocusSetInput) => void;
  setFocusCelebrateRecords: (value: boolean) => void;
  setWatchNutrientOrder: (order: string[]) => void;
  setWatchNutrientShown: (key: string, isShown: boolean) => void;
  setWatchSetInputStyle: (value: WatchSetInputStyle) => void;
  setWearSetInputStyle: (value: WearSetInputStyle) => void;
  setRunWindowHours: (earliest: number, latest: number) => void;
  setRunWindowAvoidDark: (value: boolean) => void;
  setRunWindowArea: (value: RunWindowArea | null) => void;
  setFoodSearchOwnershipFilter: (value: OwnershipFilter) => void;
  setFoodsLibraryOwnershipFilter: (value: OwnershipFilter) => void;
  setMealsLibraryOwnershipFilter: (value: OwnershipFilter) => void;
  setExercisesLibraryOwnershipFilter: (value: OwnershipFilter) => void;
  setWorkoutPresetsLibraryOwnershipFilter: (value: OwnershipFilter) => void;
  setExerciseSearchOwnershipFilter: (value: OwnershipFilter) => void;
  setPresetSearchOwnershipFilter: (value: OwnershipFilter) => void;
  setFormCuesEnabled: (value: boolean) => void;
  setFormSpokenCuesEnabled: (value: boolean) => void;
  setRecordRepSet: (value: boolean) => void;
  setFormSafetyNoticeVersion: (version: number) => void;
  setFormCheckDisabled: (
    exercise: FormExercise,
    checkId: FormCheckId,
    disabled: boolean
  ) => void;
  setFormDepthGoal: (exercise: FormExercise, depth: DepthGoal | null) => void;
  setFormLastView: (exercise: FormExercise, view: FormView) => void;
  setFormGuideOutdatedBanner: (value: boolean) => void;
}

/** A place typed in for Best time to run, rounded as the forecast needs. */
export interface RunWindowArea {
  label: string;
  lat: number;
  lon: number;
}

/**
 * Custom storage adapter wrapping AsyncStorage. When the combined store key
 * does not exist yet (first run after upgrading from the per-key pattern), it
 * reads the legacy keys and synthesizes a v0 state blob, which the
 * `migrate` function then promotes to the current version. On all subsequent launches the
 * combined key exists, so the legacy keys are never read again.
 */
const legacyAwareStorage = {
  getItem: async (name: string): Promise<string | null> => {
    // A failing AsyncStorage read rejects here and is reported by the persist
    // layer; only malformed content is recovered from below.
    const stored = await AsyncStorage.getItem(name);
    if (stored !== null) {
      try {
        JSON.parse(stored);
        return stored;
      } catch {
        // Corrupt blob: drop it so hydration completes with the defaults
        // instead of rejecting on every launch.
        await AsyncStorage.removeItem(name);
        return null;
      }
    }

    // No combined key yet — check whether any legacy per-key values exist.
    const entries = await Promise.all(
      (Object.entries(LEGACY_KEYS) as [LegacyKey, string][]).map(
        async ([field, key]) => {
          const val = await AsyncStorage.getItem(key);
          return [field, val] as const;
        }
      )
    );

    const hasAnyLegacy = entries.some(([, val]) => val !== null);
    if (!hasAnyLegacy) return null;

    // Build a v0 state blob. Fields absent from legacy storage fall back to the
    // store defaults so only explicitly-saved choices are honoured.
    const state: Partial<Record<LegacyKey, boolean>> = {};
    for (const [field, val] of entries) {
      if (val !== null) state[field] = val === 'true';
    }
    return JSON.stringify({ state, version: 0 });
  },
  setItem: (name: string, value: string): Promise<void> =>
    AsyncStorage.setItem(name, value),
  removeItem: (name: string): Promise<void> => AsyncStorage.removeItem(name),
};

/** `list` with `key` added (`include`) or removed, without duplicates. */
function withMembership<K>(list: readonly K[], key: K, include: boolean): K[] {
  const members = new Set(list);
  if (include) {
    members.add(key);
  } else {
    members.delete(key);
  }
  return Array.from(members);
}

type PersistedPreferences = Partial<AppPreferencesData>;
const preferencesStorage = createJSONStorage<PersistedPreferences>(
  () => legacyAwareStorage
);
let pendingPreferencesWrite: Promise<void> | undefined;

function writePreferencesInOrder(write: () => Promise<void>): Promise<void> {
  const operation = pendingPreferencesWrite
    ? pendingPreferencesWrite.then(write)
    : write();
  const settled = operation.catch(() => {});
  pendingPreferencesWrite = settled;
  void settled.then(() => {
    if (pendingPreferencesWrite === settled)
      pendingPreferencesWrite = undefined;
  });
  return operation;
}

/** Set when the persist layer reports a storage error while hydrating. */
let hydrationFailed = false;
const hydrationFailureListeners = new Set<() => void>();

export const useAppPreferencesStore = create<AppPreferencesState>()(
  persist<AppPreferencesState, [], [], PersistedPreferences>(
    (set, get) => ({
      ...PREFERENCE_DEFAULTS,

      setHapticsEnabled: (value) => set({ hapticsEnabled: value }),
      setSoundsEnabled: (value) => set({ soundsEnabled: value }),
      setScreenOrientation: (value) => set({ screenOrientation: value }),
      setNotificationsEnabled: (value) => set({ notificationsEnabled: value }),
      setRestTimerNotificationsEnabled: (value) =>
        set({ restTimerNotificationsEnabled: value }),
      setFastingGoalNotificationsEnabled: (value) =>
        set({ fastingGoalNotificationsEnabled: value }),
      setFastingLiveTimerEnabled: (value) =>
        set({ fastingLiveTimerEnabled: value }),
      setOnDeviceLabelScanEnabled: (value) =>
        set({ onDeviceLabelScanEnabled: value }),
      updateDashboardLayout: (update) =>
        writePreferencesInOrder(async () => {
          const preferences = get();
          const previous = preferences.dashboardLayout;
          const next = update(previous);
          if (next === previous) return;

          const { name, version, partialize } =
            useAppPreferencesStore.persist.getOptions();
          if (!preferencesStorage || !name || !partialize)
            throw new Error('Dashboard preference storage is unavailable');
          await preferencesStorage.setItem(name, {
            version,
            state: partialize({ ...preferences, dashboardLayout: next }),
          });
          set({ dashboardLayout: next });

          const retainedIcons = new Set(
            next.pages.flatMap(({ icon }) =>
              icon.type === 'image' ? [icon.id] : []
            )
          );
          for (const { icon } of previous.pages) {
            if (icon.type === 'image' && !retainedIcons.has(icon.id))
              deleteDashboardImage(icon.id);
          }
        }),
      setChatTimestampsVisible: (value) =>
        set({ chatTimestampsVisible: value }),
      setMedicationRemindersEnabled: (value) =>
        set({ medicationRemindersEnabled: value }),
      setMedicationReminderRepeats: (value) =>
        set({ medicationReminderRepeats: value }),
      setMedicationReminderHideNames: (value) =>
        set({ medicationReminderHideNames: value }),
      setMedicationReminderConsolidate: (value) =>
        set({ medicationReminderConsolidate: value }),
      setMedicationReminderSnoozeMinutes: (value) =>
        set({ medicationReminderSnoozeMinutes: value }),
      setWaterReminderEnabled: (value) => set({ waterReminderEnabled: value }),
      setWaterReminderIntervalHours: (value) =>
        set({ waterReminderIntervalHours: value }),
      setWaterReminderWindow: (start, end) =>
        set({ waterReminderWindowStart: start, waterReminderWindowEnd: end }),
      setCheckinRemindersEnabled: (enabled) =>
        set({ checkinRemindersEnabled: enabled }),
      setCheckinReminderTimes: (times) =>
        set({ checkinReminderTimes: normalizeCheckinReminderTimes(times) }),
      setBedtimeReminderEnabled: (enabled) =>
        set({ bedtimeReminderEnabled: enabled }),
      setBedtimeReminderLeadMinutes: (minutes) =>
        set({ bedtimeReminderLeadMinutes: minutes }),
      setBedtimeReminderSource: (source) =>
        set({ bedtimeReminderSource: source }),
      setOralCareRemindersEnabled: (enabled) =>
        set({ oralCareRemindersEnabled: enabled }),
      setBowelReminderEnabled: (value) => set({ bowelReminderEnabled: value }),
      setBowelReminderDays: (value) => set({ bowelReminderDays: value }),
      setRoutineRemindersEnabled: (enabled) =>
        set({ routineRemindersEnabled: enabled }),
      setImmunizationRemindersEnabled: (enabled) =>
        set({ immunizationRemindersEnabled: enabled }),
      setCoachNotificationsEnabled: (enabled) =>
        set({ coachNotificationsEnabled: enabled }),
      setCoachNotificationMuted: (coachId, muted) =>
        set((state) => ({
          mutedCoachNotificationIds: muted
            ? [...new Set([...state.mutedCoachNotificationIds, coachId])]
            : state.mutedCoachNotificationIds.filter((id) => id !== coachId),
        })),
      setOralCareReminderTimes: (times) =>
        set({ oralCareReminderTimes: normalizeOralCareReminderTimes(times) }),
      setChallengeWeekNotificationsEnabled: (enabled) =>
        set({ challengeWeekNotificationsEnabled: enabled }),
      setLiquidGlassTabBarEnabled: (value) =>
        set({ liquidGlassTabBarEnabled: value }),
      setActiveWorkoutMetricColumn: (value) =>
        set({ activeWorkoutMetricColumn: value }),
      setDiarySummaryVisible: (value) => set({ diarySummaryVisible: value }),
      setDiarySummaryExpanded: (value) => set({ diarySummaryExpanded: value }),
      setLiveDailyTotalsEnabled: (value) =>
        set({ liveDailyTotalsEnabled: value }),
      setLiveDailyTotalsDisplayMode: (value) =>
        set({ liveDailyTotalsDisplayMode: value }),
      setDefaultRestSec: (value) => set({ defaultRestSec: value }),
      setPaceReferenceRace: (value) => set({ paceReferenceRace: value }),
      setShowRaceAgeGrade: (value) => set({ showRaceAgeGrade: value }),
      setPaceReferenceOnWatch: (value) => set({ paceReferenceOnWatch: value }),
      setTreadmillCorrectionEnabled: (value) =>
        set({ treadmillCorrectionEnabled: value }),
      setTreadmillCorrectionPercent: (value) =>
        set({ treadmillCorrectionPercent: clampTreadmillPercent(value) }),
      setLiveWorkoutEvents: (value) => set({ liveWorkoutEvents: value }),
      setRestTimerSoundEnabled: (value) =>
        set({ restTimerSoundEnabled: value }),
      setRestChimeThroughSilent: (value) =>
        set({ restChimeThroughSilent: value }),
      setDuckMusicDuringCues: (value) => set({ duckMusicDuringCues: value }),
      setPhoneHeartRateEnabled: (value) =>
        set({ phoneHeartRateEnabled: value }),
      setWorkoutKeepAwakeEnabled: (value) =>
        set({ workoutKeepAwakeEnabled: value }),
      setFocusNextSetOnRestEnd: (value) =>
        set({ focusNextSetOnRestEnd: value }),
      setPlannedValuesAsPlaceholders: (value) =>
        set({ plannedValuesAsPlaceholders: value }),
      setWarmupCalculatorEnabled: (value) =>
        set({ warmupCalculatorEnabled: value }),
      setOfflinePicturesOnMobileData: (value) =>
        set({ offlinePicturesOnMobileData: value }),
      setWarmupMethod: (steps) =>
        set({ warmupMethod: normalizeWarmupMethod(steps) }),
      setWarmupPlateRounding: (unit, value) =>
        set((state) => ({
          warmupPlateRounding: { ...state.warmupPlateRounding, [unit]: value },
        })),
      setWarmupDumbbellRounding: (unit, value) =>
        set((state) => ({
          warmupDumbbellRounding: {
            ...state.warmupDumbbellRounding,
            [unit]: value,
          },
        })),
      setGuidedWorkoutEnabled: (value) => set({ guidedWorkoutEnabled: value }),
      setGuidedVoiceId: (value) => set({ guidedVoiceId: value }),
      setGuidedSpeechRate: (value) =>
        set({ guidedSpeechRate: clampGuidedSpeechRate(value) }),
      setGuidedCountdownSec: (value) =>
        set({ guidedCountdownSec: clampGuidedCountdownSec(value) }),
      setLanguagePreference: (value) => set({ languagePreference: value }),
      setHealthTrendOrder: (order) => set({ healthTrendOrder: order }),
      setCustomReportPinned: (id, pinned, knownIds) =>
        set((state) => ({
          pinnedCustomReportIds: withCustomReportPinned(
            state.pinnedCustomReportIds,
            id,
            pinned,
            knownIds
          ),
        })),
      moveCustomReportPin: (id, delta) =>
        set((state) => ({
          pinnedCustomReportIds: movePinnedCustomReport(
            state.pinnedCustomReportIds,
            id,
            delta
          ),
        })),
      setActivityChartOverlay: (sport, primary, overlay) =>
        set((state) => ({
          activityChartOverlays: withActivityChartOverlay(
            state.activityChartOverlays,
            sport,
            primary,
            overlay
          ),
        })),
      setActivityChartXAxis: (value) => set({ activityChartXAxis: value }),
      setHealthTrendHidden: (key, isHidden) =>
        set((state) => ({
          hiddenHealthTrends: withMembership(
            state.hiddenHealthTrends,
            key,
            isHidden
          ),
        })),
      setAddMenuCards: (cards) =>
        set((state) => {
          const resolved = resolveAddMenuCards(cards);
          return {
            addMenuCards: resolved,
            // An item given a card is shown, whatever its row switch said.
            hiddenAddMenuItems: state.hiddenAddMenuItems.filter(
              (key) => !resolved.includes(key)
            ),
            // An opt-in item given a card is turned on.
            shownOptInAddMenuItems: [
              ...state.shownOptInAddMenuItems,
              ...resolved.filter(
                (key) =>
                  isAddMenuOptInItem(key) &&
                  !state.shownOptInAddMenuItems.includes(key)
              ),
            ],
          };
        }),
      setAddMenuOrder: (order) => set({ addMenuOrder: order }),
      setAddMenuItemHidden: (key, isHidden) =>
        set((state) =>
          isAddMenuOptInItem(key)
            ? {
                shownOptInAddMenuItems: withMembership(
                  state.shownOptInAddMenuItems,
                  key,
                  !isHidden
                ),
              }
            : {
                hiddenAddMenuItems: withMembership(
                  state.hiddenAddMenuItems,
                  key,
                  isHidden
                ),
              }
        ),
      setAddMenuRowStyle: (key, style) =>
        set((state) => {
          const { [key]: _previous, ...rest } = state.addMenuRowStyles;
          return {
            addMenuRowStyles:
              style === ADD_MENU_ITEM_ROW_STYLES[key]
                ? rest
                : { ...rest, [key]: style },
          };
        }),
      resetAddMenu: () =>
        set({
          addMenuCards: [...DEFAULT_ADD_MENU_CARDS],
          addMenuOrder: [...ADD_MENU_ITEM_KEYS],
          hiddenAddMenuItems: [],
          shownOptInAddMenuItems: [],
          addMenuRowStyles: {},
        }),
      setAppIconShortcuts: (ids) =>
        set({ appIconShortcuts: resolveAppIconShortcuts(ids) }),
      resetAppIconShortcuts: () => set({ appIconShortcuts: null }),
      setWatchPageOrder: (order) => set({ watchPageOrder: order }),
      setWatchComplications: (list) => set({ watchComplications: list }),
      setWatchBuiltInStyles: (styles) => set({ watchBuiltInStyles: styles }),
      setReportOrder: (order) => set({ reportOrder: order }),
      setReportHidden: (key, isHidden) =>
        set((state) => ({
          hiddenReports: withMembership(state.hiddenReports, key, isHidden),
        })),
      setReportDefaultRange: (value) => set({ reportDefaultRange: value }),
      setWeightPlateauDismissedEnd: (userId, day) =>
        set((state) => ({
          weightPlateauDismissedEnd: {
            // An older build stored a single date, not a map.
            ...(typeof state.weightPlateauDismissedEnd === 'object' &&
            state.weightPlateauDismissedEnd
              ? state.weightPlateauDismissedEnd
              : {}),
            [userId]: day,
          },
        })),
      setSeasonalGreetingShown: (userId, day) =>
        set((state) => ({
          seasonalGreetingShown: {
            ...state.seasonalGreetingShown,
            [userId]: day,
          },
        })),
      setYearInReviewAutoShown: (userId, year) =>
        set((state) => ({
          yearInReviewAutoShown: {
            ...state.yearInReviewAutoShown,
            [userId]: year,
          },
        })),
      setYearInReviewDismissed: (userId, year) =>
        set((state) => ({
          yearInReviewDismissed: {
            ...state.yearInReviewDismissed,
            [userId]: year,
          },
        })),
      addCompareRecentQuestion: (q) =>
        set((state) => ({
          compareRecentQuestions: withRecentQuestion(
            state.compareRecentQuestions,
            q
          ),
        })),
      setReportSectionHidden: (key, isHidden) =>
        set((state) => ({
          hiddenReportSections: withMembership(
            state.hiddenReportSections,
            key,
            isHidden
          ),
        })),
      hideTrainingTip: (kind) =>
        set((state) => ({
          hiddenTrainingTips: withMembership(
            state.hiddenTrainingTips,
            kind,
            true
          ),
        })),
      showAllTrainingTips: () => set({ hiddenTrainingTips: [] }),
      setRunnerStrengthHintSeen: () => set({ runnerStrengthHintSeen: true }),
      startChatConversation: (serviceConfigId) =>
        set({
          chatConversationId: newUuid(),
          chatConversationServiceId: serviceConfigId,
        }),
      setNutritionMinimumPercent: (value) =>
        set({ nutritionMinimumPercent: value }),
      setReportNutrientOrder: (order) => set({ reportNutrientOrder: order }),
      setReportNutrientShown: (key, isShown) =>
        set((state) => ({
          shownReportNutrients: withMembership(
            state.shownReportNutrients,
            key,
            isShown
          ),
        })),
      resetReportCustomization: () =>
        set({
          reportNutrientOrder: [],
          nutritionMinimumPercent: 0,
          shownReportNutrients: [...DEFAULT_REPORT_NUTRIENTS],
          reportOrder: [...REPORT_KEYS],
          hiddenReports: [],
          reportDefaultRange: DEFAULT_REPORT_RANGE,
          hiddenReportSections: [],
        }),
      setWatchNutrientOrder: (order) => set({ watchNutrientOrder: order }),
      setWatchSetInputStyle: (value) => set({ watchSetInputStyle: value }),
      setWearSetInputStyle: (value) => set({ wearSetInputStyle: value }),
      setWatchNutrientShown: (key, isShown) =>
        set((state) => ({
          shownWatchNutrients: withMembership(
            state.shownWatchNutrients,
            key,
            isShown
          ),
        })),
      setWatchDoubleTapEnabled: (value) =>
        set({ watchDoubleTapEnabled: value }),
      setWatchRpeEnabled: (value) => set({ watchRpeEnabled: value }),
      setWatchSetScreenMetrics: (value) =>
        set({ watchSetScreenMetrics: value }),
      setWatchUpNextPage: (value) => set({ watchUpNextPage: value }),
      setWatchLargerText: (value) => set({ watchLargerText: value }),
      setWatchNewWorkout: (value) => set({ watchNewWorkout: value }),
      setWatchWorkoutCountdown: (value) =>
        set({ watchWorkoutCountdown: value }),
      setWatchHoldCountdown: (value) => set({ watchHoldCountdown: value }),
      setWatchWorkoutTopLine: (value) => set({ watchWorkoutTopLine: value }),
      setFocusMediaDefault: (value) => set({ focusMediaDefault: value }),
      setExerciseSearchLanguage: (value) =>
        set({ exerciseSearchLanguage: value }),
      setFocusNowBanner: (value) => set({ focusNowBanner: value }),
      setFocusHoldAtZero: (value) => set({ focusHoldAtZero: value }),
      setFocusShowPrevious: (value) => set({ focusShowPrevious: value }),
      setFocusSetInput: (value) => set({ focusSetInput: value }),
      setFocusCelebrateRecords: (value) =>
        set({ focusCelebrateRecords: value }),
      setWatchPageHidden: (key, isHidden) =>
        set((state) => ({
          hiddenWatchPages: withMembership(
            state.hiddenWatchPages,
            key,
            isHidden
          ),
        })),
      setRunWindowHours: (earliest, latest) =>
        set({ runWindowEarliestHour: earliest, runWindowLatestHour: latest }),
      setRunWindowAvoidDark: (value) => set({ runWindowAvoidDark: value }),
      setRunWindowArea: (value) => set({ runWindowArea: value }),
      setFoodSearchOwnershipFilter: (value) =>
        set({ foodSearchOwnershipFilter: value }),
      setFoodsLibraryOwnershipFilter: (value) =>
        set({ foodsLibraryOwnershipFilter: value }),
      setMealsLibraryOwnershipFilter: (value) =>
        set({ mealsLibraryOwnershipFilter: value }),
      setExercisesLibraryOwnershipFilter: (value) =>
        set({ exercisesLibraryOwnershipFilter: value }),
      setWorkoutPresetsLibraryOwnershipFilter: (value) =>
        set({ workoutPresetsLibraryOwnershipFilter: value }),
      setExerciseSearchOwnershipFilter: (value) =>
        set({ exerciseSearchOwnershipFilter: value }),
      setPresetSearchOwnershipFilter: (value) =>
        set({ presetSearchOwnershipFilter: value }),
      setFormCuesEnabled: (value) => set({ formCuesEnabled: value }),
      setFormSpokenCuesEnabled: (value) =>
        set({ formSpokenCuesEnabled: value }),
      setRecordRepSet: (value) => set({ recordRepSet: value }),
      setFormSafetyNoticeVersion: (version) =>
        set({ formSafetyNoticeVersion: version }),
      setFormCheckDisabled: (exercise, checkId, disabled) =>
        set((state) => {
          const current = state.formDisabledChecksByExercise[exercise] ?? [];
          return {
            formDisabledChecksByExercise: {
              ...state.formDisabledChecksByExercise,
              [exercise]: withMembership(current, checkId, disabled),
            },
          };
        }),
      setFormDepthGoal: (exercise, depth) =>
        set((state) => {
          const next = { ...state.formDepthGoalByExercise };
          if (depth === null) {
            delete next[exercise];
          } else {
            next[exercise] = depth;
          }
          return { formDepthGoalByExercise: next };
        }),
      setFormLastView: (exercise, view) =>
        set((state) => ({
          formLastViewByExercise: {
            ...state.formLastViewByExercise,
            [exercise]: view,
          },
        })),
      setFormGuideOutdatedBanner: (value) =>
        set({ formGuideOutdatedBanner: value }),
    }),
    {
      name: STORE_KEY,
      version: STORE_VERSION,
      storage: preferencesStorage && {
        ...preferencesStorage,
        setItem: (name, value) =>
          writePreferencesInOrder(async () => {
            // A layout update ahead of this write may have committed since
            // Zustand took this snapshot of the other preferences.
            await preferencesStorage.setItem(name, {
              ...value,
              state: {
                ...value.state,
                dashboardLayout:
                  useAppPreferencesStore.getState().dashboardLayout,
              },
            });
          }),
      },
      onRehydrateStorage: () => (_state, error) => {
        if (error) {
          hydrationFailed = true;
          hydrationFailureListeners.forEach((listener) => listener());
        }
      },
      partialize: (state) => ({
        hapticsEnabled: state.hapticsEnabled,
        soundsEnabled: state.soundsEnabled,
        screenOrientation: state.screenOrientation,
        notificationsEnabled: state.notificationsEnabled,
        restTimerNotificationsEnabled: state.restTimerNotificationsEnabled,
        fastingGoalNotificationsEnabled: state.fastingGoalNotificationsEnabled,
        fastingLiveTimerEnabled: state.fastingLiveTimerEnabled,
        onDeviceLabelScanEnabled: state.onDeviceLabelScanEnabled,
        dashboardLayout: state.dashboardLayout,
        chatTimestampsVisible: state.chatTimestampsVisible,
        medicationRemindersEnabled: state.medicationRemindersEnabled,
        medicationReminderRepeats: state.medicationReminderRepeats,
        medicationReminderHideNames: state.medicationReminderHideNames,
        medicationReminderConsolidate: state.medicationReminderConsolidate,
        medicationReminderSnoozeMinutes: state.medicationReminderSnoozeMinutes,
        waterReminderEnabled: state.waterReminderEnabled,
        waterReminderIntervalHours: state.waterReminderIntervalHours,
        waterReminderWindowStart: state.waterReminderWindowStart,
        waterReminderWindowEnd: state.waterReminderWindowEnd,
        checkinRemindersEnabled: state.checkinRemindersEnabled,
        checkinReminderTimes: state.checkinReminderTimes,
        oralCareRemindersEnabled: state.oralCareRemindersEnabled,
        bowelReminderEnabled: state.bowelReminderEnabled,
        bowelReminderDays: state.bowelReminderDays,
        routineRemindersEnabled: state.routineRemindersEnabled,
        immunizationRemindersEnabled: state.immunizationRemindersEnabled,
        coachNotificationsEnabled: state.coachNotificationsEnabled,
        mutedCoachNotificationIds: state.mutedCoachNotificationIds,
        oralCareReminderTimes: state.oralCareReminderTimes,
        bedtimeReminderEnabled: state.bedtimeReminderEnabled,
        bedtimeReminderLeadMinutes: state.bedtimeReminderLeadMinutes,
        bedtimeReminderSource: state.bedtimeReminderSource,
        challengeWeekNotificationsEnabled:
          state.challengeWeekNotificationsEnabled,
        liquidGlassTabBarEnabled: state.liquidGlassTabBarEnabled,
        // Older persisted blobs without these keys backfill via the default
        // shallow merge — no version bump needed.
        activeWorkoutMetricColumn: state.activeWorkoutMetricColumn,
        diarySummaryVisible: state.diarySummaryVisible,
        diarySummaryExpanded: state.diarySummaryExpanded,
        liveDailyTotalsEnabled: state.liveDailyTotalsEnabled,
        liveDailyTotalsDisplayMode: state.liveDailyTotalsDisplayMode,
        defaultRestSec: state.defaultRestSec,
        treadmillCorrectionEnabled: state.treadmillCorrectionEnabled,
        treadmillCorrectionPercent: state.treadmillCorrectionPercent,
        runWindowEarliestHour: state.runWindowEarliestHour,
        runWindowLatestHour: state.runWindowLatestHour,
        runWindowAvoidDark: state.runWindowAvoidDark,
        runWindowArea: state.runWindowArea,
        paceReferenceRace: state.paceReferenceRace,
        paceReferenceOnWatch: state.paceReferenceOnWatch,
        showRaceAgeGrade: state.showRaceAgeGrade,
        liveWorkoutEvents: state.liveWorkoutEvents,
        restTimerSoundEnabled: state.restTimerSoundEnabled,
        restChimeThroughSilent: state.restChimeThroughSilent,
        duckMusicDuringCues: state.duckMusicDuringCues,
        phoneHeartRateEnabled: state.phoneHeartRateEnabled,
        workoutKeepAwakeEnabled: state.workoutKeepAwakeEnabled,
        focusNextSetOnRestEnd: state.focusNextSetOnRestEnd,
        plannedValuesAsPlaceholders: state.plannedValuesAsPlaceholders,
        warmupCalculatorEnabled: state.warmupCalculatorEnabled,
        offlinePicturesOnMobileData: state.offlinePicturesOnMobileData,
        warmupMethod: state.warmupMethod,
        warmupPlateRounding: state.warmupPlateRounding,
        warmupDumbbellRounding: state.warmupDumbbellRounding,
        guidedWorkoutEnabled: state.guidedWorkoutEnabled,
        guidedVoiceId: state.guidedVoiceId,
        guidedSpeechRate: state.guidedSpeechRate,
        guidedCountdownSec: state.guidedCountdownSec,
        languagePreference: state.languagePreference,
        healthTrendOrder: state.healthTrendOrder,
        hiddenHealthTrends: state.hiddenHealthTrends,
        pinnedCustomReportIds: state.pinnedCustomReportIds,
        activityChartOverlays: state.activityChartOverlays,
        activityChartXAxis: state.activityChartXAxis,
        addMenuCards: state.addMenuCards,
        addMenuOrder: state.addMenuOrder,
        hiddenAddMenuItems: state.hiddenAddMenuItems,
        shownOptInAddMenuItems: state.shownOptInAddMenuItems,
        addMenuRowStyles: state.addMenuRowStyles,
        appIconShortcuts: state.appIconShortcuts,
        watchPageOrder: state.watchPageOrder,
        hiddenWatchPages: state.hiddenWatchPages,
        watchComplications: state.watchComplications,
        watchBuiltInStyles: state.watchBuiltInStyles,
        watchDoubleTapEnabled: state.watchDoubleTapEnabled,
        watchRpeEnabled: state.watchRpeEnabled,
        watchSetScreenMetrics: state.watchSetScreenMetrics,
        watchUpNextPage: state.watchUpNextPage,
        watchLargerText: state.watchLargerText,
        watchNewWorkout: state.watchNewWorkout,
        watchWorkoutCountdown: state.watchWorkoutCountdown,
        watchHoldCountdown: state.watchHoldCountdown,
        watchWorkoutTopLine: state.watchWorkoutTopLine,
        focusMediaDefault: state.focusMediaDefault,
        exerciseSearchLanguage: state.exerciseSearchLanguage,
        focusNowBanner: state.focusNowBanner,
        focusHoldAtZero: state.focusHoldAtZero,
        focusShowPrevious: state.focusShowPrevious,
        focusSetInput: state.focusSetInput,
        focusCelebrateRecords: state.focusCelebrateRecords,
        watchNutrientOrder: state.watchNutrientOrder,
        shownWatchNutrients: state.shownWatchNutrients,
        watchSetInputStyle: state.watchSetInputStyle,
        wearSetInputStyle: state.wearSetInputStyle,
        reportOrder: state.reportOrder,
        hiddenReports: state.hiddenReports,
        reportDefaultRange: state.reportDefaultRange,
        hiddenReportSections: state.hiddenReportSections,
        hiddenTrainingTips: state.hiddenTrainingTips,
        runnerStrengthHintSeen: state.runnerStrengthHintSeen,
        compareRecentQuestions: state.compareRecentQuestions,
        weightPlateauDismissedEnd: state.weightPlateauDismissedEnd,
        yearInReviewDismissed: state.yearInReviewDismissed,
        yearInReviewAutoShown: state.yearInReviewAutoShown,
        chatConversationId: state.chatConversationId,
        chatConversationServiceId: state.chatConversationServiceId,
        reportNutrientOrder: state.reportNutrientOrder,
        nutritionMinimumPercent: state.nutritionMinimumPercent,
        shownReportNutrients: state.shownReportNutrients,
        foodSearchOwnershipFilter: state.foodSearchOwnershipFilter,
        foodsLibraryOwnershipFilter: state.foodsLibraryOwnershipFilter,
        mealsLibraryOwnershipFilter: state.mealsLibraryOwnershipFilter,
        exercisesLibraryOwnershipFilter: state.exercisesLibraryOwnershipFilter,
        workoutPresetsLibraryOwnershipFilter:
          state.workoutPresetsLibraryOwnershipFilter,
        exerciseSearchOwnershipFilter: state.exerciseSearchOwnershipFilter,
        presetSearchOwnershipFilter: state.presetSearchOwnershipFilter,
        formCuesEnabled: state.formCuesEnabled,
        formSpokenCuesEnabled: state.formSpokenCuesEnabled,
        recordRepSet: state.recordRepSet,
        formSafetyNoticeVersion: state.formSafetyNoticeVersion,
        formDisabledChecksByExercise: state.formDisabledChecksByExercise,
        formDepthGoalByExercise: state.formDepthGoalByExercise,
        formLastViewByExercise: state.formLastViewByExercise,
        formGuideOutdatedBanner: state.formGuideOutdatedBanner,
      }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<AppPreferencesData> | undefined;
        return {
          ...current,
          ...saved,
          dashboardLayout: reconcileDashboardLayout(
            saved?.dashboardLayout ?? current.dashboardLayout
          ),
        };
      },
      migrate: (persistedState, version) => {
        if (
          version >= STORE_VERSION ||
          !persistedState ||
          typeof persistedState !== 'object'
        ) {
          return persistedState as AppPreferencesState;
        }
        // v0 → v1: state was populated from legacy per-key storage by the custom
        // storage adapter. Field names are unchanged; apply defaults for any gaps.
        // v1 → v2: the original workout page switch became the new workout view
        // switch. Anyone with larger text on and the original page off (the
        // larger-text workout page) gets the new view; larger text itself stays
        // its own setting. The countdown settings take their defaults.
        const { watchClassicWorkout, ...rest } = {
          ...PREFERENCE_DEFAULTS,
          ...(persistedState as Partial<AppPreferencesData>),
        } as Partial<AppPreferencesData> & { watchClassicWorkout?: boolean };
        const state = {
          ...rest,
          ...(version < 2
            ? {
                watchNewWorkout:
                  rest.watchLargerText === true && !watchClassicWorkout,
              }
            : {}),
          dashboardLayout: migrateDashboardLayout(
            persistedState as Record<string, unknown>
          ),
        };
        return state as AppPreferencesState;
      },
    }
  )
);

/**
 * The user's default rest period in seconds, for non-React callers (stores,
 * reducers, payload builders). Components should subscribe with
 * `useAppPreferencesStore((s) => s.defaultRestSec)` instead so they re-render
 * when the setting changes.
 */
export function getDefaultRestSec(): number {
  return useAppPreferencesStore.getState().defaultRestSec;
}

/**
 * Resolves once the persisted preferences have been read from storage. A slow
 * read keeps the caller waiting; it resolves early only when the persist layer
 * reports a storage error, so a failure cannot block the caller and the
 * defaults are used only then. Code that runs before any screen mounts (a
 * watch run delivered at launch) would otherwise read the defaults instead of
 * what the person set.
 */
export function whenPreferencesHydrated(): Promise<void> {
  const { persist: persistApi } = useAppPreferencesStore;
  if (persistApi.hasHydrated() || hydrationFailed) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const unsubscribe = persistApi.onFinishHydration(done);
    hydrationFailureListeners.add(done);
    function done() {
      unsubscribe();
      hydrationFailureListeners.delete(done);
      resolve();
    }
  });
}

/** The treadmill correction now in force, for non-React callers. */
export function getTreadmillCorrection(): TreadmillCorrection {
  const { treadmillCorrectionEnabled, treadmillCorrectionPercent } =
    useAppPreferencesStore.getState();
  return {
    enabled: treadmillCorrectionEnabled,
    percent: treadmillCorrectionPercent,
  };
}

/**
 * Test-only helper — resets store state to defaults and clears the persisted
 * AsyncStorage entry. Mirrors the pattern used by activeWorkoutStore.
 */
export function __resetAppPreferencesStoreForTests(): Promise<void> {
  useAppPreferencesStore.setState({ ...PREFERENCE_DEFAULTS });
  return writePreferencesInOrder(() => AsyncStorage.removeItem(STORE_KEY));
}
