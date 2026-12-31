# File & Domain Reference Map

Quick navigation guide for finding code by feature. Most feature areas span backend, frontend, mobile, and shared — but **naming is not uniform and some layers are absent per domain**. Treat the tables below as starting points, then grep the feature name to confirm the real files.

---

## Domain Layout (approximate, not a strict template)

A typical feature touches roughly these areas. Real names vary (`measurementService`, not `checkInService`; `mealRoutes.ts` at top level, not under `v2/`), and some domains have no service, no shared schema, or no mobile screen at all.

```
Backend  (SparkyFitnessServer/)
  routes/<domain>Routes.ts  OR  routes/v2/<domain>Routes.ts   → endpoints (v2 is a subset)
  schemas/<domain>Schemas.ts                                  → Zod for v2 routes
  services/<domain>Service.ts                                 → business logic (NOT every domain has one)
  models/<domain>Repository.ts  OR  models/<domain>.ts        → DB queries (naming is mixed)
  tests/<domain>*.test.ts                                     → route/service/repo tests

Frontend (SparkyFitnessFrontend/src/)
  pages/<Domain>/   api/<Domain>/   hooks/<Domain>/ (folder) or hooks/use<Domain>.ts (flat)

Mobile   (SparkyFitnessMobile/src/)
  screens/<Domain>*.tsx (flat)   services/api/<domain>Api.ts   hooks/use<Domain>.ts (flat)

Shared   (shared/src/)
  schemas/database/<Table>.zod.ts   schemas/api/<Name>.api.zod.ts   constants/  medications/  cycle/  ...
```

---

## Feature Domains

Paths are relative to each package root. `—` means that layer does not exist for the domain.

### Food & Nutrition

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Foods** | `routes/foodRoutes.ts` `routes/foodCrudRoutes.ts` `routes/v2/foodRoutes.ts`, `services/foodService.ts` `services/foodCoreService.ts` `integrations/foodProviders/` (see `docs/src/developer/adding-a-food-provider.md`), `models/food.ts` `models/foodRepository.ts` | `pages/Foods/` `api/Foods/` `hooks/Foods/` | `screens/Food*Screen.tsx` `services/api/foodsApi.ts` `hooks/useFoods.ts` | `schemas/database/Foods.zod.ts` (no Foods API schema) |
| **Meals** | `routes/mealRoutes.ts` `routes/mealTypeRoutes.ts`, `services/mealService.ts`, `models/mealRepository.ts` | folded into `pages/Foods/` + `pages/Diary/` (no `pages/Meals/`) | `screens/Meal*Screen.tsx` `services/api/mealsApi.ts` `hooks/useMeals.ts` | `schemas/database/Meals.zod.ts` `schemas/database/MealFoods.zod.ts` |
| **Food Entries** | `routes/foodEntryRoutes.ts` `routes/foodEntryMealRoutes.ts`, `services/foodEntryService.ts`, `models/foodEntry.ts` `models/foodEntryMealRepository.ts` | `pages/Diary/` `api/Diary/` | `services/api/foodEntriesApi.ts` `services/api/foodEntryMealsApi.ts` | `schemas/database/FoodEntries.zod.ts` `schemas/api/FoodEntries.api.zod.ts` |

