# AGENTS.md

*Last updated: 2026-12-18*

This is the repo-root monorepo guide for SparkyFitness. Use it to choose the right package, understand shared repo-level rules, and find the next guide to read.

**For AI Tools & Developers:** Start with `agent-docs/README.md` (in this repo) for quick navigation to:
- `file-and-domain-reference.md` — Find any code by feature in seconds
- `testing-patterns.md` — Concrete test examples for each layer
- `architecture-permissions.md` — Permission types and RLS patterns
- Plus 5 more guides for migrations, data flow, anti-patterns, new features, and planning

Package-level guides win. For work inside a package, follow that package's `AGENTS.md` when present, otherwise its `CLAUDE.md`.

## Scope

- Start here when work begins at repo root or spans multiple packages.
- Keep root-level guidance focused on workspace layout, shared conventions, and cross-package coordination.
- Root `package.json` is tooling only (`husky`, `lint-staged`, `prettier`), not an app entrypoint.
- Run scripts from the package directory you are changing.

## Package Guides

- Repo-root alias: `CLAUDE.md` points to this file.
- Frontend: `SparkyFitnessFrontend/AGENTS.md`
- Server: `SparkyFitnessServer/AGENTS.md`
- Mobile: `SparkyFitnessMobile/AGENTS.md`
- Shared: `shared/AGENTS.md`

For `docs/` and `SparkyFitnessGarmin/`, there is no package-level `AGENTS.md`. `SparkyFitnessGarmin/` is only a handful of Python files (`main.py`, `routes.py`, `service.py`, `schemas.py`); read them directly. For `docs/`, inspect the local manifest and content layout.

## Monorepo Map

- `SparkyFitnessFrontend/` - React 19 + Vite web app.
- `SparkyFitnessServer/` - Express 5 + PostgreSQL backend API.
- `SparkyFitnessMobile/` - Expo SDK 58 / React Native 0.88 app.
- `shared/` - source-first TypeScript workspace package for `@workspace/shared` schemas, constants, and timezone/day helpers.
- `docs/` - VitePress documentation site.
- `docs/readme/` - translated copies of the root `README.md` (`README_<lang>.md`, 19 languages), outside the VitePress `srcDir`. The language bar at the top of `README.md` links to them. They must mirror the root README; see the README translations rule under Cross-Package Rules.
- `SparkyFitnessGarmin/` - standalone Python integration service outside the current `pnpm` workspace.
- `SparkyFitnessTag/` - static site behind `https://tag.sparkyfitness.com` (Cloudflare Workers static assets, deployed from this folder with `wrangler.jsonc`). It serves only Apple's `apple-app-site-association`, Android's `assetlinks.json` and a "get the app" page, so an NFC tag link (`/t/<code>`) opens the mobile app. Holds no secrets and stores no data; a new app ID, Apple team or signing key means editing the two `.well-known` files. Not a `pnpm` workspace package. Do not add a `_redirects` rule for `/t/*`: Cloudflare rejects it as a loop, and `not_found_handling: single-page-application` already serves the page.
- `SparkyFitnessZeppAuth/` - Cloudflare Worker behind `https://zepp-auth.sparkyfitness.com`, the Zepp (Amazfit) OAuth relay for #301. Zepp grants SparkyFitness one shared client ID, and the token exchange needs a secret that self-hosted servers must not hold, so the relay will keep it; each user's server calls `api-open.zepp.com` directly, so health data never passes through it. Currently registration-only: bare `GET`/`HEAD` on `/api/zepp/oauth/callback` and `/api/zepp/data/callback` return 200, and everything else is refused. Plain JS, deployed with `wrangler deploy` from the folder; not a `pnpm` workspace package. Keep secrets out of `SparkyFitnessTag/`.
- `custom_components/sparkyfitness/` + `hacs.json` - Home Assistant custom integration (Python), talking to the existing `/api` with an API key; no server changes. Sensors for today's calories, macros, water, workouts, last workout, body composition, weight, steps, sleep, mood, brushing, medications taken and fasting; actions to log water, drinks, medication, oral care, weight and mood and to start/end a fast; options (poll interval), re-auth and diagnostics. Optional sources (check-in, sleep, mood, oral care, medications) never fail a poll. Lives at the repo root because the Home Assistant Marketplace expects `hacs.json` and `custom_components/<domain>/` there. Its `manifest.json` version is bumped by release-please (`extra-files`) and stays in step with the release tag (the tag has a `v`, the manifest does not; HACS never compares them); `.github/workflows/home-assistant.yml` runs hassfest and the HACS action, both required by the catalog. `scripts/set-version.js` also stamps the manifest. Python tests live in `tests/home_assistant/` (run by the same workflow); user guide: `docs/src/features/home-assistant.md`. Not a `pnpm` workspace package. Read-only API keys give sensors only.
- `docker/`, `helm/`, `.github/` - infra and deployment assets.
- `umbrel/sparkyfitness/` - Umbrel App Store package (manifest, compose, derived secrets), submitted to `getumbrel/umbrel-apps`. See `umbrel/README.md`.
- `db_schema_backup.sql` - repo-root schema snapshot kept in sync by CI (`.github/workflows/schema-backup.yml`); never hand-edit or regenerate locally.
- `docker/.env.example` - tracked env template commonly copied to repo-root `.env`.

