import type { SessionAdjustmentRequest } from '@workspace/shared';
import type {
  CompareParams,
  CompareSinceMedicationParams,
  CompareSinceParams,
} from '../services/api/compareApi';

export const serverVersionQueryKey = (
  id: string | undefined,
  url: string | undefined,
  app: string | null
) => ['serverVersion', id, url, app] as const;

export const serverConnectionQueryKey = ['serverConnection'] as const;

/** Journal timeline, drafts, calendar and insights. */
export const journalRootQueryKey = ['journal'] as const;
export const journalListQueryKey = (filters: object) =>
  [...journalRootQueryKey, 'list', filters] as const;
export const journalStatsQueryKey = (today: string) =>
  [...journalRootQueryKey, 'stats', today] as const;
export const journalPromptsQueryKey = () =>
  [...journalRootQueryKey, 'prompts'] as const;

/** What the phone holds for offline use (its own file, not a server read). */
export const offlineStatusQueryKey = ['offlineStatus'] as const;
export const keptExercisesQueryKey = ['keptExercises'] as const;
export const offlineDiaryDayQueryKeyRoot = ['offlineDiaryDay'] as const;
export const offlineDiaryDayQueryKey = (date: string) =>
  [...offlineDiaryDayQueryKeyRoot, date] as const;

export const serverConfigsQueryKey = ['serverConfigs'] as const;

export const dailySummaryQueryKey = (date: string) =>
  ['dailySummary', date] as const;
/** Prefix for every date, so a mutation that moves a day's totals can invalidate without knowing which day. */
export const dailySummaryRootQueryKey = ['dailySummary'] as const;

export const dailySummaryRangeRootQueryKey = ['dailySummary', 'range'] as const;
export const dailySummaryRangeQueryKey = (startDate: string, endDate: string) =>
  [...dailySummaryRangeRootQueryKey, startDate, endDate] as const;

export const familyUsersQueryKey = ['familyDiaryUsers'] as const;
export const accountRequestsQueryKey = ['accountRequests'] as const;
export const childAccountsQueryKey = ['childAccounts'] as const;
export const familyCopySourceRootQueryKey = ['familyCopySource'] as const;
export const familyCopySourceQueryKey = (date: string) =>
  [...familyCopySourceRootQueryKey, date] as const;
export const familyMealTypesQueryKey = (familyUserId: string) =>
  ['familyMealTypes', familyUserId] as const;
export const familyDailySummaryQueryKey = (
  familyUserId: string,
  date: string
) => ['familyDailySummary', familyUserId, date] as const;

export const caffeineActiveRootQueryKey = ['caffeineActive'] as const;
export const caffeineActiveQueryKey = (date: string) =>
  ['caffeineActive', date] as const;

export const bloodAlcoholRootQueryKey = ['bloodAlcohol'] as const;
export const bloodAlcoholQueryKey = (date: string) =>
  ['bloodAlcohol', date] as const;

export const measurementsQueryKey = (date: string) =>
  ['measurements', date] as const;

export const preferencesQueryKey = ['userPreferences'] as const;

export const profileQueryKey = ['userProfile'] as const;
export const goalWeightPlanQueryKey = ['goalWeightPlan'] as const;

export const waterContainersQueryKey = ['waterContainers'] as const;

/** The person's NFC tags and the action each one runs. */
export const actionTagsQueryKey = ['actionTags'] as const;

/** A day's individual logged drinks — the rows behind the day's water total. */
export const waterIntakeLogRootQueryKey = ['waterIntakeLog'] as const;
export const waterIntakeLogQueryKey = (date: string) =>
  [...waterIntakeLogRootQueryKey, date] as const;

export const foodsQueryKey = ['foods'] as const;

export const favoritesQueryKey = ['favorites'] as const;

export const foodSearchQueryKey = (searchTerm: string) =>
  ['foodSearch', searchTerm] as const;

export const foodsLibraryQueryKey = (searchTerm: string) =>
  ['foodsLibrary', searchTerm] as const;

export const mealsQueryKey = ['meals'] as const;

export const mealPlansQueryKey = ['mealPlans'] as const;

export const mealDetailQueryKeyRoot = ['mealDetail'] as const;
export const mealDetailQueryKey = (id: string) => ['mealDetail', id] as const;

export const foodEntryMealDetailQueryKey = (id: string) =>
  ['foodEntryMealDetail', id] as const;

export const recentMealsQueryKeyRoot = ['recentMeals'] as const;

export const recentMealsQueryKey = (limit: number) =>
  [...recentMealsQueryKeyRoot, limit] as const;