### Exercise & Workouts

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Exercises** | `routes/exerciseRoutes.ts` `routes/v2/exerciseRoutes.ts`, `services/exerciseService.ts`, `models/exercise.ts` `models/exerciseRepository.ts` | `pages/Exercises/` `api/Exercises/` `hooks/Exercises/` | `screens/Exercise*Screen.tsx` `services/api/exerciseApi.ts` | `schemas/database/Exercises.zod.ts` `schemas/api/Exercises.api.zod.ts` |
| **Workouts** (presets/plans) | `routes/workoutPresetRoutes.ts` `routes/workoutPlanTemplateRoutes.ts`, `services/workoutPresetService.ts` `services/workoutPlanTemplateService.ts`, `models/workoutPresetRepository.ts` `models/workoutPlanTemplateRepository.ts` | `pages/Exercises/` | `screens/Workout*Screen.tsx` `services/api/workoutPresetsApi.ts` | `schemas/database/ExercisePresetEntries.zod.ts` (no `Workout*.zod.ts`) |
| **Exercise Entries** | `routes/exerciseEntryRoutes.ts` `routes/v2/exerciseEntryRoutes.ts` `routes/exercisePresetEntryRoutes.ts`, `services/exerciseEntryService.ts`, `models/exerciseEntry.ts` | `pages/Diary/` `api/Exercises/` | `services/api/exerciseApi.ts` | `schemas/database/ExerciseEntries.zod.ts` `schemas/api/ExerciseEntries.api.zod.ts` |
| **Shoes** (running-shoe inventory) | `routes/v2/shoeRoutes.ts`, `models/shoeRepository.ts` (no service; mileage is a SQL aggregate over `exercise_entries.shoe_id`) | `pages/Exercises/EquipmentManager.tsx` `pages/Exercises/ShoeFormDialog.tsx` `components/Shoes/ShoeSelect.tsx` `api/Shoes/` `hooks/Shoes/` | `screens/Shoe*Screen.tsx` `components/ShoePickerCard.tsx` `services/api/shoesApi.ts` `hooks/useShoes.ts` | `schemas/database/Shoes.zod.ts` `schemas/api/Shoes.api.zod.ts` |
| **Bikes** (bike inventory, component wear) | `routes/v2/bikeRoutes.ts`, `models/bikeRepository.ts` (no service; distance and component wear are SQL aggregates over `exercise_entries.bike_id`) | `pages/Exercises/BikeEquipment.tsx` `pages/Exercises/BikeFormDialog.tsx` `components/Bikes/BikeSelect.tsx` `api/Bikes/` `hooks/Bikes/` | `screens/Bike*Screen.tsx` `components/BikePickerCard.tsx` `components/ComponentWearBar.tsx` `services/api/bikesApi.ts` `hooks/useBikes.ts` | `schemas/database/Bikes.zod.ts` `schemas/database/BikeComponents.zod.ts` `schemas/api/Bikes.api.zod.ts` |
| **Plate calculator** (bars and plates a person owns) | `routes/v2/plateInventoryRoutes.ts`, `models/plateInventoryRepository.ts` (one upserted row per user) | `pages/Exercises/PlateInventoryDialog.tsx` `components/PlateCalculator/` `api/PlateInventory/` `hooks/PlateInventory/` | `screens/PlateInventoryScreen.tsx` `components/PlateCalculatorSheet.tsx` `services/api/plateInventoryApi.ts` `hooks/usePlateInventory.ts` | `utils/plateCalculator.ts` `schemas/database/PlateInventories.zod.ts` `schemas/api/PlateInventory.api.zod.ts` |
| **Gym machines** (#3990: machines with number and settings, linked from preset exercises) | `routes/v2/gymMachineRoutes.ts`, `models/gymMachineRepository.ts` (no service); preset reads/writes in `models/workoutPresetRepository.ts` (`machine_id`, `machine`, `resolveUpdatedMachineIds`) | `pages/Exercises/MachinesSection.tsx` `pages/Exercises/MachineFormDialog.tsx` `api/GymMachines/` `hooks/GymMachines/` | `screens/Machine*Screen.tsx` `components/ExerciseMachineLine.tsx` `services/api/gymMachinesApi.ts` `hooks/useGymMachines.ts` | `schemas/database/GymMachines.zod.ts` `schemas/api/GymMachines.api.zod.ts` |
| **Challenges** (group leaderboards; owner-only routes, member-read tables) | `routes/v2/challengeRoutes.ts`, `services/challengeService.ts`, `models/challengeRepository.ts` (jobs registered in `services/backgroundJobScheduler.ts`) | (later PR) | (later PR) | `challenges/` `schemas/api/Challenges.api.zod.ts` `schemas/database/Challenge*.zod.ts` |

### Measurements & Health

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Check-In** (weight, measurements) | `routes/measurementRoutes.ts`, `services/measurementService.ts`, `models/measurementRepository.ts` | `pages/CheckIn/` `api/CheckIn/` `hooks/CheckIn/` | `screens/MeasurementsAddScreen.tsx` `services/api/measurementsApi.ts` `hooks/useMeasurements.ts` | `schemas/database/CheckInMeasurements.zod.ts` `schemas/api/CheckInMeasurements.api.zod.ts` |
| **Water Intake** | `routes/waterContainerRoutes.ts` `routes/v2/waterIntakeRoutes.ts`, `services/waterContainerService.ts`, `models/waterContainerRepository.ts` | `pages/Diary/` (water) `api/Diary/waterIntakteService.ts` *(sic — real filename)* | `hooks/useWaterIntakeMutation.ts` | — |
| **Custom Measurements / Nutrients** | `routes/customNutrientRoutes.ts`, `services/customNutrientService.ts` | `pages/CheckIn/` `api/CheckIn/` | `services/api/customNutrientsApi.ts` `hooks/useCustomNutrients.ts` | `schemas/database/CustomMeasurements.zod.ts` `schemas/database/CustomCategories.zod.ts` `schemas/api/CustomMeasurements.api.zod.ts` |
| **Mindfulness & Meditation** | `routes/v2/mindfulnessRoutes.ts`, `models/mindfulnessRepository.ts`, `models/breathingPatternRepository.ts` | `pages/CheckIn/MindfulnessSection.tsx` `pages/CheckIn/BreathingPacer.tsx` `api/CheckIn/mindfulnessService.ts` `hooks/CheckIn/useMindfulness.ts` | `components/mindfulness/` `screens/MindfulnessDetailScreen.tsx` `screens/MindfulnessLogScreen.tsx` `services/api/mindfulnessApi.ts` `hooks/useMindfulness.ts` | `mindfulness/breathPatterns.ts` `schemas/database/MindfulnessSessions.zod.ts` `schemas/database/BreathingPatterns.zod.ts` `schemas/api/Mindfulness.api.zod.ts` `features/optionalFeatures.ts` (`mindfulness`) `compare/metrics.ts` (`COMPARE_GROUP_FEATURES`) |
| **Lab Results** | `routes/v2/labResultRoutes.ts`, `routes/v2/labReportRoutes.ts`, `services/labReportScanService.ts`, `models/labResultRepository.ts`, `db/migrations/20261029120000_create_lab_tables.sql`, `db/migrations/20261031120000_create_lab_reports.sql` | `SparkyFitnessFrontend/src/pages/Labs/` (`Labs.tsx`, `LabResultDialog.tsx`, `LabImportDialog.tsx`), `src/hooks/Labs/useLabResults.ts`, `src/api/Labs/labResultsApi.ts` | `SparkyFitnessMobile/src/screens/LabResults*.tsx`, `LabReportImportScreen.tsx`, `src/hooks/useLabResults.ts` | `shared/src/constants/labMarkers.ts`, `shared/src/utils/labResults.ts` (range, unit, status and marker logic), `shared/src/utils/labReportImport.ts` (import planner), `shared/src/schemas/api/LabResults.api.zod.ts`, `shared/src/schemas/api/LabReportScan.api.zod.ts`, `shared/src/schemas/database/LabMarkers.zod.ts`, `shared/src/schemas/database/LabResults.zod.ts`, `shared/src/schemas/database/LabReports.zod.ts` |

### Sleep, Fasting, Mood, Medications

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Sleep** | `routes/sleepRoutes.ts` `routes/sleepScienceRoutes.ts`, `services/sleepAnalyticsService.ts` `services/sleepScienceService.ts`, `models/sleepRepository.ts` `models/sleepScienceRepository.ts` | `api/SleepScience/` `hooks/SleepScience/` (surfaced in Reports; no dedicated page) | `services/api/healthDataApi.ts` | `schemas/database/SleepEntries.zod.ts` `schemas/database/SleepEntryStages.zod.ts` `schemas/database/DailySleepNeed.zod.ts` `schemas/api/SleepScience.api.zod.ts` |
| **Fasting** | `routes/fastingRoutes.ts`, `models/fastingRepository.ts` `models/fastingPreferencesRepository.ts`, `services/fastingAutoCalculationService.ts` (fasts worked out from meals) | `pages/Fasting/` `api/Fasting/` `hooks/Fasting/` | `screens/FastingDetailScreen.tsx` `services/api/fastingApi.ts` `hooks/useFasting.ts` | `schemas/database/FastingLogs.zod.ts` `schemas/database/UserFastingPreferences.zod.ts` (optional feature `fasting` in `features/optionalFeatures.ts`) |
| **Mood** | `routes/moodRoutes.ts` (no service), `models/moodRepository.ts` | `pages/CheckIn/` (mood) `api/CheckIn/` | `screens/MoodLogScreen.tsx`, `screens/MoodDayScreen.tsx`, `components/mood/`, `hooks/useMood.ts`, `services/api/moodApi.ts` | `schemas/database/MoodEntries.zod.ts`, `schemas/api/Mood.api.zod.ts`, `mood/` (check-in drafts and day helpers) |
| **Medications** | `routes/v2/medicationRoutes.ts`, `schemas/medicationSchemas.ts`, `models/medicationRepository.ts` `models/medicationEntryRepository.ts` `models/medicationPenRepository.ts` `models/injectionRepository.ts` `models/titrationRepository.ts` (`services/glp1Service.ts`); Apple Health import handlers in `services/healthDataHandlers.ts` (`Medication`, `MedicationDose`) | `pages/Medications/` `api/Medications/` `hooks/useMedications.ts` (flat) | `screens/Medication*Screen.tsx` `components/medications/MedicationRow.tsx` `services/api/medicationsApi.ts` `services/healthkit/medications.ts` `hooks/useMedications.ts` | `shared/src/medications/` (`schedules.ts` `adherence.ts` `subtype.ts` `correlations.ts` `symptoms.ts` `glp1.ts` `sync.ts` — imported-dose merge rule), `schemas/database/Medications.zod.ts`, `schemas/database/MedicationEntries.zod.ts` |
| **Symptoms** (episodes, symptom-free days; optional feature `symptoms`) | `routes/v2/symptomRoutes.ts`, `schemas/symptomSchemas.ts`, `services/symptomService.ts` `services/symptomContextService.ts`, `models/symptomRepository.ts` `models/symptomOptionRepository.ts` `models/symptomContextRepository.ts` | `pages/Symptoms/` `api/Symptoms/symptomService.ts` `hooks/useSymptoms.ts` (flat) | `screens/Symptom*Screen.tsx` `screens/ManageSymptomsScreen.tsx` `components/symptoms/` `components/SymptomsCard.tsx` `services/api/symptomsApi.ts` `hooks/useSymptoms.ts` `services/symptomReminderService.ts` `components/SymptomNudgeReconciler.tsx` | `shared/src/symptoms/`, `schemas/api/Symptoms.api.zod.ts`, `schemas/database/Symptom*.zod.ts` `UserCustomSymptoms.zod.ts` `UserSymptomOptions.zod.ts`, `features/optionalFeatures.ts` (`symptoms`) `utils/customReport.ts` (`CUSTOM_REPORT_EXTRA_METRIC_FEATURES`) |

### Cycle & Pregnancy (owner-only — no delegation)

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Cycle** | `routes/v2/cycleRoutes.ts`, `schemas/cycleSchemas.ts`, `services/cycleService.ts`, `models/cycleRepository.ts` | `pages/Cycle/` `api/Cycle/` `hooks/useCycle.ts` (flat) | — | tables `cycles`, `cycle_daily_entries`, `cycle_settings` (no `Cycle*.zod.ts`) |
| **Pregnancy** | `routes/v2/pregnancyRoutes.ts`, `schemas/pregnancySchemas.ts`, `services/pregnancyService.ts`, `models/pregnancyRepository.ts`, `utils/uploadsPath.ts` (photo bytes) | `api/Pregnancy/` `hooks/usePregnancy.ts`, `pages/Cycle/pregnancy/` | `hooks/usePregnancyPhotoSource.ts`, `components/wellness/pregnancy/` | (no `Pregnancy*.zod.ts`) |

### Reporting & Analytics

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Daily Summary** | `routes/dailySummaryRoutes.ts`, `services/dailySummaryService.ts` `services/DashboardService.ts` (no dedicated repository) | `pages/Reports/` `api/Diary/dailySummaryService.ts` | `screens/DashboardScreen.tsx` `services/api/dailySummaryApi.ts` `hooks/useDailySummary.ts` | `schemas/api/DailySummary.api.zod.ts` |
| **Goals** | `routes/goalRoutes.ts` `routes/goalPresetRoutes.ts` `routes/v2/goalPresetRoutes.ts`, `services/goalService.ts` `services/goalPresetService.ts`, `models/goalRepository.ts` `models/goalPresetRepository.ts` | `pages/Goals/` `api/Goals/` `hooks/Goals/` | `services/api/goalsApi.ts` | `schemas/database/GoalPresets.zod.ts` `schemas/api/DailyGoals.api.zod.ts` |
| **Reports** | `routes/reportRoutes.ts`, `services/reportService.ts`, `models/reportRepository.ts` | `pages/Reports/` `api/Reports/` `hooks/Reports/` | dashboard + detail screens | — |

### Auth, Settings, Admin

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Auth** (login, MFA, passkeys) | `routes/authRoutes.ts` `routes/auth/` `auth.ts`, `services/authService.ts` | `pages/Auth/` `api/Auth/` `hooks/useAuth.tsx` | `screens/OnboardingScreen.tsx` `screens/ServerSettingsScreen.tsx` `services/api/authService.ts` `hooks/useAuth.ts` | `schemas/database/Account.zod.ts` `schemas/database/Session.zod.ts` `schemas/database/Passkey.zod.ts` |
| **Profile & Preferences** | `routes/preferenceRoutes.ts`, `services/preferenceService.ts`, `models/preferenceRepository.ts` `models/userRepository.ts` | `pages/Settings/` `api/Settings/` `hooks/Settings/` | `screens/*SettingsScreen.tsx` (flat) `services/api/profileApi.ts` `services/api/preferencesApi.ts` `hooks/useProfile.ts` `hooks/usePreferences.ts` | `schemas/database/Profiles.zod.ts` |
| **Admin** (global settings, logs) | `routes/adminRoutes.ts` `routes/adminAuthRoutes.ts` `routes/globalSettingsRoutes.ts` (no `adminService`), `models/adminActivityLogRepository.ts` `models/globalSettingsRepository.ts` | `pages/Admin/` `api/Admin/` `hooks/Admin/` | — | `schemas/database/AdminActivityLogs.zod.ts` `schemas/database/GlobalSettings.zod.ts` |
| **Integrations** (providers, API keys) | `routes/externalProviderRoutes.ts` + per-provider routes (`fitbitRoutes.ts` `garminRoutes.ts` `stravaRoutes.ts` `withingsRoutes.ts` `polarRoutes.ts` `googleHealthRoutes.ts` `huaweiRoutes.ts`), `services/externalProviderService.ts`, `integrations/` | `pages/Integrations/` `api/Integrations/` `hooks/Integrations/` | `services/api/externalProvidersApi.ts` | `schemas/database/ExternalDataProviders.zod.ts` `schemas/database/ExternalProviderTypes.zod.ts` |

### AI & Chat

| Feature | Backend | Frontend | Mobile | Shared |
|---------|---------|----------|--------|--------|
| **Chat** (Sparky) | `routes/chatRoutes.ts` `routes/v2/sparkyChatRoutes.ts` (list, start, rename, delete) `routes/mcpRoutes.ts`, `services/chatService.ts`, `models/chatRepository.ts`, `ai/tools/` | `pages/Chat/` `api/Chatbot/` `hooks/AI/` | `screens/ChatScreen.tsx` `services/api/chatApi.ts` `hooks/useChatHistory.ts` | `schemas/api/SparkyChats.api.zod.ts` `Chat.api.zod.ts` |
| **AI Coaches** | `routes/v2/coachRoutes.ts`, `services/coachService.ts` `coachCheckinService.ts` `coachSignalService.ts` `coachMessageService.ts` `coachChatContextService.ts`, `models/aiCoachRepository.ts` `coachSignalRepository.ts`, `ai/resolveTextAiProvider.ts`, `prompts/coaches/`, `db/migrations/20261125120000_create_ai_coaches.sql` | `pages/Settings/CoachSettings.tsx` + `pages/Settings/Coaches/`, `components/ai/CoachMessageHeader.tsx` `CoachThreadPicker.tsx`, `hooks/Coaches/`, `api/Coaches/` | — (web first) | `shared/src/coaches/`, `schemas/api/Coaches.api.zod.ts`, `schemas/database/CoachProfile.zod.ts` `UserCoaches.zod.ts` `CoachNudges.zod.ts` |
| **AI Photo Estimate** | `routes/checkInPhotoRoutes.ts` + food-photo route, `services/foodPhotoEstimationService.ts` `services/checkInPhotoService.ts`, `ai/` | `pages/Foods/` (photo flow) | `screens/FoodPhoto*Screen.tsx` `services/api/externalFoodSearchApi.ts` `hooks/useEstimateFoodPhoto.ts` | `schemas/api/FoodPhotoEstimate.api.zod.ts` |

---

## Finding Code: Quick Search

1. Find the feature row above and note the package folders.
2. **Grep the feature name** inside those folders to land on the exact file — the tables point at the right neighborhood, not always the exact filename.
3. Check "Shared" for the schema/contract; note some domains keep schemas outside `schemas/database/` (e.g. medications under `shared/src/medications/`).

**Example: bug in the fasting timer**
- Backend: `routes/fastingRoutes.ts`, `models/fastingRepository.ts` (`services/fastingAutoCalculationService.ts` only for fasts worked out from meals)
- Mobile: `screens/FastingDetailScreen.tsx`, `services/api/fastingApi.ts`, `hooks/useFasting.ts`
- Shared: `schemas/database/FastingLogs.zod.ts`

---

## Cross-Cutting Code (Not Domain-Specific)

| System | Location | Purpose |
|--------|----------|---------|
| **Database & RLS** | `SparkyFitnessServer/db/` | Migrations, `rls_policies.sql`, pool management |
| **Auth Framework** | `SparkyFitnessServer/auth.ts` `SparkyFitnessServer/middleware/authMiddleware.ts` | Better Auth config, session handling |
| **Permissions** | `SparkyFitnessServer/middleware/checkPermissionMiddleware.ts` `SparkyFitnessServer/utils/permissionUtils.ts` | Family access, delegation logic |
| **Shared Schemas** | `shared/src/schemas/` | Database tables, API contracts (plus domain modules under `shared/src/medications/`, `shared/src/cycle/`, etc.) |
| **Timezone Helpers** | `shared/src/utils/` `SparkyFitnessServer/utils/timezoneLoader.ts` | Day strings, UTC conversions |
| **UI Primitives** | `SparkyFitnessFrontend/src/components/ui/` | Buttons, forms, dialogs, etc. |
| **React Query (frontend)** | client configured inline in `SparkyFitnessFrontend/src/main.tsx`; keys in `SparkyFitnessFrontend/src/api/keys/*.ts` | TanStack Query setup, cache keys |
| **React Query (mobile)** | `SparkyFitnessMobile/src/hooks/queryClient.ts` `SparkyFitnessMobile/src/hooks/queryKeys.ts` | TanStack Query setup, cache keys |
| **Mobile Health Sync** | `SparkyFitnessMobile/src/services/` (Health Connect / HealthKit modules) | Apple Health, Health Connect integration |

---

## Measured BMR — Rules That Are Easy To Break

`check_in_measurements.bmr` holds a BMR measured by a smart scale or synced from a
health provider. It is not treated like the other body metrics, and every rule
below exists because breaking it caused issue #2395.

**Exact date, never carried forward.** Weight, height, circumferences and body
composition all carry forward — there is no other source for a day without a
reading, so the last known value is reused. BMR is the exception: a formula
fallback exists that already tracks the user's current weight, so a stale reading
is strictly worse than recomputing. It applies only on its own `entry_date`, and
days without one use the formula. This is also what makes "turn the sync off"
actually restore the formula the next day.

Do **not** read `bmr` from `getLatestMeasurement()` for a per-date calculation —
that query is unbounded by date and is fetched once and reused across a whole
range, so a reading taken today would set the fallback TDEE, and therefore the
±500 Adaptive TDEE clamp, for dates weeks earlier.

**Opt-in first.** Every consumer is gated on the `use_external_bmr` preference,
which defaults to `false`. Check it *before* `isUsableMeasuredBmr`. The mobile
per-metric sync toggle is not a substitute: Garmin has no per-metric control, so
`bmr_calories` arrives with no user opt-out of its own.

**Completed days only.** `checkInHandleBatch` in `healthDataHandlers.ts` drops a
`bmr` write whose `entry_date` is not yet finished in the user's timezone. Garmin
reports `bmrKilocalories` in its daily summary beside `totalKilocalories` — a
running accumulation, not a rate — so a mid-day sync sends part of the day. The
ratio band catches an early-morning value but not a late-afternoon one.

**Two-layer plausibility.** `isUsableMeasuredBmr(value, formulaBmr)`
in `shared/src/utils/calorieCalculations.ts` applies absolute bounds
(`MIN/MAX_MEASURED_BMR_KCAL`, 600–6000) *and* a ratio band against the user's own
formula estimate (0.6–1.6). Compute the formula estimate first and pass it. When
no estimate can be computed the absolute bounds decide alone, so they must stay
meaningful on their own — the wider 300–10000 pair is what let a 350 kcal reading
through.

**Five consumers, one rule.** A measured BMR feeds the daily burn
(`calorieBalanceService`), the goal (`goalService`), the Adaptive TDEE fallback
(`AdaptiveTdeeService`), the RMR safety floor (`calculateMinimumMetabolism` in
shared) and reports (`reportService`). The safety-floor path is the one people
miss: `getRecommendedCalorieSafetyFloor()` uses RMR verbatim, so a bad value does
not merely shift the goal, it becomes the floor underneath it.

**Provider quirks.** iOS maps `BasalMetabolicRate` to HealthKit's
`BasalEnergyBurned`, keeps only fully-elapsed days, and stamps each day D with
D+1 so an exact-date lookup picks up yesterday's complete resting energy. Android
reads Health Connect's `BasalMetabolicRate` at the record's own timestamp, with no
such shift — so the same underlying data lands a day apart on the two platforms.
Garmin sends `bmrKilocalories` from the daily summary, which accumulates through
the day and has no per-metric opt-out.

**Activity level still matters after Adaptive goes live.** It does not feed the
adaptive estimate, but `fallbackTdee = BMR × multiplier` sets the ±500 band the
estimate is capped to. A level set too low silently holds a genuinely higher
measured expenditure down.

---

### Rep Counting & Live Form Feedback

- **Shared**: `shared/src/repCounting/` (`repTracker.ts`, `repCounter.ts`, `guide.ts`, `guideSummary.ts`, `form/` engine + measures + cues + summary), `shared/src/schemas/api/ExerciseMovementGuide.api.zod.ts`, `shared/src/schemas/api/FormCheck.api.zod.ts`
- **Server**: `SparkyFitnessServer/services/exerciseService.ts` (`assertValidFormCheckDetail`, `resolveFormCheckSetIds`, `writeSessionActivityDetailsWithClient`), `SparkyFitnessServer/routes/v2/movementGuideRoutes.ts`, `SparkyFitnessServer/models/movementGuideRepository.ts`
- **Mobile**: `SparkyFitnessMobile/src/screens/RepCameraScreen.tsx`, `MovementReviewScreen.tsx`, `MovementGuideScreen.tsx`, `WorkoutDetailScreen.tsx`, `stores/activeWorkoutStore.ts`, `utils/activeWorkoutPayload.ts`, `services/formSpeech.ts`
- **Web**: `SparkyFitnessFrontend/src/pages/Exercises/MovementGuide/MovementGuideDialog.tsx`, `pages/Diary/ExercisePresetEntryDisplay.tsx`

---

## How AI Tools Use This

Grep the feature name in this doc to narrow to the right package folders, then grep the same name inside those folders to open the actual files. The naming is intentionally **not** uniform, so confirm against the filesystem rather than assuming a `<feature>Service.ts` / `<feature>Repository.ts` file exists.