## Workspace Notes

- `pnpm-workspace.yaml` currently lists `frontend`, `SparkyFitnessFrontend`, `shared`, `SparkyFitnessMobile`, `SparkyFitnessServer`, and `docs`.
- Only `SparkyFitnessFrontend/` exists on disk right now; treat `frontend` as a legacy workspace entry unless the task is specifically about workspace cleanup.
- `shared/` is a library package, not an app; its `pnpm run validate` runs typecheck, a hardcoded-string audit, and the Prettier check. CI runs that in a `Shared Validate` job and also re-runs the frontend, mobile, and server jobs whenever `shared/` changes, so validate shared changes from the consuming package(s), not in isolation.
- `SparkyFitnessGarmin/` is outside the current workspace. Inspect its own manifest and scripts before working there.

## Agent Efficiency (read this before searching)

Do not read or search these paths; they burn context for nothing:

- `WIP/` - personal scratch area; contains zips and full copies of other repos, including a stale duplicate of this repo (`WIP/SparkyFitness-main/`). Never read or edit anything under it.
- `SparkyFitnessMobile/ios/` and `SparkyFitnessMobile/android/` - generated native projects (`ios/` is >1 GB of Pods). Regenerate with `npx expo prebuild --clean`; edit `app.config.ts`, `plugins/`, or `targets/` instead.
- `pnpm-lock.yaml` (~1.3 MB) - never read; check `package.json` files instead.
- `db_schema_backup.sql` (~330 KB) - never read whole; grep for the one `CREATE TABLE` you need.
- `SparkyFitnessFrontend/dist/` - build output.
- `SparkyFitnessFrontend/public/locales/` except `en/` - 35 machine-synced translations. Only `en/translation.json` is ever hand-edited, and even that (~120 KB) should be grepped, not read whole.
- `SparkyFitnessExerciseLibrary/exercises/` and `dist/` - static dataset with 1,300+ exercise folders. Never search or read whole during general app tasks (burns tokens for nothing); inspect `schema/exercise.schema.json` or `taxonomy/` instead unless the user explicitly asks to research, edit, or import exercises.

Cheap ways to learn things:

- Database table index: read `docs/src/developer/database.md` (quick reference of all ~120 tables with one-line purpose). For detailed schema, read `shared/src/schemas/database/<Table>.zod.ts` (one small Zod file per table).
- Database security & permissions: `docs/src/developer/database-security-tiers.md` (security tier, permission type, and RLS rules for every table).
- API request/response contract: `shared/src/schemas/api/<Name>.api.zod.ts`.
- Definition of done: CI (`.github/workflows/ci-tests.yml`) runs `pnpm run validate` (which includes Knip unused export & dead code checks in frontend and mobile) plus the package's CI test script for each changed package. Run those locally before declaring work complete.

## Recipe Ingredient Imports

Mealie ingredient meals use `shared/src/schemas/api/RecipeImport.api.zod.ts` and owner-only `/api/v2/recipe-imports` routes. Preview/suggest never create foods or meals; save accepts confirmed accessible local food/variant IDs and uses authoritative nutrition. External candidates follow existing provider detail/import first. Cooked weight changes only the normal meal serving denominator. Nutrition sync previews current saved-meal totals per current Mealie serving and requires explicit confirmation of that state; diary edits never write back.

## Cross-Package Rules