export const topMealsQueryKeyRoot = ['topMeals'] as const;

export const topMealsQueryKey = (limit: number) =>
  [...topMealsQueryKeyRoot, limit] as const;

export const mealSearchQueryKeyRoot = ['mealSearch'] as const;

export const mealSearchQueryKey = (searchTerm: string) =>
  [...mealSearchQueryKeyRoot, searchTerm] as const;

export const externalProvidersQueryKey = ['externalProviders'] as const;

export const externalFoodSearchQueryKey = (
  providerType: string,
  searchTerm: string,
  providerId?: string,
  autoScale?: boolean
) =>
  [
    'externalFoodSearch',
    providerType,
    searchTerm,
    providerId,
    autoScale,
  ] as const;

// First-page-only key for the "All Providers" fan-out. Kept distinct from
// externalFoodSearchQueryKey (which backs an infinite query) so the two query
// shapes do not collide in the cache.
export const allProvidersFoodSearchQueryKey = (
  providerType: string,
  searchTerm: string,
  providerId?: string,
  autoScale?: boolean
) =>
  [
    'allProvidersFoodSearch',
    providerType,
    searchTerm,
    providerId,
    autoScale,
  ] as const;

export const mealTypesQueryKey = ['mealTypes'] as const;

export const shoesQueryKey = ['shoes'] as const;
/** Root of every bike query (list and detail); invalidate it to refresh all. */
export const bikesQueryKey = ['bikes'] as const;
export const plateInventoryQueryKey = ['plateInventory'] as const;
export const exerciseEquipmentLinksQueryKey = [
  'exerciseEquipmentLinks',
] as const;
export const gymMachinesQueryKey = ['gymMachines'] as const;
export const allergenPreferencesQueryKey = ['allergenPreferences'] as const;

export const goalsQueryKey = (date: string) => ['goals', date] as const;

export const goalPresetsQueryKey = ['goalPresets'] as const;

export const weeklyGoalPlansQueryKey = ['weeklyGoalPlans'] as const;

export const goalsRangeRootQueryKey = ['goalsRange'] as const;

export const goalsRangeQueryKey = (
  startDate: string,
  endDate: string,
  adjust: boolean
) => ['goalsRange', startDate, endDate, adjust] as const;

/** One saved food; under `foods`, so invalidating the food caches covers it. */
export const foodDetailQueryKey = (foodId: string) =>
  ['foods', 'detail', foodId] as const;

export const foodVariantsQueryKey = (foodId: string) =>
  ['foodVariants', foodId] as const;

export const measurementsRangeQueryKey = (startDate: string, endDate: string) =>
  ['measurementsRange', startDate, endDate] as const;

export const adaptiveTdeeRangeQueryKeyRoot = ['adaptiveTdeeRange'] as const;

export const adaptiveTdeeRangeQueryKey = (startDate: string, endDate: string) =>
  [...adaptiveTdeeRangeQueryKeyRoot, startDate, endDate] as const;

export const customReportsQueryKey = ['customReports'] as const;

export const customReportDataQueryKeyRoot = ['customReportData'] as const;

export const customReportDataQueryKey = (
  metrics: readonly string[],
  startDate: string,
  endDate: string
) =>
  [
    ...customReportDataQueryKeyRoot,
    metrics.join(','),
    startDate,
    endDate,
  ] as const;

export const vo2MaxRangeQueryKeyRoot = ['vo2MaxRange'] as const;

export const vo2MaxRangeQueryKey = (startDate: string, endDate: string) =>
  [...vo2MaxRangeQueryKeyRoot, startDate, endDate] as const;

export const heartRateRangeQueryKeyRoot = ['heartRateRange'] as const;

export const heartRateRangeQueryKey = (startDate: string, endDate: string) =>
  [...heartRateRangeQueryKeyRoot, startDate, endDate] as const;

export const heartRateDaySleepQueryKeyRoot = ['heartRateDaySleep'] as const;

export const heartRateDaySleepQueryKey = (day: string) =>
  [...heartRateDaySleepQueryKeyRoot, day] as const;

export const heartRateReportQueryKeyRoot = ['heartRateReport'] as const;

export const heartRateReportQueryKey = (startDate: string, endDate: string) =>
  [...heartRateReportQueryKeyRoot, startDate, endDate] as const;

export const waterIntakeRangeRootQueryKey = ['waterIntakeRange'] as const;
export const waterIntakeRangeQueryKey = (startDate: string, endDate: string) =>
  [...waterIntakeRangeRootQueryKey, startDate, endDate] as const;

