# Reports

![The Reports page](/screenshots/reports/reports.png)

**Reports** turns what you log into charts and tables for any date range, and you can export the numbers.

It covers your food diary, water, alcohol, exercise, body measurements, fasting, oral care, medications, symptoms, heart rate, sleep and stress, plus the metrics synced from your watch or phone. On the web it sits in the top bar, between **Immunizations** and **Foods**.

## Start here

1. Open **Reports** in the top bar.
2. Set the dates with the date picker on the right. **Quick select** offers 7 days up to 5 years.
3. Pick a pill, such as **Nutrients** or **Exercise Progress**.

The page draws that report for the dates you chose. Every chart has a tooltip, and the tables offer a CSV download.

If it does not work, a chart stays empty. Then check that the range covers a day with data, and that the feature is still on in **Settings → Features**. A pill for a feature that is off leaves the row.

## Which days count in nutrition averages?

The charts keep all days visible. Averages use earlier calendar days with food logs. Today's entries start counting after local midnight. If no day qualifies, the average is blank. On mobile, lighter calorie bars show the days left out.

In **Reports → Nutrition → Review days and tracking filter** on mobile, or **Reports → Nutrients** on the web, choose Off (the default), 25%, 50% or 75%. This skips days logged below that share of their own calorie budget. It estimates how much you tracked. A day without a goal skips the percentage check. The threshold is saved on the phone or in the browser.

The filter applies to nutrition averages and their period comparisons. The separate question-driven **Compare** report uses its own day selection.

On mobile, open a past day in the review list to mark it **Complete** or **Incomplete**, or choose **Automatic** to clear the override. On the web use the Food status in the diary. These decisions are saved on your server and take priority over the percentage. They cannot add an empty or unfinished day. Earlier servers without daily status use positive recorded calories to identify logged days.

## Mobile app
The Android and iOS apps display health trends for your steps, weight, sleep, and hydration. These trends appear at the bottom of the Dashboard screen for 7-, 30-, and 90-day periods.

## Web interface
The below reports are available when using SparkyFitness in a web browser.

