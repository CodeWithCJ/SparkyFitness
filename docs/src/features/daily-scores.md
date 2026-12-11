# Daily Scores: Recovery, Strain and Sleep

The Diary (web) and the Dashboard (mobile) show three rings for the day, each from 0 to 100 and each measured against **your own history**, not an age table:

| Ring         | What it answers                         | Needs                                                            |
| ------------ | --------------------------------------- | ---------------------------------------------------------------- |
| **Recovery** | How recovered do you look this morning? | A watch or ring that records HRV or resting heart rate overnight |
| **Strain**   | How much did the day ask of your body?  | Workouts and/or heart rate recorded during the day               |
| **Sleep**    | How well did you sleep last night?      | A sleep record from any source                                   |

Tap **What moved them** (web: the button on the card) for a breakdown. Nothing here is a medical measurement. A normal score does not rule out illness, and a low one does not diagnose anything. If how you feel disagrees with a score, go by how you feel.

Every formula and constant is published below. Vendors such as WHOOP, Oura, Garmin and Apple do not publish theirs.

## Recovery

Recovery is the readiness score (also on the Reports exercise page and the Dashboard training-load card). It is **not** shown without a watch or ring: with no overnight HRV or resting heart rate there is no score, and the card says so.

| Part                      | Weight | How it is judged                                                                              |
| ------------------------- | ------ | --------------------------------------------------------------------------------------------- |
| HRV                       | 45%    | The last 7 nights' average (at least 3 nights) against your usual range                       |
| Resting heart rate        | 30%    | The last 7 nights' average against your usual range                                           |
| Recent sleep vs your need | 25%    | Average sleep of the last 7 days against your daily sleep need                                |
| Training form             | 0%     | Shown for context only. It is not scored, because HRV and sleep already carry the same signal |

- **Your usual range** is the median of the 60 nights before the last 7, plus or minus half a standard deviation (the "smallest worthwhile change" used in HRV-guided training research). HRV is judged on its natural log. A measure scores 100 inside the range or on the good side of it, and falls linearly to 0 at 2 standard deviations on the bad side.
- HRV and resting heart rate each need at least 3 of the last 7 nights. HRV is compared only with readings from the **same source**, because Apple Health reports SDNN and Health Connect, Garmin and Oura report RMSSD. Changing device restarts the usual range.
- **Learning:** a measure shows "Learning" until it has 14 baseline nights, and is not shown under 5.
- HRV **above** your usual, or resting heart rate **below** it, is never penalised. HRV up, resting heart rate down and heavy training at the same time sets an **overreaching** note, so a high score is not read as an all-clear.
- **Caps (at 69):** the score is also held at 69 or below when the HRV or resting heart rate part is below 40. **Warnings** (never weighted, they only cap the score): respiration more than 2 standard deviations (and at least 1 breath per minute) above your usual last night, or skin temperature more than 2 standard deviations (and at least 0.3 °C) above it **two nights running**. A warning is not a diagnosis.
- Levels: 70 and above is high, 45 to 69 moderate, below 45 low.

## Strain

```
raw load  = workout load + all-day heart rate load (zone 2 and above, outside workouts, at most 15% of your anchor)
strain    = 100 × ln(1 + 4 × raw load / anchor) / ln(1 + 4), at most 100
```

- **Workout load** is the Edwards method: minutes in each heart-rate zone times the zone number (1 to 5), using your own zones (Settings, Heart Rate Zones). A workout with no heart rate counts as moderate.
- **Lifting** is counted from the logged sets when there is no heart rate, or when the sets give a higher load than the heart rate does (lifting keeps heart rate low between sets): session RPE × minutes × 0.5. Session RPE is the mean effort of the working sets (warm-ups are skipped). A set's effort is `10 − RIR`, else its RPE. A working set with neither counts as **RPE 8**, and the breakdown says when that happened. The 0.5 factor puts RPE (1 to 10) on the same scale as Edwards zones (1 to 5); it is an app convention, not a published constant.
- **All-day heart rate** outside workouts counts only in zone 2 and above, from the provider with the most readings that day. Heart rate inside a workout window is left out (the workout already counts it). This part has no validation behind it beyond vendor practice, so it is shown on its own line.
- The **anchor** is your own 95th-percentile day over the last 90 days (workouts and lifting, not all-day heart rate), never below 100. With fewer than 14 days of history a default of 250 is used and the ring says it is still learning.
- The curve depends only on how the day compares with your anchor: a day at a quarter of your hardest scores about 43, half about 68, your hardest 100. Gains get harder toward the top, but an ordinary day is not read as "hard".
- **All-day heart rate adds at most 15% of your anchor**, because your anchor is built from workout days. A day of walking can raise Strain a little, never to a hard day on its own.
- A lifting entry counts as at most 600 minutes (a forgotten stop), as other workouts do.
- **A watch workout and a logged lifting session for the same time** (linked with "calories" linking, on the same day) count once, as one session: the watch's minutes and heart rate zones against the logged sets, and the higher of the two counts. A synced workout stored as several entries (Garmin saves a strength workout as one per exercise) is added up first, and if it carries sets of its own, the larger set load is kept, never both added. A linked watch workout with no logged lifting sets on its day counts by its heart rate as before.
- Wording bands: under 10 rest, 10 to 39 light, 40 to 69 moderate, 70 to 89 hard, 90 and above very hard. They describe the day, never set a target.