export const sleepRangeQueryKeyRoot = ['sleepRange'] as const;
/** Tonight's sleep need; it moves with both synced sleep and logged workouts. */
export const sleepNeedQueryKey = ['sleepNeed'] as const;
export const bedtimeQueryKey = ['bedtime'] as const;
export const sleepRangeQueryKey = (startDate: string, endDate: string) =>
  [...sleepRangeQueryKeyRoot, startDate, endDate] as const;

/** Skin temperature samples around one night, for the Sleep Details row. */
export const skinTemperatureQueryKeyRoot = ['skinTemperature'] as const;
export const skinTemperatureQueryKey = (startDate: string, endDate: string) =>
  [...skinTemperatureQueryKeyRoot, startDate, endDate] as const;

export const sleepDayQueryKeyRoot = ['sleep'] as const;
export const sleepDayQueryKey = (day: string) =>
  [...sleepDayQueryKeyRoot, 'day', day] as const;
/** One night's device details and overnight series, by sleep entry id. */
export const sleepNightQueryKey = (entryId: string) =>
  [...sleepDayQueryKeyRoot, 'night', entryId] as const;

// --- Check-in progress photos ---
/** Root, so an upload/delete can invalidate the gallery and every per-day list. */
export const checkInPhotosRootQueryKey = ['checkInPhotos'] as const;
/** Flat gallery (all photos + the weight logged that day). */
export const checkInPhotoGalleryQueryKey = [
  ...checkInPhotosRootQueryKey,
  'gallery',
] as const;
/** The photos taken on one calendar day. */
export const checkInPhotosByDateQueryKey = (date: string) =>
  [...checkInPhotosRootQueryKey, 'byDate', date] as const;

export const checkInPhotoDatesQueryKey = [
  ...checkInPhotosRootQueryKey,
  'dates',
] as const;

export const customCategoriesQueryKey = ['customCategories'] as const;
/** Root of every routine day query; category edits and ticks refresh it. */
export const routinesQueryKeyRoot = ['routines'] as const;
export const routinesQueryKey = (date: string) =>
  [...routinesQueryKeyRoot, date] as const;
/** Root of every per-day custom-entry list; each row embeds its category info. */
export const customMeasurementsRootQueryKey = ['customMeasurements'] as const;

/** The user's own lab markers. */
export const labMarkersQueryKey = ['labMarkers'] as const;
/** The newest result of every marker. */
export const labLatestQueryKey = ['labLatest'] as const;
/** Every lab result for one marker, newest first (`builtin:<key>` or `custom:<id>`). */
export const labHistoryRootQueryKey = ['labHistory'] as const;
/** Every lab result, newest first, for the by-date view. */
export const labAllResultsQueryKey = ['labAllResults'] as const;
/** The other names of the user's lab markers, saved by merges. */
export const labAliasesQueryKey = ['labAliases'] as const;
/** The user's own names for built-in lab markers. */
export const labNamesQueryKey = ['labNames'] as const;
export const labHistoryQueryKey = (markerId: string) =>
  [...labHistoryRootQueryKey, markerId] as const;
export const customMeasurementsByDateQueryKey = (date: string) =>
  [...customMeasurementsRootQueryKey, date] as const;

/**
 * Per-field carry-forward lookup (newest value on or before the day). Separate
 * from `measurementsQueryKey`, which is strictly the day's own recorded row:
 * the editor needs both to tell an actual value from a suggestion.
 */
export const latestMeasurementsOnOrBeforeRootQueryKey = [
  'measurementsLatestOnOrBefore',
] as const;

/**
 * Per-field carry-forward lookup for one day. Date keys extend the root so
 * invalidation can target the whole family: a value saved on one day can be the
 * newest "on or before" value for every later cached day, so invalidating only
 * the saved day would leave the others serving a stale suggestion.
 */
export const latestMeasurementsOnOrBeforeQueryKey = (date: string) =>
  [...latestMeasurementsOnOrBeforeRootQueryKey, date] as const;

/**
 * Root for the per-category custom previous-value lookups. Extended by date for
 * the same reason as the standard field family above.
 */
export const latestManualCustomEntriesRootQueryKey = [
  'customMeasurementsLatestManualOnOrBefore',
] as const;

/** Latest manual value per custom category on or before the day. */
export const latestManualCustomEntriesQueryKey = (date: string) =>
  [...latestManualCustomEntriesRootQueryKey, date] as const;

/** Synced workouts that may match a logged workout, and its current link. */
export const calorieLinkQueryKey = (entryId: string) =>
  ['calorieLink', entryId] as const;