- **README translations follow the root `README.md`:** any change to the content of the root `README.md` (a section, list item, table row, link or image added, removed, renamed or reordered) is made in the same change to every `docs/readme/README_<lang>.md`, translated, so all of them keep the same headings, items, links and order as the English file. Product, service and dataset names stay untranslated, links and image URLs stay identical (relative repo links get the `../../` prefix), and each file keeps its own language bar. Formatting-only edits (Prettier table alignment, blank lines) need no follow-up. Before finishing, compare the headings, list item counts and URLs of each translation against the root file.
- **User documentation follows one shape:** the VitePress site in `docs/` is written for the person using the app: 15 to 35 lines per feature page, a plain intro, one masked light-theme screenshot of the card, and a table with one row per control the screen shows (header buttons, row buttons, badges, empty states, dialog steps). Read the component before writing. Pictures are stored as `docs/src/public/screenshots/<area>/cards/<card>.png`, taken from the long-lived Chrome on port 9222 over CDP (never a new browser, never `bringToFront`, never `setViewportSize`). A card with no data is seeded through `demoSeedService`, not faked in the browser. `cd docs && pnpm run build` must pass; it fails on a missing picture. Full guide: `agent-docs/documentation.md` and the skill `.agents/skills/user-docs/SKILL.md`.
- Barcode source comparison uses the shared `BarcodeLookup.api.zod.ts` contract and `barcodeNutritionPreview` helper. Web and mobile request alternatives on demand through `SparkyFitnessServer/services/barcodeLookupService.ts`; the initial lookup retains the existing local/default/fallback behavior.

- If you add or change a server migration (such as creating a new table), follow `agent-docs/new-migration-checklist.md`. In short, you MUST:
  1. Create the migration file in `SparkyFitnessServer/db/migrations/YYYYMMDDHHMMSS_description.sql`.
  2. Update the Row-Level Security (RLS) policies in `SparkyFitnessServer/db/rls_policies.sql`, and classify the new table in the `DOMAIN` map of `SparkyFitnessServer/tests/rlsPermissionMatrix.integration.test.ts` (CI fails when an RLS table is missing).
  3. **Restart the server** (`pnpm start` from `SparkyFitnessServer/`) to apply the migration. Agents ask the user to do this rather than starting it themselves. Keep one re-runnable migration file per PR, edited in place.
  4. Leave `db_schema_backup.sql` alone — after merge, CI regenerates it from the migrations and opens a sync PR that merges itself (`.github/workflows/schema-backup.yml`). Never manually edit the backup file or commit a locally generated copy.
  5. Add or update the matching Zod schema in `shared/src/schemas/database/`.
  6. Update the user-facing documentation in `docs/src/features/family-friends-sharing.md`.
  7. Update the developer documentation in `docs/src/developer/database-security-tiers.md` to classify the table as Tier 1, Tier 2, or Tier 3.