### Training load: this week against your usual

The Training Load card compares this week with your 4-week average. The ratio is descriptive only: its link to injury is disputed in the research, so the card never says "danger", and no colour warns. Lifting sessions without heart rate now count by their sets, not as a flat 2 points a minute.

## Sleep

Sparky works out its own sleep score for **every** night from **every** source, the same way, and stores it with the night (`sleep_entries.sparky_sleep_score`). A device's own score (Oura, Polar, Withings, Garmin, ZeppBridge) is kept separately in `sleep_score`.

**Which number you see:** the score your own device or provider reported, when it reported one. Sparky's score is shown in its place only for a night the source did not score (Apple Health, which does not share Apple's Sleep Score with other apps, Health Connect and manual entries). The screen always says whose number it is ("Oura", "Sparky score"), and when both exist the other is shown beside it. This applies to the Sleep Report, the Check-In tab, mobile sleep screens, the Daily Scores ring, Compare, coaches, Home Assistant and the AI. Averages and trends in Compare and the coaches use that same number per night, so a person who changes devices, or has some nights the source did not score, sees a series that mixes the two. The parts table below always explains Sparky's own score.

| Part             | Weight | How it is scored                                                                                                                                                                                                                                                   |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Time asleep      | 45     | Time asleep against your sleep need: full at 100% or more, 0 at 50% or less. Long sleep is never penalised                                                                                                                                                         |
| Regular schedule | 25     | Spread (circular standard deviation) of mid-sleep over this night and the previous 7: full at 30 min or less, 0 at 90 min or more. Needs 3 earlier nights                                                                                                          |
| Interruptions    | 20     | Awake time after falling asleep (20 min free, then 1.5 points a minute) and awakenings (2 free, then 7 each). Falls back to efficiency (asleep ÷ in bed, full at 90%, 0 at 70%) when the source gives no awake data (0 minutes and 0 awakenings counts as no data) |
| Deep and REM     | 10     | Deep share of sleep 10 to 25% and REM share 15 to 30% score full; 6 points lost per percentage point outside. Only from sources that report real stages                                                                                                            |

- A part with no data drops out and the rest are rescaled, so a source without stages is not marked down for it.
- The **need** is your Sleep Science baseline need, floored at 7 hours (default 8.25 h before one is learned). Recovery's own sleep part compares recent sleep with the day's adjusted need (which adds strain and debt) and has no 7-hour floor, so the two can weigh the same night slightly differently.
- Wearables measure deep and REM stages poorly against a sleep lab, which is why stages weigh the least.
- A night is scored when it is saved, using the nights before it as they were then. The breakdown is worked out again when you open it, so it shows the nights as they are now; if an earlier night changed since, the number beside the breakdown is the fresh one. A scheduled job, `sleep-score-backfill`, scores nights saved before this feature, a batch at a time, oldest first.
- **One-time change:** when this release is first applied, scores that earlier versions stored in `sleep_score` for sources that never reported a score (Apple Health, Health Connect, manual, Fitbit's and Google Health's efficiency, Garmin's overwritten value) are cleared; device scores from Oura, Polar, Withings and ZeppBridge are kept, with their `0` placeholders turned into "no score". Garmin's own score is stored again from its next sync of a given night; older Garmin nights keep only Sparky's score, since their real score was never kept.

## API and AI

- `GET /api/reports/daily-scores?date=YYYY-MM-DD` (needs the `reports` permission, `userId` for a family member) returns the three scores, each with a `status` of `ok`, `learning` or `noData`, and the parts behind them.
- The AI assistant and MCP clients get the same numbers through `sparky_get_sleep_science` with action `daily_scores` (read-only).

## What it is not

- Not a diagnosis, and not an injury or illness predictor.
- Not comparable across people: each score is relative to the person's own recent history.
- Not available without data: no watch or ring means no Recovery, no workouts or heart rate means no Strain, and the card says so instead of showing a zero.

## Upgrading

- **Run the server once:** restarting the server applies the migration, which adds `sparky_sleep_score` and, one time only, clears the older computed values from `sleep_score` for sources other than Oura, Polar, Withings and ZeppBridge. Nights saved before the update get their Sparky score from the `sleep-score-backfill` job, about 200 a batch every 10 minutes, oldest first.
- **Scheduled jobs turned off:** with `SPARKY_FITNESS_DISABLE_SCHEDULED_JOBS=true` that job never runs, so older Apple Health, Health Connect, Fitbit, Google Health, manual and Garmin nights stay without a score in reports, Compare and the coaches (the Daily Scores ring still works out the day you open). Run the job on one instance, or leave scheduled jobs on.
- **Older apps:** a mobile app or a cached web page from before this update reads only `sleep_score`, so it shows no score for nights the source did not score until it is updated.
- **Recovery changes for everyone:** it now needs overnight HRV or resting heart rate (sleep alone no longer gives a score) and training form is no longer scored. Training load, Fitness/Fatigue, Compare and the sleep need count lifting by its sets, so earlier numbers shift for people who lift.