export const exerciseHistoryQueryKey = ['exerciseHistory'] as const;

/** Per-exercise filtered history; extends the root so prefix invalidation covers it. */
export const exerciseHistoryForExerciseQueryKey = (exerciseId: string) =>
  [...exerciseHistoryQueryKey, exerciseId] as const;

export const exerciseHistoryResetQueryKey = ['exerciseHistoryReset'] as const;

export const exerciseStatsQueryKeyRoot = ['exerciseStats'] as const;

/**
 * The all-time best-efforts board. It sits under the exercise stats root so
 * the exercise cache invalidation reloads it when a workout is saved, edited
 * or deleted.
 */
export const bestEffortsQueryKey = () =>
  [...exerciseStatsQueryKeyRoot, 'bestEfforts'] as const;

export const exerciseStatsQueryKey = (
  exerciseId: string,
  excludePresetEntryId?: string,
  presetId?: number
) =>
  [
    ...exerciseStatsQueryKeyRoot,
    exerciseId,
    excludePresetEntryId ?? null,
    presetId ?? null,
  ] as const;

/** One exercise's progress window; under the stats root so exercise writes reload it. */
export const exerciseProgressQueryKey = (
  exerciseId: string,
  startDate: string,
  endDate: string
) =>
  [
    ...exerciseStatsQueryKeyRoot,
    'progress',
    exerciseId,
    startDate,
    endDate,
  ] as const;

export const workoutSessionFeedbackQueryKey = (presetEntryId: string) =>
  ['workoutSessionFeedback', presetEntryId] as const;

export const workoutCoachingSettingsQueryKey = [
  'workoutCoachingSettings',
] as const;

/** Root for adaptive suggestions; feedback saves invalidate it. */
export const workoutSuggestionsQueryKeyRoot = ['workoutSuggestions'] as const;

export const exerciseAlternativesQueryKeyRoot = [
  'exerciseAlternatives',
] as const;

export const exerciseAlternativesQueryKey = (
  exerciseId: string,
  mode: string,
  excludeIds: readonly string[]
) =>
  [
    ...exerciseAlternativesQueryKeyRoot,
    exerciseId,
    mode,
    [...excludeIds].sort().join(','),
  ] as const;

export const exerciseDetailQueryKey = (exerciseId: string) =>
  ['exerciseDetail', exerciseId] as const;

export const foodDeletionImpactQueryKey = (foodId: string) =>
  ['foodDeletionImpact', foodId] as const;

export const exerciseDeletionImpactQueryKey = (exerciseId: string) =>
  ['exerciseDeletionImpact', exerciseId] as const;

export const suggestedExercisesQueryKey = ['suggestedExercises'] as const;

export const exerciseSearchQueryKey = (searchTerm: string) =>
  ['exerciseSearch', searchTerm] as const;

export const exercisesLibraryQueryKey = (searchTerm: string) =>
  ['exercisesLibrary', searchTerm] as const;

export const externalExerciseSearchQueryKey = (
  providerType: string,
  searchTerm: string,
  providerId?: string,
  language?: string
) =>
  [
    'externalExerciseSearch',
    providerType,
    searchTerm,
    providerId,
    language,
  ] as const;

export const workoutSessionQueryKeyRoot = ['workoutSession'] as const;
export const workoutSessionQueryKey = (sessionId: string) =>
  [...workoutSessionQueryKeyRoot, sessionId] as const;

export const workoutPresetsQueryKey = ['workoutPresets'] as const;

/** Under the preset keys, so changing a preset refreshes it. */
export const runnerRoutinesQueryKey = [
  'workoutPresets',
  'runnerRoutines',
] as const;
export const workoutPresetSearchQueryKey = (searchTerm: string) =>
  ['workoutPresetSearch', searchTerm] as const;

export const workoutPresetsLibraryQueryKey = (searchTerm: string) =>
  ['workoutPresetsLibrary', searchTerm] as const;

export const workoutPlansRootQueryKey = ['workoutPlanTemplates'] as const;

export const workoutPlansQueryKey = ['workoutPlanTemplates', 'list'] as const;

export const activeWorkoutPlanQueryKey = (date: string) =>
  ['workoutPlanTemplates', 'active', date] as const;

/** Root of every AI service query below; invalidate it after any AI change. */
export const aiServiceSettingsRootQueryKey = ['ai-service-settings'] as const;
export const aiServicesQueryKey = ['ai-service-settings', 'list'] as const;
export const activeAiServiceSettingQueryKey = [
  'ai-service-settings',
  'active',
] as const;
export const voiceServiceOptionsQueryKey = [
  'ai-service-settings',
  'voice-options',
] as const;
export const userAiConfigAllowedQueryKey = [
  'ai-service-settings',
  'allow-user-ai-config',
] as const;