| Report view | Information provided | Typical data source |
|-------------|----------------------|---------------------|
| **[Nutrients](#nutrients)** | Nutrition insights from food, water and alcohol intake | [Food diary](/features/diary/meals), [water intake](/features/diary/water-intake), alcohol intake |
| **[Measurements](#measurements)** | Body measurements, including metrics from synced health platforms | [Measurements](/features/measurements), health sync |
| **[Fasting](#fasting)** | Insights on intermittent fasting sessions | Logged fasting sessions |
| **[Exercise Progress](#exercise-progress)** | Strength, resistance and cardio workouts | [Exercise entries](/features/diary/exercise) |
| **[Sleep](#sleep)** | Sleep insights | Wearable / health sync |
| **[Stress](#stress)** | Stress and mood trends | Wearable / health sync |
| **[Medications](#medications)** | Medication adherence, symptoms, and reporting for your health professionals | Medication and symptom logs |
| **[Heart Rate Analytics](#heart-rate-analytics)** | Resting heart rate, the 24-hour curve and time in zone per workout | Heart rate from your watch or strap |
| **[Symptoms](#symptoms)** | Symptom days, episodes and what came before them | [Symptom tracking](/features/symptom-tracking) |
| **[Oral care](#oral-care)** | Brushing against your goal, streaks and time | [Oral care](/features/oral-care) sessions |
| **[Table View](#table-view)** | Raw food diary, exercise, body measurement, and custom measurement data, ready for export | Food diary, exercise entries, body measurements (including synced metrics), and custom measurement categories |
| **[Compare](#compare)** | Whether one thing goes with another, such as sleep and energy | Everything you log |
| **[Doctor report](#doctor-report)** | A printable summary of blood pressure and medications for a visit | Blood pressure readings and logged doses |

> [!TIP]
> Reports always show information from the **active profile**. If someone has given you **view reports** access in [Family & Friends Sharing](/features/family-friends-sharing), you can view their reports by selecting their profile from the top right corner.

Use **Quick select** in the date picker to choose a range from the last 7 days through 5 years.  
The 2, 3, and 5-year options use calendar years ending today.  
Date chart tooltips include the year.  
Thin red vertical markers show where a new year begins, with year labels where space permits.  
Oral Care reports retain their 366-day limit and show a notice when a longer range is selected.

- - -

### Nutrients

The **Nutrients** page shows information over the selected range:

- **Weekly alcohol summary:** your alcohol intake for the 7-day week containing your range's end date (aligned to your preferred first day of the week), handy for monitoring alcohol intake.
- **Hydration trend:** your daily [Water Intake](/features/diary/water-intake) across the range, with the daily average.
- **Period nutrition summary:** your totals for the whole range, compared against your [goals](/features/goals), including your overall cumulative balance. Select a measure from the drop-down box, or combine multiple.
- **Nutrient charts:** a grid of charts tracking individual nutrients (protein, carbs, fat, and any custom nutrients you use) across the range. Hover over the charts to see how you performed against your goals for the day.

The nutrient columns and charts you see here are controlled by [Settings → Nutrient Display Settings](/features/settings/nutrient-display-settings), and the nutrients of your supplements are included in these totals, so your numbers reflect everything you actually consume.

![The Nutrients report: weekly alcohol, hydration and the nutrient charts](/screenshots/reports/nutrients.png)

- - -

### Measurements

The **Measurements** tab shows your body measurements and synced health metrics, each in its own chart widget:

- **Body measurements:** all measurements including your weight, height and BMR are shown as a trend chart.
- **Derived indices:** BMI, waist-to-height, waist-to-hip, Relative Fat Mass and a body fat estimate can each have a chart. They start hidden; turn them on with **Customize layout**. The body fat chart is named after the formula it uses (Navy or BMI) and is separate from your recorded **Body Fat %**. A day appears only when its own measurements were logged; height alone carries over from earlier days, or from the first height in the range when no earlier one exists.
- **Your custom measurement categories:** every category you create in [Measurements](/features/measurements) also has a trend chart.
- **Health sync metrics:** information provided by your health sync provider (e.g. Google Health, Apple Health, etc.) is also reported. This includes steps, distance, heart rate, blood pressure, etc.

- **Expenditure:** how your estimated daily calorie burn has moved over time, drawn from your own food and weight logs (see [Adaptive TDEE](/features/settings/calculation-settings)). It reads the same estimate your calorie target uses, so nothing is stored for it and it redraws if you fix an old log. Toggle your average intake, your calorie target and your weight trend on top of it. Days where the app had too little evidence to learn from are drawn as a separate dashed grey line (a formula guess from your profile, not a measurement), and the status of each stretch (learning, carried forward without a recent weigh-in, fading back toward the formula) is marked on the chart. Ranges beyond about six months are sampled weekly. Formula baselines use your latest profile weight and height, even for older dates, so early months may sit a little off if your weight has changed a lot. The estimate may sit at most 500 kcal from that formula figure; when the newest day is held at that limit the chart says so and which way your logs point, which usually means the activity level in your profile is worth checking. The energy axis always spans at least 200 kcal, so a nearly flat estimate does not look like a sharp change.
- **Weight trend:** the dashed trend line is a 7-day average by default. In **Settings → Preferences → Weight trend smoothing** you can switch to an **exponential** average, which reacts sooner to a new weigh-in and copes better with skipped days, and pick its strength. This changes charts only; calorie targets keep their own calculation.

The grid is **resizable**: drag widgets to rearrange or resize them, and your layout is saved, so the tab looks the same way next time you visit.

![The Measurements report: one chart per measure, in a grid you can rearrange](/screenshots/reports/measurements.png)

- - -

### Heart Rate Analytics

The **Heart Rate Analytics** tab shows the heart rate your watch or strap recorded. The pills at the top pick the window: **24H**, **3D**, **7D** or **All**, and the arrows step one day back or forward.

![The Heart Rate report](/screenshots/reports/heart-rate-analytics.png)

- **24-hour timeline:** the heart rate for one day. Click a day on the resting trend to move the timeline to that day.
- **Resting Heart Rate Trend:** your daily baseline heart rate over the range, with the number of days it covers.
- **Exercise & Workout Heart Rate:** one card per session, with the cardiovascular response, the active zone minutes and the intensity distribution. Use **Filter** to look at one workout.

The zones are the five zones from [Heart Rate Zones](/features/exercises/heart-rate-zones). A workout whose own device reported zones keeps those, so the chart matches your watch.

### Fasting

The **Fasting** tab turns your logged fasting sessions into a consistency report over the selected range:

- **Summary cards:** **Total Fasts**, **Total Hours**, **Avg Duration (hrs)**, and **Longest Fast (hrs)** for the range.
- **Daily Fasting Duration:** a bar chart of the hours fasted per day.
- **Fasting Zones:** a pie chart showing how your fasts are distributed across duration zones.
- **Fasting History:** a table of every fast in the range with **Start Date**, **End Date**, **Duration**, and **Protocol**. A fast in progress shows **Ongoing**, and fasts without a named protocol show **Custom**.
- **Fasting Heatmap (Last 90 Days):** a GitHub-style grid where each square is a day and the shade of green grows with the hours fasted (under 12h, 12–16h, 16–20h, and 20h+). This is the one report that always shows the last 90 days, regardless of your selected range.
- **Fasting Trends:** a line chart of the 3-day moving average of daily fasting hours, which smooths out single-day noise so you can see the real trend.

![The Fasting report: the four summary cards and the daily hours](/screenshots/reports/fasting.png)

While Fasting is turned off on the website (**Settings → Features**), the **Fasting** button leaves Reports and a link to this report offers to turn it back on. Someone viewing your reports from their own account still sees it, as their permissions allow. In the mobile app, the fasting report is the **Report** tab of the Fasting screen; while Fasting is off in the app, that screen offers to turn it back on instead.

- - -

### Exercise Progress

The **Exercise Progress** tab analyzes your [exercise entries](/features/diary/exercise) over the range. The **view switcher** at the top lets you see **All Workouts**, **Strength & Resistance** only, or **Cardio & GPS** only, and the **Group by** selector aggregates data by day, week, month, or year.

The **All Workouts** view brings everything together: the **Exercise Volume & Interval Totals** chart, snapshot charts (**Muscle Heat Map**, **Muscle Group Recovery**, **Exercise Variety Score**, and **Training Volume by Muscle Group**), and the same analysis charts as the Strength & Resistance view. **Muscle Group Recovery** labels each muscle fresh, recovering or tired for today: see [Muscle recovery](/features/exercises/adaptive-coaching#muscle-recovery).

**Strength & Resistance** charts include:

- **Key stats:** a summary of the headline numbers for the range.
- **Volume Trend:** total training volume over time.
- **Max Weight Trend:** how your top weights progress.
- **Estimated 1RM Trend:** your estimated one-rep max over time, from sets of 12 reps or fewer.
- **Best Set by Rep Range** and **Reps vs Weight:** how your strongest sets shift across rep ranges.
- **Set Performance Analysis** and **Time Under Tension Trend:** per-set intensity metrics.
- **PR Progression** and **Personal Records:** your bests and how they've evolved.
- **Workout Heatmap:** a consistency grid of your workout days.

A **More analysis** button expands the full set of advanced charts, and **filters** for equipment, muscle group, or a specific exercise apply across the dashboard — so you can watch a single lift's progression in isolation.

**Cardio & GPS** shows the activity sessions synced from your phone or watch: pace, cadence, heart rate (including heart-rate zones when your provider reports them), elevation, per-session stats, a lap-by-lap table, and a map of your route.

![The Exercise Progress report](/screenshots/reports/exercise-progress.png)

- - -

### Sleep

![The Sleep report](/screenshots/reports/sleep.png)

The **Sleep** tab requires sleep data from your wearable or health sync — see [External Providers](/features/settings/external-providers), [Google Health](/features/settings/google-health), [COROS](/features/settings/coros), or [Polar](/features/settings/polar). If no sleep data falls in your selected range, the tab says so instead of showing empty charts.

When data is available you get:

- **Sleep charts:** sleep stage breakdown (hypnogram), heart rate during sleep, respiration rate, blood oxygen (SpO2), and HRV across the range.
- **Sleep History & Analytics:** a table of every night in the range, with bedtime, wake time, duration, time asleep, sleep score, efficiency, sleep debt, awake periods, data source, and a plain-language insight for the night (**Good Sleep**, **Needs Improvement**, or **High Debt**).
- **Restlessness:** nights synced from Google Health show the short restless moments in their own row of the hypnogram, with their total time. They happen during the other stages, so they do not change your sleep totals. Sync an older night again to see them.
- **Sleep without stages is shown as Asleep (unspecified).** When a source says you slept but not in which stage (a phone's sleep estimate, an older band, Health Connect's "sleeping" or Apple Health's unspecified sleep), that time counts toward time asleep and appears as **Asleep (unspecified)** in a grey row of the hypnogram, never as light sleep. Nights recorded before this change keep the stages they were saved with.
- **The same night from two sources counts once.** If two sources record one night (for example Google Health and Health Connect both carrying a Fitbit night, or two watches), the report, the charts, sleep debt, Compare, custom reports, the coaches, the sleep score and the mobile app's sleep screens use the more detailed record: the one with sleep stages, then the one with more measures such as HRV or resting heart rate. A record that covers only part of the night never replaces the whole night, and in the report a nap from another source that doesn't overlap the night still adds to the day.
- **Export to CSV:** a button next to the table downloads the full history for your own analysis.

- - -

### Stress

![The Stress report](/screenshots/reports/stress.png)

The **Stress** tab covers the two stress-related signals the app can track:

- **Raw stress:** the stress levels your wearable reports over the range. If your device doesn't report stress data, the chart shows *No raw stress data available.*
- **Daily mood:** a zoomable chart of the mood you log each day, so you can see how it moves across weeks.

- - -

### Medications

![The Medications report](/screenshots/reports/medications.png)

The **Medications** tab (*Medications Report* — "Analyze dose correlations, side effects, and adherence trends") is built for people managing a medication regimen, with particular depth for GLP-1 therapy:

- **Summary cards:** **Average Adherence %** (the percentage of scheduled doses logged as taken), **GLP-1 Injections** (active GLP-1 injection doses in the range), and **Reported Side-Effects** (the number of unique symptoms, built-in or custom, logged in the range).
- **Charts:** use the **Customize Charts** button to toggle exactly which of these are shown:
  - *Nausea Severity vs. GLP-1 Medication Dose* — your daily peak nausea (0–10) overlaid on your dose in mg.
  - *Weight Trend vs. Target Weight* — daily weight against a target-weight line, in your preferred weight unit.
  - *Daily Adherence Trend (%)* — dose-taking consistency per day.
  - *GLP-1 Daily Check-In Trends* — hunger, food noise, fullness, and energy levels (0–10) tracked alongside your dose.
  - *Medication Log* — your medications, entries, injections, and symptom entries within the range.
- **Symptom & side-effect correlations:** four descriptive correlation cards, each with a strength badge, a confidence score, and a plain-language takeaway:
  - *Hydration vs. Constipation* — e.g., a negative correlation reads: "Strong Hydration Benefit: Higher water intake correlates with lower constipation severity."
  - *Protein Intake vs. Nausea* — whether nausea follows your protein intake up or down.
  - *Sleep Duration vs. Fatigue* — whether more sleep is associated with less fatigue.
  - *GLP-1 Dose vs. Nausea Severity* — whether your doses are tracking with your nausea.

  The page is explicit that these correlations are "purely descriptive calculations over the chosen date range and do not imply clinical causality."

- **Sharing with your prescriber:** the **Prescriber-Ready Data Export** card offers a **Print / Save PDF Report** button that produces a clean PDF summary you can hand to your doctor, plus a **Download CSV Data** button for the raw numbers.

While Medications is turned off on the website (**Settings → Features**), the **Medications** button leaves Reports, and a link to this report shows a notice that offers to turn Medications back on instead. Your **Customize Charts** choices are kept. Someone viewing your reports from their own account still sees it, as their permissions allow.

The parts built from your symptom logs (**Reported Side-Effects**, the nausea chart, the symptom & side-effect correlations, the severity columns of the CSV, the *Symptoms* column of the *Medication Log* and the symptoms in the printed report) leave this report once you have turned Symptoms off on the website (**Settings → Features**); your **Customize Charts** choices for them are kept. Someone viewing your reports from their own account still sees them, as their permissions allow.

- - -

### Symptoms

The **Symptoms** tab reads the episodes you logged in [Symptom Tracking](/features/symptom-tracking). Pick one symptom with the **Symptom** menu, or keep **All symptoms**.

![The Symptoms report](/screenshots/reports/symptoms.png)

| Part | What it shows |
| --- | --- |
| Cards | **Symptom days**, **Episodes**, **Symptom-free days**, **Average episode** and **Days with medication** for the range |
| Recent episodes | Each episode beside what your diary holds around it: started, where, duration, peak, relief, triggers, water, sleep and food. **Last 5**, **10** or **20** |
| What came before | How many of the recent episodes followed short sleep, low water, alcohol, caffeine or the menstrual phase. It says what happened, not what caused it |
| Time of day | When symptoms were logged or started |
| **Export CSV**, **Print for a doctor** | The rows as a file, or a clean page to hand to a clinician |

The menstrual-phase row leaves the list while cycle tracking is off in **Settings → Features**.

While Symptoms is turned off on the website (**Settings → Features**), the **Symptoms** button leaves Reports and a link to this report offers to turn it back on. Someone viewing your reports from their own account still sees it, as their permissions allow.

### Oral care

![The Oral Care report](/screenshots/reports/oral-care.png)

The **Oral care** tab shows, for the chosen range, the days you met your brushing goal, your streaks, brushes and minutes per day against your goal, and how often you flossed or logged other care. See [Oral Care](/features/oral-care#reports).

While Oral care is turned off on the website (**Settings → Features**), the **Oral care** button leaves Reports and a link to this report offers to turn it back on. Someone viewing your reports from their own account still sees it, as their permissions allow. The mobile app's Reports list and **Customize Reports** leave it out while Oral care is off in the app.


- - -

### Custom

![A custom report built from a formula](/screenshots/reports/custom.png)

The **Custom** tab (web only) lets you build your own chart instead of waiting for one to be added. The mobile app shows the reports you saved here under **Reports → Custom charts**: pick a report and a range to see its chart and summary. Tap **New report** (or **Edit** on a chart) to create, change or delete a report in the app: give it a name, choose whether values are grouped by day, week or month, and add up to six metrics, measurements of your own or formulas, each with its own axis, chart type, colour, smoothing and optional trend line. Under **Mark medication changes**, switch on the medications to mark. Tab placements and templates are set on the website; editing a report in the app keeps them as they were. Turn on **Show on Dashboard** for a chart (up to three) to add it to the Health Trends on your Dashboard; it follows the 7, 30 or 90 day choice there. To manage pins, go to **Settings → App Settings → Dashboard → Dashboard pages** and tap the page with the **Health Trends** card. Select the card, tap **Health Trends**, then use the switches under **Custom charts** to pin or unpin them. The up and down buttons set their order. Pins stay on that phone.

- **Pick up to six series.** Each is either a tracked metric or a **formula** over them, for example `calories / steps` or `protein * 4 / calories * 100`. The metrics are the ones [Compare](#compare) uses, **blood pressure** among them (top and bottom numbers and the **cuff's pulse**, the day's average of manual and synced readings), plus:
  - estimated **expenditure** and raw scale **weight**,
  - more food nutrients: **fibre, sugars, sodium, saturated fat, cholesterol, potassium, calcium, iron**,
  - **water drunk**, **body fat** and **waist** (as entered in Check-In, waist in cm),
  - **your measurements**: any [measurement category](/features/measurements) of your own that holds numbers, in the unit you gave it. A day, week or month shows the average of its entries. A category kept in pounds, stones, inches or feet is not offered, because entries made on the website and in the app are stored differently. A formula can use one once it is a series of the report.

  Metrics of a feature turned off in **Settings → Features** (fasting hours, blood pressure, medication doses and adherence, oral care, and symptom severity and episodes) leave the metric list while it is off; a saved report that already plots one keeps it.

  Estimated expenditure only includes days the app learned from your own weight and food (not the formula baseline), and over a range longer than about six months it has one value a week rather than one a day, so a formula that uses it has values only on those weeks. A nutrient on a day whose foods recorded none of it is left out, not drawn as zero, because a food with no data for a nutrient cannot be told apart from one that has none. A formula can name any of these metrics directly, such as `protein / weight`, whether or not it is also one of the report's series (start typing and matching fields are suggested, or use **Insert a metric** to browse them all), or the name of one of your series. A report can read up to 12 metrics.

- **Choose how it looks:** a line, smooth line, step line, bar, area or dots per series, the left or right axis, a colour, an optional smoothing (none, a moving average, an exponential average or a fitted curve; a point is one day, week or month, whichever you group by), an optional **straight trend line** fitted through the series (a dashed line, with the change per day, week or month in the summary), and whether to group days into **days, weeks or months**.
- **Mark medication changes.** Tick up to six medications and the chart draws a dashed line on the day each one started, changed dose or stopped, with a list of those days below the chart.
  - **Started** is the first dose you logged, or the start of its schedule if that is earlier.
  - **Changed** is a logged dose that differs from the one before it. Two 10 mg tablets replaced by one of 20 mg are the same dose, so they are not marked.
  - **Stopped** is the day its last schedule ended, or the last logged dose of a medication you turned off.
  - A change of tablet strength is marked only for doses logged after your server was updated to keep it; older doses do not say which strength they were.
  - A line shows what happened that day, not that the medication caused what the chart shows. The lines are not drawn while Medications is turned off in **Settings → Features**.

  ![A blood pressure report with two medications marked](/screenshots/reports/cards/custom-medication-marks.png)

  ![Choosing the medications to mark](/screenshots/reports/cards/custom-medication-picker.png)

  ![Choosing one of your own measurements](/screenshots/reports/cards/custom-own-measurement.png)

- **A summary under the chart** gives each series' latest value (its last day, week or month), average, lowest, highest and change from the first group to the last.
- **A week or month combines its days** like this: minutes and training volume add up; levels, food, body measurements and blood pressure are averaged over the days that have a value, so a week with three food days is the average of those three, not the total divided by seven.
- **Formulas are worked out per group.** A weekly ratio is computed from the week's totals (or averages for rate-style metrics), never by averaging seven daily ratios, so it is not skewed by days with little data. Formulas support `+ - * / ^`, parentheses and `abs round floor ceil sqrt ln exp pow min max`, and are evaluated in your browser only; they are never run on the server.
- **Save it.** A saved report appears in the picker at the top of the tab and is private to you (up to 50). Start from a template, then edit or delete it.
- **Export** the chart's computed rows, or the underlying daily rows, as CSV.
- **Show it on the Diary.** Each saved report is also a card you can add to your [Diary](/features/diary/#charts-from-your-reports) on the website.

- - -

### Compare

The **Compare** tab answers one question: does one thing go with another? Build the question with the menus, as in **Does** sleep **go with** energy, or pick one from **Try one of these**. Your last five questions stay under **Your recent questions**.

![The Compare report](/screenshots/reports/compare.png)

The answer is a plain sentence, a chart over time and a table of the days behind it, with a note on how sure the answer is. A question about something that is turned off leaves both lists while it is off, and comes back with the feature.

**What affects me** sits above the question. It checks the last 90 days of your own logs and lists up to five things that seem to go with better or worse time asleep, sleep score, overnight HRV, resting heart rate, mood or energy. It shows nothing rather than a weak finding, and these are links, not proof that one causes the other.

![The What affects me card with four findings and the quick log](/screenshots/reports/cards/what-affects-me.png)

| Control | What it does |
|---|---|
| A finding | Says what differed, with the days on each side. It opens the same question in Compare. |
| A routine finding | Opens the average on the days you did it and the days you didn't. |
| **needs … more days** | Shown when there is nothing to list: what the closest things still need before they can be checked. |
| **Quick log**: **Today** / **Yesterday** | Picks the day you are answering for. |
| **Yes** / **No** | Answers a routine due that day. A **No** counts as a day without it. |
| **Something to track** and **Track** | Adds a daily yes/no [routine](/features/check-in), such as *Sauna*. |
| **+ Late meal**, **+ Screen in bed**, **+ Nap** | Adds that routine in one tap. |
| **Back to What affects me** | Shown while a question is open. |

It checks your routines (the 10 you log most), caffeine, alcohol, protein, meditation, training load, workout minutes, steps and bedtime. A routine's due day counts as not done when you answered no, or logged any routine that day; other days are left out. Turned-off features are not checked, and cycle data never is. The quick log is shown only while Routines is on. The AI assistant answers pattern questions from these same findings.

To see what changed around a medication, open the timing menu and choose **Started, changed or stopped** under **Since a medication**:

![Blood pressure before and since a medication changed](/screenshots/reports/cards/compare-since-medication.png)

| Control | What it does |
| --- | --- |
| Medication menu | Picks one of your medications |
| The last menu | Picks what may have changed, such as blood pressure |
| Date buttons | One for each day the medication started, changed dose or stopped. Press one to compare around it |
| **Since** | Sets another start day yourself |
| **Line** | The value the chart counts days against |

Each side needs at least 14 days with a value over at least 28 days. If the days compared include another start, change or stop of that medication, the answer names it. The answer shows a change since that date, not that the medication caused it. The mobile app has the same question, and you can ask it in the [AI chat](/features/ai-assistant).

### Doctor report

![The doctor report, ready to print](/screenshots/reports/cards/doctor-report.png)

**Doctor report** at the top right of Reports (website only) makes a page to print for a visit or save as a PDF.

| Control | What it does |
| --- | --- |
| **30 days**, **90 days**, **180 days** | How far back the report goes, ending today |
| **Blood pressure** | The average of the latest seven days and of all days, morning and evening apart, the highest and lowest reading, and a chart |
| **Medications** | What you take now, and a numbered list of each start, dose change and stop. The same numbers mark the chart |
| **Before and after each change** | Average blood pressure before and after each of the latest eight changes |
| **Print or save as PDF** | Opens your browser's print window; choose **Save as PDF** there for a file |

![The two printed pages](/screenshots/reports/cards/doctor-report-printed.png)

The averages come first because one reading says little. The report prints that a difference after a change does not show the medication caused it. A dose you did not log is missing from the list. Sections of a feature turned off in **Settings → Features** are not offered, and people viewing your account do not see the button.

### Table View

![The Table View report: one table per kind of entry, with a CSV download](/screenshots/reports/table-view.png)

The **Table** tab gives you the raw data behind everything above:

- **Table switcher:** select between **All**, **Food Diary**, **Exercise Entries**, **Body Measurements**, and any **custom measurement category** you've created.
- **Filters:** the **Exercise Entries** table can be filtered by exercise name and by set type.
- **Rest:** in the **Exercise Entries** table, **Rest (s)** is the planned rest after a set and **Actual rest (s)** is the rest you took before starting the next one. It needs a recorded start: tap **Start** on the next set in the mobile app. Otherwise it shows a dash.
- **Download (CSV):** every table has a download button, so you can export your food diary, exercise entries, body measurements, or custom measurement data to use in a spreadsheet or any other tool. A cell that starts with a character a spreadsheet reads as a formula (`=`, `+`, `-` or `@`, among others) and is not a single number, such as a food name or a negative sleep debt, is written with an apostrophe in front, so it opens as text instead of running as a formula; some programs, such as LibreOffice, show that apostrophe. The Sleep download works the same way.
- **Raw Stress Data:** the Garmin stress series is a whole day of readings, so its table shows how many readings each stored series has (for example *Data series, 412 readings*, or *Data series* alone when none can be read) instead of printing them. A copy saved by an older version of the check-in, or a row logged by hand, is listed as its own row. The CSV download keeps the full series.


## Related pages

- [Meals & Food Diary](/features/diary/meals)
- [Exercise Diary](/features/diary/exercise)
- [Water Intake](/features/diary/water-intake)
- [Nutrition Summary](/features/diary/nutrition-summary)
- [Goals](/features/goals)
- [Measurements](/features/measurements)
- [Check-In](/features/check-in)
- [Family & Friends Sharing](/features/family-friends-sharing)
- [Settings → Nutrient Display Settings](/features/settings/nutrient-display-settings)
- [Settings → Preferences](/features/settings/preferences)
- [Settings → Calculation Settings](/features/settings/calculation-settings)
- [Settings → Developer & Integrations → Food & Exercise Data Providers](/features/settings/external-providers)

Next step: [Daily Scores](/features/daily-scores) to carry on from here.