- **Offline on mobile has one place (#1983):** everything the app keeps for use without a connection is in `SparkyFitnessMobile/src/offline/` (one SQLite file: a cache of server JSON, one upload queue, saved pictures). Reads fall back to the phone's copy inside the API client functions through `withOfflineFallback`; writes that must survive no connection go through the one outbox with a registered handler per `kind`. Never add a second queue, a second local store or a mirror of server tables. Server-side, a create that a phone may repeat accepts a client-minted id and answers a repeat with 200 (see `createOrReplayGroupedWorkoutSession`). User guide: `docs/src/features/exercises/offline-workouts.md`.
- **Exercise macro split and breastfeeding calories (#1955, #1929):** the split is `shared/src/utils/exerciseMacroSplit.ts` and the breastfeeding amount `shared/src/utils/lactationEnergy.ts`. Both are applied only in `SparkyFitnessServer/services/goalService.ts`; no client adds either to a goal itself. Both settings are calorie rules (history table and trigger). The baby's birth date and the other breastfeeding settings are owner-only: never put them in a response someone acting for the person can read.
- **A drink links to a food or a saved meal, never both (#2898):** `user_water_containers.linked_meal_id`; every press goes through `upsertWaterIntake`, which logs the meal through `services/savedMealLogger.ts` (shared with action tags) and ties the water row to it (`water_intake_entries.food_entry_meal_id`).
- **Optional features (#3487) have one registry:** `shared/src/features/optionalFeatures.ts` (`OPTIONAL_FEATURES`, `isFeatureEnabled`, `isFeatureExplicitlyOff`, `filterByFeature`, `isShownByFeature`, `hiddenFeatureCustomCategories`, `withoutHiddenCategories`). A feature a person can turn on or off in Settings → Features is registered there, with its default, and every entry point to it (tab, menu item, card, route, reminder, watch page) declares its key and goes through the shared filter or a guard; never read `feature_choices` or `cycle_settings.enabled` directly to show or hide something (each app's gates go through it: the web's `SparkyFitnessFrontend/src/hooks/Settings/useWebFeatures.ts` and the app's `SparkyFitnessMobile/src/hooks/useMobileFeatures.ts`). Choices are per platform (`FEATURE_PLATFORMS`: `web` is the website on any screen, `mobile` the native app with its watch pages, widgets and reminders; not the nutrient-display `platform` values), so each app asks `isFeatureEnabled(key, '<its platform>', sources)`; code that is about neither app's screens (server-side behaviour) uses `isFeatureEnabledAnywhere`. The switches are the owner's own: while someone acts on the person's behalf (web delegates), every gate, data shown elsewhere included, ignores the owner's choices and shows the feature as the delegate's permissions allow (`FeatureRoute`, `useWebFeatures().isShown` for report pills, chart layers and pickers, and an empty `hiddenCustomCategories`). The server stores only explicit choices in `user_preferences.feature_choices` (`{ web, mobile }`), read through `GET /api/user-preferences/features` (never the general preferences payload, which falls back to defaults on errors) and written only by the owner-only `PATCH` there; cycle keeps its own switch (`cycle_settings.enabled`), which the server also turns on, not set up, when someone with no cycle row finishes the web onboarding as Female (#3487 step 7). Medications (`medications`: supplements, GLP-1 tracking, the medication log), lab results (`labResults`), immunizations (`immunizations`), blood pressure (`bloodPressure`), oral care (`oralCare`), symptoms (`symptoms`: symptom and episode logs and the symptom library; symptoms logged in the cycle hub follow `cycle`), fasting (`fasting`) and mindfulness (`mindfulness`), on by default, and AI coaches (`aiCoaches`) and the Nutri-Score badge (`nutriScore`), off by default, are stored in `feature_choices`; while the choices load, after a failed read, or on a server older than the route (a 404), each app uses the defaults, so nothing that was showing disappears, and its switches work only once the choices have loaded. Add a key together with its gates on both web and mobile, so neither Features screen lists a switch that hides nothing. Data a feature owns that shows elsewhere is tagged in shared: `FEATURE_CUSTOM_CATEGORIES` (custom measurement categories, hidden only while the feature is explicitly off), `GLUCOSE_CONTEXT_KIND_FEATURES` (glucose chart layers), `CHAT_TOOL_CATEGORY_FEATURES` (the web chat's tool chips), `COMPARE_GROUP_FEATURES` (Compare's metric groups: meditation belongs to mindfulness, so its metrics and the questions on them leave the pickers, the suggestions and the recents; the switch never rewrites the recents, so a hidden question keeps its place among the five kept) and `CUSTOM_REPORT_EXTRA_METRIC_FEATURES` (the web Custom report's extra metrics: fasting hours, the medication metrics, oral care and the symptom metrics leave the metric picker through `isCustomReportMetricShown`, and a metric a saved series already uses stays). Symptoms a person logged also show inside medications (the web and mobile medication calendar dots, the parts of the web Reports → Medications built from symptom logs and the Symptoms column of its log table); like custom categories they hide only while `symptoms` is explicitly off, never while the choices load and never while someone acts on the person's behalf (the web's `isExplicitlyOff` is false then). The switch hides UI only: no route, importer, sync or MCP tool checks it (supplement nutrients still count), with two exceptions: the server's AI coaches check-in job (see the next rule), and the mobile app's medication and brushing reminders stop while `medications` or `oralCare` is off there and come back when it is on (`featureOnState` / `useFeatureOnState` in the app, and its background task reads the choices once for both); while the app cannot tell, the active server's medication reminders are left as they are and the brushing reminders stay on or off as they were (a change of their times or of the language still applies to the ones scheduled); another server's medication reminders still stop, and a reminder setting that is off cancels them as before, and the `medicationReminder*` and `oralCareReminder*` preferences are never written. The app's fasting goal alerts follow `fasting` the same way (off cancels them and clears those shown, on schedules them as before once the fast has been read again after fasting was seen on (`SparkyFitnessMobile/src/hooks/fastingReadGate.ts`), and while the app cannot tell, an alert already scheduled follows the fast, cancelled when it ends and moved when its goal changes, but none is scheduled and permission is never asked; the background task only cancels them, from the same read of the choices), and `fastingGoalNotificationsEnabled` is never written. The app's ongoing symptom episode nudges (`symptom_nudge_<id>`, `SparkyFitnessMobile/src/services/symptomReminderService.ts`) follow `symptoms` too, per saved server: off keeps the active server's nudges on the phone (`@Symptoms:stoppedNudges:<serverId>`), cancels them and clears those shown, and a new one for that server (a log, Still ongoing) is kept rather than scheduled; on reads the ongoing episodes of the server taken before the read (`GET /api/v2/symptoms/entries/ongoing`, nothing when none were kept) and brings back each one kept whose episode is still ongoing, at its own time if that is still ahead; while the app cannot tell they are left as they are; the background task only stops them, from the same read of the choices, and only while one is scheduled. An account change (`useAuth`'s identity change) cancels every nudge, clears those shown and drops the held-back lists (`cancelSymptomNudgesForAccountChange`), as it does the medication and vaccine reminders, since a nudge names the previous account's symptom and carries only the server. The watches follow the app's switches through the context push: `WATCH_PAGE_FEATURES` (`SparkyFitnessMobile/src/constants/watchPages.ts`) names a page's feature, the phone adds the pages of features that are off to `hiddenPages` (never every page: Goals stays) and sends `offFeatures`, both left out while the app does not know its choices, and the Apple Watch and Wear OS drop those pages (`WatchPage.feature`: `medications`, `fasting`) and turn the Wear OS Medications tile and complication off; while `fasting` is off the push also says there is no fast (`fastKnown: true`, no `fast`), both watches show their Fasting complication and a custom complication's fasting value as Off and do nothing on their own Start/End fast (requests queued earlier are still sent; the phone's Siri, Shortcuts and Controls are not gated), and the Wear OS direct live refresh does not read `/api/fasting/current`. It never rewrites the finer per-place settings (the web tabs, Customize layout, hidden cards, the + menu, watch pages), so turning a feature back on restores them. Those settings screens leave out the rows of a feature that is off, as the place itself does, and show one "Some features are turned off · Manage" line instead (web Settings → Tabs; mobile Dashboard settings, Quick Actions, Customize Reports, Watch settings and watch Complications, through `FeaturesOffNotice`), as do the web chat's tool selector and the mobile Notifications settings in place of the feature's chip, row or group (one line, where the first one was left out); a drag in the shortened list is merged back into the full stored order so the hidden rows keep their places.
- **AI coaches (#2013) have one home:** `shared/src/coaches/` (signals, rules, the built-in catalog, `evaluateCoachRules`; ids only, no prose), the owner-only `/api/v2/coaches` routes, and `SparkyFitnessServer/services/coachCheckinService.ts`, run by the `ai-coach-checkins` job. A coach is stored settings, never code: a built-in is a catalog entry plus strings plus `prompts/coaches/<key>.md`, and the person's changes are stored as overrides on top of it. A message is a `coach_nudges` row plus a `sparky_chat_history` row marked `metadata.coach_id` (set by the server; the main thread leaves coach rows out and `save-history` strips a client's marker). `aiCoaches` is the first optional feature the server also checks (the job, with `isFeatureEnabledAnywhere`); `platforms` in the registry and `isFeatureOffered` keep a platform's Features screen from listing a switch it has nothing behind. Never read coach data for someone acting on the owner's behalf. The initial coach schema lives in one migration (`20261125120000_create_ai_coaches.sql`); later coach schema changes need a new migration file. Built-ins: recovery, consistency, nutrition, sleep_recovery, daily_outlook, weekly_review, training, habits; custom coaches are rows with `builtin_key` null and either rules or an AI-judge rule. A rule can speak at a check-in, at the first morning or weekday check-in, or after a workout (the job's event scan); it can carry a suggestion the person applies (server recomputes), ask a quick question (answers go to `mood_entries` or the habit log), or be a win (one a day). Mobile shows coach threads in the chat, the Ask Sparky card badge and local notifications fired from the background sync.
- **Typed food units (#4161, #1940) have one rule set:** `shared/src/utils/namedFoodPortions.ts`. Every unit list that lets a name be typed, and both Named portions editors, check it with `checkFoodUnitName` (40 characters; saved rows are left alone), build the serving with `buildFoodUnitVariant` (a g/ml reference gives "Jar (500 g)", any other counts its own unit, no amount leaves nutrients for the editor) and offer it only when `canAddFoodUnit` allows (own or unsaved food, never for a delegate).
- **Manual provider sync has one source (#3621):** `shared/src/integrations/manualSync.ts` (`MANUAL_SYNC_PROVIDER_TYPES`, `manualSyncTargets`, `manualSyncRequest`, `readManualSyncResponse`, `runManualSync`). The web's `useSyncAll` / `GlobalSyncButton` / per-provider `handleManualSync*` and the mobile + sheet's sync items (`SparkyFitnessMobile/src/hooks/useManualSync.ts`) all build their requests and read answers through it; never add a provider's sync route to one app only. `GET /api/external-providers` sends a read-only `last_sync_at` for the caller's own providers (no migration).
- **Heart rate zones have one source of truth:** `shared/src/utils/heartRateZones.ts` (`resolveHeartRateZones`, `heartRateZoneRange`, `computeTimeInZones`). Never re-derive max heart rate or zone floors in a package, or color a heart rate line by hand: web and mobile charts color it with `zoneGradientStops` and draw dotted zone lines with `zoneEdgeLines` from the same file; server stored zones, training load, mobile suggested ranges and the web/mobile charts, Heart Rate reports and settings all call it (reports show the five zones, Zone 1 to 5, never fixed bpm tiers). Max heart rate is the person's own value, else Nes (211 - 0.64 x age) from date of birth, else 190. Settings never rewrite stored `exercise_entry_hr_zones` rows. iOS 27 can fill custom floors from Apple Health (`floorsFromAppleHeartRateZones`); that does not change max heart rate. A finished Apple workout's own zone group (`bucketsFromAppleWorkoutZones`) is stored as `device` zones instead of recomputing, so the chart matches Apple, including time below the first boundary.
- **CSV exports never start a cell with a live spreadsheet formula (CWE-1236):** a CSV of user data built with `Papa.unparse`, on the server or the web, passes `{ quotes: true, escapeFormulae: SPREADSHEET_FORMULA }` from `@workspace/shared` (`shared/src/utils/spreadsheetFormula.ts`), a CSV line built by hand goes through the same `escapeSpreadsheetFormula` for each cell (the web Reports exports' `toCsvLine`), and a list the app joins into one cell escapes each item with it, so a food, brand, meal, symptom or trigger name (which can come from someone else) opens as text. Never use Papa's own `escapeFormulae: true`, which misses a leading line feed, a formula after a line break and the full-width forms. Templates of fixed sample data are exempt. The rule guards the start of a cell only: a reader that splits the file on a separator other than the one it was written with can still split a value.
- **Expenditure over time, weight-trend smoothing and custom reports (#2275) have one home each:** the expenditure chart is recomputed on read, never stored: `GET /api/adaptive-tdee/range` (`shared/src/schemas/api/AdaptiveTdeeRange.api.zod.ts`, sampled by `shared/src/utils/expenditureTrend.ts`: daily to 186 days, weekly beyond, 1,830-day cap, `populateCache: false`) feeds the web `ExpenditureCard` and the mobile Expenditure page. A formula-fallback day is never drawn on the measured line (`expenditureDisplayState`, `isMeasuredExpenditure`); the baseline uses the latest profile weight and height by design (see Calculation Settings). The weight trend is smoothed by `shared/src/utils/smoothing.ts` (`trailingMean`, `exponentialMovingAverage`) through `computeWeightTrend(samples, { method, alpha })` in `shared/src/utils/weightTrend.ts`, default the 7-day average; `weight_trend_smoothing` / `weight_trend_ema_alpha` are display-only preferences, never in `CALORIE_RULE_FIELDS`, and the server's adaptive TDEE and Compare keep their own trend. Custom reports (built on the web or in the app) are owner-only `custom_reports` rows (`/api/v2/custom-reports`, config schema in `shared/src/schemas/api/CustomReports.api.zod.ts`); formulas are parsed and evaluated only by `shared/src/utils/formula.ts` on the client, web or app (the server only parses to validate), may name a metric series or any metric directly (`customReportFormulaName`; `customReportMetricsUsed` says what data a report needs, at most 12 metrics), per bucket from bucket-combined values (`shared/src/utils/customReport.ts`), never as a mean of daily ratios.
- **Daily scores (#3776) have one home:** Recovery is the shared `computeReadiness` (`shared/src/utils/readiness.ts`), Strain is `shared/src/utils/dailyStrain.ts`, and Sleep is `computeSleepScore` (`shared/src/utils/sleepScore.ts`), stored per night in `sleep_entries.sparky_sleep_score`. `sleep_score` means only what a device reported, so never write a computed or efficiency value into it and never compute a night's score on read; headline `sleepScoreOf(entry)`: the device's own score when the source reported one (people trust their Apple Watch, Garmin or Oura number), else Sparky's, always labelled with `sleepScoreSourceOf`, the other shown beside it; SQL readers use `COALESCE(NULLIF(sleep_score, 0), sparky_sleep_score)`. Served by `GET /api/reports/daily-scores` (`services/dailyScoresService.ts`); the web Diary widget and the mobile Dashboard card only draw it. A score with no data is "no data", never 0; the three are estimates against the person's own history, never a diagnosis, and nothing says "danger" (colours are neutral, the acute:chronic ratio is descriptive). Formulas and constants: `docs/src/features/daily-scores.md`.
- **Unstaged sleep is `asleep`, never `light` (#4126):** sleep a source did not stage (Health Connect `SLEEPING`, HealthKit `asleepUnspecified`, a session posted without stages) is stored as the `asleep` stage. It counts as time asleep (`sumAsleepSeconds`) but is in no deep, light or REM total, so those are 0 for such a night: stage averages and charts leave it out with `hasMeasuredSleepStages` (`shared/src/utils/sleepSameNight.ts`) rather than counting zeros.
- **Period-history imports have one home (#1819):** every format is a parser in `shared/src/cycle/import.ts` returning one day-per-entry shape; `POST /api/v2/cycle/import` (owner-only) saves it without overwriting anything already logged, so a repeat adds nothing. A new source app is one more parser there.
- **Estimated blood alcohol has one source of truth:** `shared/src/nutrients/alcoholKinetics.ts`. Server, web, mobile and AI tools never re-derive BAC; clients draw with `bloodAlcoholCurve(doses, bacModelOf(response), ...)` and `bloodAlcoholChartWindow`. It is always shown with the rough-estimate, not-for-driving disclaimer, and nothing (UI, API, tool text, docs) states a time when the level reaches zero.
- **Workout activity cards and source names never list providers.** Which workouts get a web activity card comes from the server's `has_telemetry` (a route, laps or time in zone, from any source; summary columns alone do not count). A source's display name comes from `sourceDisplayName` (`shared/src/utils/sourceDisplayName.ts`), which names sources made in the app (`isUserOriginatedSource`) Sparky and needs an entry only when a brand differs from its tag (`healthkit` → Apple Health, `ZeppBridge` → Zepp). A new provider needs no web or mobile change for either.
- **Exercise write-back activity types have one source:** `shared/src/constants/healthActivityTypes.ts` (each key's Apple Health and Health Connect type, the name/category guess) and `healthConnectSegments.ts` (per-set segments and androidx's compatibility rules). The per-exercise override is `exercises.health_activity_type`, copied onto each `exercise_entries` row; NULL is Automatic. Never map activity types in a package.
- Prefer the shared timezone helpers from `@workspace/shared` and `SparkyFitnessServer/utils/timezoneLoader.ts` for day-string logic. Avoid `toISOString().split('T')[0]` for user-facing or business-logic dates.
- Keep `YYYY-MM-DD` values as calendar-day strings until you reach a database or external API boundary that needs UTC instants.
- Auth or API contract changes usually need a quick check in both web and mobile because they share the same backend.
- Frontend local dev proxies `/api`, `/health-data`, and `/uploads` to the server on `3010`. The `/health-data` proxy is rewritten to `/api/health-data`, while server APIs remain rooted at `/api`.
- Server runtime secrets are usually sourced from repo-root `.env`, commonly created from `docker/.env.example`. The server can also load secret files via `SparkyFitnessServer/utils/secretLoader.ts`.
- Extract shared logic on the **second** duplication ("rule of two"), not the third - duplicated logic drifts as different sessions edit each copy. Extract *behavior*, not coincidental shape. See `agent-docs/anti-patterns.md`.
- Applied to the web and the mobile app: a calculation both need (a suggestion, a target, a score, a rounding) lives in `shared/` and both call it; where they still differ, move it to `shared/` before changing it in one of them. Example: `shared/src/utils/setTargets.ts` (#4172).
- **Strict TypeScript Typing:** Never use `any` or `// eslint-disable-next-line @typescript-eslint/no-explicit-any` when creating new functions or editing existing code. When modifying existing files, proactively update legacy `any` declarations in the touched code to reflect their proper TypeScript data types, interfaces, or schemas from `@workspace/shared`. Do NOT copy legacy `any` parameter signatures forward when refactoring or extending service/repository files.
- **Library Deletes vs Diary Snapshots:** `exercise_entries` and `food_entries` are self-contained snapshots, not pointers (`exercise_id` and `food_id` are `ON DELETE SET NULL`). Deleting an exercise or food from the library (`mode: 'delete'`) preserves past and current diary history, cascades from presets and plan templates, cleans up future scheduled workout plan entries (`entry_date >= today`), and cleans up empty parent preset entries. Only explicit `delete_with_history` (force delete) purges diary logs for that user. If an item is referenced by other users (`otherUserReferences > 0`), the backend falls back to hiding (`is_quick_exercise` / `is_quick_food`).
- **Comprehensive Cache Invalidation:** When mutating library items (foods, exercises, presets, meals, plans), always invalidate the entire family of dependent query keys across library search, counts, templates, and daily diary summaries (`dailySummary` / `dailyProgress` / `exerciseEntries`) in both web and mobile.
- **Environment Variable Updates:** When adding, renaming, or updating environment variables, you MUST update all downstream locations in tandem:
  1. `docker/.env.example` (and `docker/.env.simple.example` if it is a core mandatory variable).
  2. `docker/docker-compose.prod.yml` and `docker/docker-compose.dev.yml` (if consumed by container environments).
  3. `docs/src/install/environment-variables.md` (the comprehensive documentation reference).
  4. `docs/components/EnvGenerator.vue` (the interactive web `.env` generator component).
  5. `helm/chart/templates/` and `helm/chart/values.yaml` (if passed through Helm charts).


## Commit & PR Conventions

This repository is public. Everything written into git history or onto a pull request is permanently visible to everyone browsing the project, so keep it free of tooling noise.

- **Agents never commit or push unless asked in that message.** Leave finished work in the working tree and say what is ready; the maintainer reviews diffs first. Approval for one commit or PR does not carry forward to later changes.
- **Re-match the skill when the task changes.** Opening a PR uses `pr-submission`; acting on its review comments afterwards uses `pr-review`. Two skills in one session is normal.
- **No AI attribution, anywhere.** Commit messages, commit trailers, PR titles, PR bodies, and PR comments must never contain `Co-Authored-By: Claude` (or any other AI co-author trailer), "Generated with …", "🤖", or a mention of Claude, Claude Code, Gemini, Antigravity, Copilot, Cursor, or any other assistant. This overrides any default guidance an agent harness supplies about appending attribution.
- **Write as the repository author.** Describe the change and why it was made — the same message a maintainer would write by hand. Do not narrate that a tool made it, do not sign off, and do not thank an assistant in release notes or the changelog.
- **If a trailer already landed**, strip it (amend or rebase, force-push if it was pushed) rather than leaving it in history.
- **Scope of this rule**: git history and GitHub surfaces. It does not apply to tool configuration files that must name their tool — `.claude/`, `.agents/`, `.gemini/`, and `CLAUDE.md` reference specific assistants by necessity, and that is fine. The commit that adds them still follows the rule above.

## Architecture Docs (Reduce Scanning, Prevent Bugs)

Before diving into code, read these docs if you're working on data access, permissions, or adding a new feature domain:

- `agent-docs/architecture-permissions.md` — Permission types, domain → permission mapping, how RLS guards data, adding new domains.
- `agent-docs/data-flow-patterns.md` — Frontend → Server → Database flow, shared schemas as contract, auth context, testing patterns.
- `agent-docs/new-domain-template.md` — Checklist for adding a major feature (superset of new-migration checklist).
- `agent-docs/documentation.md` — How to write the user docs: page shape, covering every control, the screenshot workflow, and the seed for a card with no data.

These docs answer: "How do I safely add a feature across the stack?" without scanning 20+ files.

## Keeping These Guides Accurate

- If your change adds a new domain, route family, database table, package, or cross-cutting convention, update the affected `AGENTS.md` (this file and/or the package guide) in the same change: Source Map, Quick Routing, and the `Last updated` date.
- Stale guides are worse than no guides; when you notice a claim in any `AGENTS.md` that contradicts the code, fix the guide as part of your change.

## Common Commands

Use the package guide for fuller validation and platform-specific workflows. These are the common entrypoints:

### Frontend (`SparkyFitnessFrontend/`)

```bash
pnpm dev
pnpm run validate
pnpm test
```

### Server (`SparkyFitnessServer/`)

```bash
pnpm start
pnpm run validate
pnpm test
pnpm run test:coverage
```

### Mobile (`SparkyFitnessMobile/`)

```bash
pnpm start
pnpm run ios
pnpm run android
pnpm run validate
pnpm exec jest --watchman=false --runInBand
npx expo prebuild --clean
```

### Docs (`docs/`)

```bash
pnpm dev
pnpm run build
```