export const fastingRootQueryKey = ['fasting'] as const;
export const fastingCurrentQueryKey = ['fasting', 'current'] as const;
export const fastingStatsQueryKey = ['fasting', 'stats'] as const;
export const fastingHistoryQueryKey = (limit: number, offset: number) =>
  ['fasting', 'history', limit, offset] as const;
export const fastingPreferencesQueryKey = ['fasting', 'preferences'] as const;
export const fastingRangeQueryKey = (startDate: string, endDate: string) =>
  ['fasting', 'range', startDate, endDate] as const;

export const customNutrientsQueryKey = ['customNutrients'] as const;
export const nutrientGoalPreferencesQueryKey = [
  'nutrientGoalPreferences',
] as const;
export const nutrientDisplayPreferencesQueryKey = [
  'nutrientDisplayPreferences',
] as const;

export const chatHistoryQueryKey = ['chatHistory'] as const;
/** The original chat (null) keeps the root key; the other threads sit under it. */
export const chatThreadQueryKey = (
  coachId: string | null,
  /** Undefined is a chat not saved yet, which has no messages to load. */
  chatId: string | null | undefined
) =>
  coachId
    ? ([...chatHistoryQueryKey, 'coach', coachId] as const)
    : chatId === null
      ? chatHistoryQueryKey
      : ([...chatHistoryQueryKey, 'chat', chatId ?? 'new'] as const);
export const sparkyChatsQueryKey = ['sparkyChats'] as const;

export const coachSettingsQueryKey = ['coaches', 'settings'] as const;
export const coachUnreadQueryKey = ['coaches', 'unread'] as const;
export const coachNudgesQueryKey = (coachId: string) =>
  ['coaches', 'nudges', coachId] as const;

export const nutritionTrendsRootQueryKey = ['nutritionTrends'] as const;
export const nutritionCompletenessRoot = [
  ...nutritionTrendsRootQueryKey,
  'completeness',
] as const;
export const nutritionTrendsQueryKey = (startDate: string, endDate: string) =>
  [...nutritionTrendsRootQueryKey, startDate, endDate] as const;

/** Every cached food-entry range, whatever its days. */
export const foodEntriesRangeRootQueryKey = ['foodEntriesRange'] as const;

export const foodEntriesRangeQueryKey = (startDate: string, endDate: string) =>
  ['foodEntriesRange', startDate, endDate] as const;

export const lastCookedFoodEntryQueryKey = (foodId: string) =>
  ['lastCookedFoodEntry', foodId] as const;

export const lastLoggedPortionQueryKey = (foodId: string) =>
  ['lastLoggedPortion', foodId] as const;

export const exerciseDashboardQueryKey = (startDate: string, endDate: string) =>
  ['exerciseDashboard', startDate, endDate] as const;

export const trainingConsistencyQueryKey = (modality = 'all') =>
  ['trainingConsistency', modality] as const;

export const strengthVolumeRootQueryKey = ['strengthVolume'] as const;
// Keyed on the local day so the card refetches when the week turns over.
export const strengthVolumeQueryKey = (today: string) =>
  [...strengthVolumeRootQueryKey, today] as const;

export const muscleRecoveryQueryKey = ['muscleRecovery'] as const;

/** Labels corrected by hand for today; kept on this phone only. */
export const recoveryCorrectionsQueryKey = (userId: string | undefined) =>
  ['recoveryCorrections', userId] as const;

export const sessionAdjustmentRootQueryKey = ['sessionAdjustment'] as const;

export const sessionAdjustmentQueryKey = (request: SessionAdjustmentRequest) =>
  [...sessionAdjustmentRootQueryKey, request] as const;

export const trainingLoadRootQueryKey = ['trainingLoad'] as const;

export const dailyScoresRootQueryKey = ['dailyScores'] as const;

export const dailyScoresQueryKey = (date: string) =>
  [...dailyScoresRootQueryKey, date] as const;

export const dailyScoresRangeQueryKey = (start: string, end: string) =>
  [...dailyScoresRootQueryKey, 'range', start, end] as const;

export const morningRecoveryQueryKey = (end: string, days: 7 | 30) =>
  [...dailyScoresRootQueryKey, 'morningRecovery', end, days] as const;

export const bodyBatteryStressRootQueryKey = ['bodyBatteryStress'] as const;

export const bodyBatteryStressQueryKey = (date: string) =>
  [...bodyBatteryStressRootQueryKey, date] as const;

export const trainingLoadQueryKey = (today: string) =>
  [...trainingLoadRootQueryKey, today] as const;

export const runEstimatesRootQueryKey = ['runEstimates'] as const;
export const runEstimatesQueryKey = (today: string) =>
  [...runEstimatesRootQueryKey, today] as const;
/** Coordinates are rounded to two decimals, as the server sends them on. */
export const weatherConditionsQueryKey = (lat: number, lon: number) =>
  ['weatherConditions', lat.toFixed(2), lon.toFixed(2)] as const;
export const runWindowForecastQueryKey = (area: string) =>
  ['runWindowForecast', area] as const;
export const fitnessFatigueRootQueryKey = ['fitnessFatigue'] as const;
export const fitnessFatigueQueryKey = (today: string) =>
  [...fitnessFatigueRootQueryKey, today] as const;
export const watchTrainingRootQueryKey = ['watchTraining'] as const;
export const watchTrainingQueryKey = (start: string, end: string) =>
  [...watchTrainingRootQueryKey, start, end] as const;
/** Where a runner's strength program added today would go. */
export const runnerScheduleQueryKey = ['runnerSchedule'] as const;

export const trainingCalendarRootQueryKey = ['trainingCalendar'] as const;
export const trainingCalendarQueryKey = (start: string, end: string) =>
  [...trainingCalendarRootQueryKey, start, end] as const;

export const cardioSessionsQueryKey = (
  startDate: string,
  endDate: string,
  unitSystem: 'metric' | 'imperial'
) => ['cardioSessions', startDate, endDate, unitSystem] as const;

export const mobilitySessionsRootQueryKey = ['mobilitySessions'] as const;
export const mobilitySessionsQueryKey = (startDate: string, endDate: string) =>
  [...mobilitySessionsRootQueryKey, startDate, endDate] as const;

export const personalRecordsQueryKey = (unitSystem: 'metric' | 'imperial') =>
  ['personalRecords', unitSystem] as const;

export const cardioSessionDetailQueryKey = (
  part: 'entry' | 'gps' | 'hrZones' | 'distanceSeries' | 'laps',
  exerciseEntryId: string
) => ['cardioSessionDetail', part, exerciseEntryId] as const;

export const heartRateSamplesQueryKeyRoot = ['heartRateSamples'] as const;

export const heartRateSamplesQueryKey = (startDate: string, endDate: string) =>
  [...heartRateSamplesQueryKeyRoot, startDate, endDate] as const;

// --- Optional features (#3487) ---
export const featureChoicesQueryKey = ['featureChoices'] as const;

/** Whether the server requires two-step sign-in and this account has it. */
export const mfaStatusQueryKey = ['mfaStatus'] as const;

// --- Cycle & Pregnancy ---
export const cycleSettingsQueryKey = ['cycleSettings'] as const;
export const cycleLogQueryKey = (date: string) => ['cycleLog', date] as const;
export const cycleLogsRangeQueryKey = (start: string, end: string) =>
  ['cycleLogsRange', start, end] as const;
export const cyclesQueryKey = ['cycles'] as const;
export const cycleOverviewQueryKey = ['cycleOverview'] as const;
export const cycleInsightsQueryKey = ['cycleInsights'] as const;
export const cycleFertilityQueryKey = ['cycleFertility'] as const;
export const cycleTestsQueryKey = ['cycleTests'] as const;
export const cycleCorrelationsQueryKey = ['cycleCorrelations'] as const;

export const pregnancyCurrentQueryKey = ['pregnancyCurrent'] as const;
export const pregnancyOverviewQueryKey = ['pregnancyOverview'] as const;
export const pregnancyChecklistQueryKey = ['pregnancyChecklist'] as const;
export const pregnancyPhotosQueryKey = ['pregnancyPhotos'] as const;

export const moodEntriesRootQueryKey = ['moodEntries'] as const;
export const moodEntriesQueryKey = (startDate: string, endDate: string) =>
  ['moodEntries', startDate, endDate] as const;
export const moodRatingsSupportQueryKey = [
  'moodEntries',
  'ratingsSupport',
] as const;
export const moodCheckinsSupportQueryKey = [
  'moodEntries',
  'checkinsSupport',
] as const;
export const moodCheckinsQueryKey = (date: string) =>
  ['moodEntries', 'checkins', date] as const;
export const moodLegacyDayQueryKey = (date: string) =>
  ['moodEntries', 'legacyDay', date] as const;
export const customMoodsQueryKey = ['customMoods'] as const;

export const symptomEntriesQueryKey = (fromDate: string, toDate: string) =>
  ['symptomEntries', fromDate, toDate] as const;
export const bowelTrackingQueryKeyRoot = ['bowelTracking'] as const;
export const bowelDayQueryKey = (date: string) =>
  [...bowelTrackingQueryKeyRoot, 'day', date] as const;
export const bowelHistoryQueryKey = (startDate: string, endDate: string) =>
  [...bowelTrackingQueryKeyRoot, 'history', startDate, endDate] as const;
export const bowelContextQueryKey = (ids: string[]) =>
  [...bowelTrackingQueryKeyRoot, 'context', ...ids] as const;

export const symptomEntriesRootQueryKey = ['symptomEntries'] as const;
// Overlapping lists get their own key: the same range without the flag holds
// fewer entries (the history screen's 30 days can match a calendar month).
export const symptomEntriesDetailedQueryKey = (
  fromDate: string,
  toDate: string,
  overlapping = false
) =>
  overlapping
    ? (['symptomEntries', 'detailed', fromDate, toDate, 'overlapping'] as const)
    : (['symptomEntries', 'detailed', fromDate, toDate] as const);
export const symptomOngoingQueryKey = ['symptomOngoing'] as const;
export const symptomDefinitionsQueryKey = ['symptomDefinitions'] as const;
export const symptomOptionsQueryKey = ['symptomOptions'] as const;
export const symptomFreeDaysRootQueryKey = ['symptomFreeDays'] as const;
export const symptomFreeDaysQueryKey = (fromDate: string, toDate: string) =>
  [...symptomFreeDaysRootQueryKey, fromDate, toDate] as const;

// --- Medications ---
export const medicationsRootQueryKey = ['medications'] as const;
export const medicationsListQueryKey = (opts?: { activeOnly?: boolean }) =>
  ['medications', 'list', opts ?? {}] as const;
export const medicationDetailQueryKey = (id: string) =>
  ['medications', 'detail', id] as const;
export const medicationEntriesQueryKey = (opts?: {
  fromDate?: string;
  toDate?: string;
  medicationId?: string;
}) => ['medications', 'entries', opts ?? {}] as const;
/** One medication's whole dose history, read from the server for chart marks. */
export const medicationDoseHistoryQueryKey = (medicationId: string) =>
  ['medications', 'entries', 'history', medicationId] as const;
/** Prefix matching every per-filter entries query, for wide reconciliation. */
export const medicationEntriesRootQueryKey = [
  'medications',
  'entries',
] as const;
// GLP-1 keys live under the medications root so invalidateMedicationEntryCaches
// (a dose or injection changes the merged entries feed) refreshes them too.
export const glp1PensQueryKey = (medicationId: string) =>
  ['medications', 'glp1', 'pens', medicationId] as const;
export const glp1InjectionsQueryKey = (medicationId: string) =>
  ['medications', 'glp1', 'injections', medicationId] as const;
export const glp1TitrationQueryKey = (medicationId: string) =>
  ['medications', 'glp1', 'titration', medicationId] as const;
export const glp1SerumCurveQueryKey = (medicationId: string) =>
  ['medications', 'glp1', 'serumCurve', medicationId] as const;
export const glp1SiteSuggestionQueryKey = (medicationId: string) =>
  ['medications', 'glp1', 'siteSuggestion', medicationId] as const;

/** Autocomplete source for the live workout's gym / location prompt. */
export const workoutLocationsQueryKey = ['workoutLocations'] as const;

export const runningTrendsQueryKey = (startDate: string, endDate: string) =>
  ['cardioSessions', 'runningTrends', startDate, endDate] as const;

export const paceByZoneQueryKey = (startDate: string, endDate: string) =>
  ['cardioSessions', 'paceByZone', startDate, endDate] as const;

export const runningRecordsQueryKey = () =>
  ['cardioSessions', 'runningRecords'] as const;

/** The person's run program and place in it (server-backed). */
export const runProgramQueryKey = ['runProgram'] as const;
/** Time off from training (owner only). */
export const trainingBreaksQueryKey = ['trainingBreaks'] as const;
/** The person's running fitness tests and the paces they gave (server-backed). */
export const fitnessTestsQueryKey = ['fitnessTests'] as const;
/** The tests one recorded run can count as; under the tests key so a save refreshes it. */
export const fitnessTestCandidatesQueryKey = (exerciseEntryId: string) =>
  [...fitnessTestsQueryKey, 'fromActivity', exerciseEntryId] as const;

/** The person's weekly running distance target and race (server-backed). */
export const runGoalsQueryKey = ['runGoals'] as const;
/** The race log, and the runs of one day to link to a race. */
export const racesQueryKey = ['races'] as const;
export const raceRunsQueryKey = (date: string) =>
  ['races', 'runs', date] as const;
/** The blocks of training that lead up to the person's race. */
export const seasonPlanQueryKey = ['seasonPlan'] as const;
/** The person's own saved run programs. */
export const customRunProgramsQueryKey = ['customRunPrograms'] as const;

export const heartRateZonesQueryKey = ['heartRateZones'] as const;

/** The person's saved routes (summaries). */
export const routesQueryKey = ['routes'] as const;

/** Whether the server can generate routes (a routing engine is configured). */
export const routeGenerationCapabilitiesQueryKey = [
  'routeGeneration',
  'capabilities',
] as const;

/** One saved route with its points and cues. */
export const routeQueryKey = (id: string) => ['routes', id] as const;

/** "What affects me", for the features switched on. */
export const insightsQueryKeyRoot = ['compare', 'insights'] as const;
export const insightsQueryKey = (routines: boolean, mindfulness: boolean) =>
  [...insightsQueryKeyRoot, routines, mindfulness] as const;

/** One Compare answer: the two metrics, how they are paired, and the window. */
export const compareQueryKey = (p: CompareParams) =>
  ['compare', p.a, p.b, p.mode, p.timing, p.start, p.end] as const;

/** One since-a-habit-started answer: the habit, the outcome, the start and the line (null = the server's pick). */
export const compareSinceQueryKey = (p: CompareSinceParams) =>
  ['compare', 'since', p.a, p.b, p.habitStart, p.line] as const;

/** The same around a day a medication started, changed dose or stopped. */
export const compareSinceMedicationQueryKey = (
  p: CompareSinceMedicationParams
) =>
  [
    'compare',
    'sinceMedication',
    p.medicationId,
    p.b,
    p.habitStart,
    p.line,
  ] as const;

export const glucoseSamplesQueryKeyRoot = ['glucoseSamples'] as const;
export const glucoseContextQueryKeyRoot = ['glucoseContext'] as const;

export const chatMcpServersQueryKey = ['chatMcpServers'] as const;

export const chatWriteModeQueryKey = ['chatWriteMode'] as const;

/** The user's immunization records, newest first. */
export const immunizationsQueryKey = ['immunizations'] as const;

/** Injuries and their pain ratings; a write refreshes the whole family. */
export const injuriesQueryKey = ['injuries'] as const;
export const injuryQueryKey = (id: string) => ['injuries', id] as const;

/** Every blood pressure range read; a write refreshes the whole family. */
export const bloodPressureRootQueryKey = ['bloodPressure'] as const;
export const bloodPressureRangeQueryKey = (
  startDate: string,
  endDate: string
) => [...bloodPressureRootQueryKey, 'range', startDate, endDate] as const;

export const garminLinkedQueryKey = ['garminLinked'] as const;
export const garminConnectedQueryKey = ['garminConnected'] as const;

export const powerCurveRootQueryKey = ['powerCurve'] as const;
export const powerCurveQueryKey = (today: string, days: number) =>
  [...powerCurveRootQueryKey, today, days] as const;

export const zone2TrendRootQueryKey = ['zone2Trend'] as const;
export const zone2TrendQueryKey = (today: string, weekStartsOn: number) =>
  [...zone2TrendRootQueryKey, today, weekStartsOn] as const;

/** The person's shopping list. */
export const shoppingListQueryKey = ['shoppingList'] as const;

export const yearInReviewQueryKey = (year: number) =>
  ['yearInReview', year] as const;

/** The dated meal planner, one key per range asked for. */
export const mealPlannerQueryKeyRoot = ['mealPlanner'] as const;
export const mealPlannerQueryKey = (start: string, end: string) =>
  [...mealPlannerQueryKeyRoot, start, end] as const;

export const achievementsQueryKeyRoot = ['achievements'] as const;

export const hybridRaceLastAttemptQueryKeyRoot = [
  'hybridRaceLastAttempt',
] as const;
export const hybridRaceLastAttemptQueryKey = (
  partNames: readonly string[],
  beforeSessionId: string | undefined
) =>
  [
    ...hybridRaceLastAttemptQueryKeyRoot,
    partNames,
    beforeSessionId ?? null,
  ] as const;

/** Every GPS activity of the person, for My map. */
export const activityMapQueryKey = ['activityMap'] as const;
