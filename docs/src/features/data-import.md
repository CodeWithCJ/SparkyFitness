# Importing your data

![The seven Data Import tools, each with an Import button](/screenshots/settings/data-import.png)

Bring history in from another app. Seven tools sit in **Settings → Data Import**, eight while cycle tracking is on, each a row with an **Import** button.

1. Open **Settings → Data Management** and find the **Data Import** section.
2. Press **Import** on the tool that matches your file.
3. Upload the file, or paste the text and press **Parse Text**.
4. Check the columns the importer matched, and fill any it asks for.
5. Fix cells in the preview, then press the import button.
6. A message says how many rows were written, and the rows appear on their own dates in the Diary or the library.

## If it does not work

If the import ends and nothing appears, the file's dates may be older than the day you are looking at: each row keeps the date in the file. If a required column has no match, assign it in the dialog that opens.

| Tool | What it takes |
| --- | --- |
| Food Database (CSV) | Your food list, with nutrients |
| Food Diary (CSV) | Past meals, by date and meal type |
| Check-in & Health Data (CSV) | Measurements, sleep, vitals, activity, water, mood |
| Exercise Database (CSV) | Your exercise list |
| Workout History (CSV) | Past workouts, sets, reps and weights |
| Workout Activities (FIT, GPX, TCX) | Recorded workouts from a watch or another app |
| C-CDA Health Records | Vitals, labs and vaccines from a patient record |
| Period History (Flo or CSV) | Periods, symptoms, moods and tests from Flo or a CSV. Shown only while cycle tracking is on |

The importers parse the file in your browser and let you map its columns to the fields they expect, so one importer serves many apps. They are one-time migration tools, which is why they sit in Settings and not on the daily screens.

## Common to all importers

- **Loading** — upload a CSV (**Upload CSV**, up to 25 MB), or paste the text and press **Parse Text**. **Download Template** gives a sample file with the right headers.
- **Format bar** — the delimiter, decimal separator and quote character are detected from the file and can each be changed.
- **Column mapping** — most columns are matched from the header row. Headers are normalised first, so case, underscores, spaces, punctuation and a unit in brackets are ignored: `Protein (g)` matches `Protein`. Common aliases are known: `Carbohydrates` → `carbs`, `Fiber` → `dietary_fiber`, `Sugar` → `sugars`, `Date` → `entry_date`. Matching is by name only, never by position or content, so a column it cannot match stays unmapped instead of being guessed. When a required column has no match, a dialog asks you to assign it.
- **Dates** — dates take ISO 8601. `YYYY-MM-DD` is the usual form, and a full date and time is accepted too. For most fields only the date is kept, and your time zone decides which day that is. A mood entry keeps its time.
- **Preview** — the parsed rows appear in an editable table where you fix cells, **Add Row** or **Clear Data** before you import. Workout History is the exception: its preview is read-only, so a wrong value means editing the file and importing again.

A column beyond the known set becomes a custom nutrient under its header name. The mapping dialogs list only standard fields, so a user-defined nutrient is never in one: rename its header to the nutrient name.

## Food Diary

Logs past meals by date and meal type, matching or creating foods as needed. It is the only importer that creates foods.

| Field | Required | Type | Notes |
| --- | --- | --- | --- |
| `date` | Yes | Date | The day the meal was logged |
| `meal_type` | Yes | Text | Matched against your meal types, ignoring case. A value that matches none stops the import with `Invalid meal type` |
| `meal_name` | No | Text | Groups rows into one meal |
| `food_name` | Yes* | Text | The food to match or create. *Not needed for meal totals |
| `brand` | No | Text | Improves matching |
| `quantity` | Yes* | Number | Amount in the unit. *Not needed for meal totals |
| `unit` | Yes* | Text | One of the known units (`g`, `kg`, `mg`, `oz`, `lb`, `ml`, `l`, `cup`, `tbsp`, `tsp`, `piece`, `slice`, `serving`, `can`, `bottle`, `packet`, `bag`, `bowl`, `plate`, `handful`, `scoop`, `bar`, `stick`, `whole`). An unknown unit is stored as it is |
| `calories`, `protein`, `carbs`, `fat`, `saturated_fat`, `polyunsaturated_fat`, `monounsaturated_fat`, `trans_fat`, `cholesterol`, `sodium`, `potassium`, `dietary_fiber`, `sugars`, `vitamin_a`, `vitamin_c`, `calcium`, `iron` | No | Number | Fill any subset you have |

### Meal grouping

Rows are grouped by `meal_name`:

- **No name** — the row logs as one food entry.
- **With a name** — rows sharing a date, a meal type and the name become one meal, each row a food inside it. A saved meal of that name is expanded; otherwise a new meal is made for that import.

### Meal totals

Some exports, MyFitnessPal above all, give one row per meal with nutrient totals and no food name, quantity or unit. When the importer sees that, it offers **Import as meal totals**, on by default. Each row then logs as one serving of a meal named after its type, with that row's totals. Turn it off to read those rows the normal way.

### Matching and overrides

**Match food names against** sets the scopes: My Items is always on, and **Family** and **Public** are optional. A row whose name matches a food in a ticked scope logs against that food; a name with no match becomes a new food from the row's nutrients. **Override existing food nutrition with imported values** rewrites your own matched food instead of only logging it, and it turns the other two scopes off.

> [!NOTE]
> **Importing the same file twice.** Single foods are de-duplicated by their content and position, so the same file does not double them, though a reordered or edited file can partly duplicate. Grouped meals are not checked at all: a second import copies the meal again. Import once, or clear the diary first.

## Workout History

Imports past workouts, sets, reps and weights, and creates any exercise or preset that is missing.

| Level | Field | Required | Type |
| --- | --- | --- | --- |
| Workout | `entry_date` | Yes | Date |
| Workout | `exercise_name` | Yes | Text |
| Workout | `exercise_force` | Yes | `pull`, `push` or `static` |
| Workout | `exercise_level` | Yes | `beginner`, `intermediate` or `expert` |
| Workout | `exercise_mechanic` | Yes | `isolation` or `compound` |
| Per set | `set_number` | No | Number |
| Per set | `reps` | No | Number |
| Per set | `weight` | No | Number |
| Per set | `duration_min` | No | Number, for timed sets |
| Per set | `rest_time_sec` | No | Seconds |

**Activity Field** and **Value** add a custom field to an entry. Weight is stored in your profile's weight unit without conversion, so convert the values first if the file uses another unit.

## Workout Activities

Takes recorded workouts as `.fit`, `.gpx` or `.tcx` files, up to 10 at a time and 10 MB each. There is no preview: press **Import** and a table shows what happened to each file.

| Status | Meaning |
| --- | --- |
| **Imported** | A new diary entry, with the route, heart rate, laps, cadence and power the file has |
| **Updated** | You imported this file before, so its entry was refreshed |
| **Skipped** | The workout is already in your diary, for example from a Garmin or Strava sync. **Import anyway** adds it as a second entry |
| **Failed** | The row says why |

A workout counts as already there when it starts within 3 minutes of another, lasts about as long and is not a different sport.

- **Calories**: GPX files never hold them, so they are estimated from the sport, the time and your weight. TCX and FIT files keep their own; a TCX without any is estimated too.
- **Heart rate zones**: a FIT file keeps the zones your watch stored. For GPX and TCX they are worked out from your own zones.
- **Sport**: a file that does not name its sport is saved as **Workout**.
- **A GPX with no times** is a planned route and not a workout, so it is not imported here. Import it under **Routes** in the mobile app.

## Check-in & Health Data

A category selector sets which columns are expected:

| Category | Fields |
| --- | --- |
| Body Measurements | `date` (required); `weight`, `weight_unit`, `body_fat`, `height`, `neck`, `waist`, `hips`, `length_unit` |
| Sleep | `date` (required); `bedtime`, `wake_time`, `duration_in_seconds`, `time_asleep_in_seconds`, `deep_sleep_seconds`, `light_sleep_seconds`, `rem_sleep_seconds`, `awake_sleep_seconds`, `sleep_score`, `stage_events`, `source` |
| Vitals & Custom | `date` (required); `type`, `value`, `unit`, `source`, `notes` |
| Daily Activity | `date` (required); `type`, `value`, `unit`, `source` |
| Hydration | `date` (required); `value`, `unit`, `source` |
| Mood | `date` (required); `mood_value`, `mood_tags`, `notes` |

Each category has its own template and its own list of accepted values.

## C-CDA health records

**Settings → Data Import → C-CDA Health Records** reads a patient record from a portal:

- It takes an uncompressed XML file, such as an Epic MyChart `DOC*.XML`, or a MyChart Lucy `.zip`.
- It reads vitals (blood pressure, heart rate, oxygen saturation, temperature, weight, height), lab results and immunizations, with the lot number, dose, site and who gave it when the record holds them.
- The preview lets you pick vitals, labs, immunizations or a mix. A feature you turned off in **Settings → Features** is left out.
- A vaccine already recorded with the same name on the same day, or dated in the future, is skipped.
- Two vitals on the same day keep their own timestamps.
- Labs are matched to the built-in markers.

The same import is on the Immunizations page as **From C-CDA**.

## Period History

Choose the JSON file Flo sends when you ask it for your data (**Profile → Help → Contact us**), or a CSV. Flo may send it as a password-protected ZIP: unzip it and choose the `.json` inside. Days after today are left out. The preview lists the days, periods, symptoms, moods and tests it found, what Flo logged that SparkyFitness does not track, and anything it could not read. **Download the CSV template** gives the CSV's columns: `date`, `flow`, `symptoms`, `moods`, `ovulation_test`, `pregnancy_test`, `intercourse`, `notes`, with several symptoms or moods split by `;`.

| Control | What it does |
| --- | --- |
| **File** | A Flo `.json` export or a `.csv`. A file that is neither says so |
| **Date format** | CSV only. Worked out from the file; change it if the preview shows the wrong days |
| **Delimiter** | CSV only. Under **Change** above the row preview |
| **Choose columns** | CSV only. Pairs your columns with the fields below |
| **Other columns** | CSV only. Columns with no field, such as a temperature. Each ticked one (all are, at first) goes into the day's note as `Temperature: 36.5`. A note already logged is kept as it is |
| **Keep these in each day's note** | On by default: what has no place in SparkyFitness, such as `Symptom: Abdominal pain`, is added to that day's note as `Flo: Symptom: Abdominal pain` |
| **Import N days** | Saves the days. Nothing already logged changes: a day's flow, note or sex keeps its value, and a symptom, mood or test already there is not added again, so importing the same file twice adds nothing |

### CSV files

Your headers don't need to match these names. Common ones are recognised, and **Choose columns** lets you pair any of the others yourself; it opens by itself when the date column can't be told. The delimiter is detected. The **Date format** is your own when it reads the file, otherwise the one that does; when two could be right (`03/06` as March or June) the screen says so. `YYYY-MM-DD` is always read. Both can be changed, with a preview of the first rows.

Capitals, spaces and underscores don't matter in values, so `Mood Swings` and `mood_swings` are the same.

| Column | Accepted values |
| --- | --- |
| `date` (required) | Today or earlier, in the chosen date format. A row without a valid date is left out |
| `flow` | `spotting`, `light`, `medium`, `heavy`. Also `moderate`, `very heavy`, and `yes` or `x` for a period day (**Medium**). `none` or empty logs no flow |
| `symptoms` | Split by `;`: cramps, headache, migraine, backache, ovulation pain, tender breasts, nausea, bloating, diarrhea, constipation, cravings, acne, oily skin, fatigue, insomnia, dizziness, mood swings, anxiety, hot flashes, spotting, body aches, joint pain, muscle soreness, pelvic pain, cervical pain, stiff neck, digestive cramps, acid reflux, indigestion, increased appetite, decreased appetite, fatigue morning, brain fog, irritability, sadness, oversleeping, restless sleep, dry skin, skin breakouts, chills, night sweats, swollen feet, breast swelling |
| `moods` | Split by `;`: sad, angry, worried, neutral, thoughtful, calm, confident, happy, excited, energetic, sensitive, tired, low, anxious, irritable |
| `ovulation_test` | `negative`, `low`, `high`, `peak` (`positive` counts as `peak`) |
| `pregnancy_test` | `negative`, `faint`, `positive` |
| `intercourse` | `protected`, `unprotected`, or `yes` when you don't know which |
| `notes` | Any text, up to 2,000 characters |

The names are English, but any other value, in any language, is not dropped silently: the preview lists it, and it goes into the day's note while **Keep these in each day's note** is on.

Each period day gets the flow Flo logged, or **Medium**. Flo's symptoms, moods, discharge, sex drive and your own Flo notes go into the matching fields of the cycle log. A period longer than 15 days is cut to 15, and Flo's predictions are never imported. Symptoms have no severity, and moods arrive as one check-in on days that had none.

## Migrating from MyFitnessPal

The export is a **Premium** feature: a free account cannot download it. Request it in the app or on the website, pick a date range and confirm your email; MyFitnessPal sends a ZIP to your account address. Their menus move, so follow [MyFitnessPal's export guide](https://support.myfitnesspal.com/hc/en-us/articles/360032273352-Export-your-nutrition-progress-and-exercise-data).

The ZIP holds three CSVs, each for one importer:

- `Nutrition-Summary-…` to **Food Diary** is the best supported. `Protein (g)`, `Carbohydrates (g)`, `Fiber`, `Sugar`, `Meal` and `Date` all match. The file has one row per meal, so **Import as meal totals** is what makes it work.
- `Measurement-Summary-…` to **Check-in & Health Data** works, tested with weight. The file has no unit column, so you declare the unit. The value is converted to kg, so `177 lb` lands as `80.3 kg`. Height, neck, waist and hips take the same path but were not tested against real data.
- `Exercise-Summary-…` to **Workout History** is limited. Only the date and the activity name match. Calories, minutes, steps, sets, reps, pounds and notes are dropped. Rename a column to its canonical name first to keep it (`Exercise Calories` to `calories_burned`, `Note` to `entry_notes`), and convert pounds to your own unit, because weight is not converted. A set count is not a set number.

A custom nutrient column is read by its header name, so rename it to the nutrient's name to match it. The Workout History and Sleep dialogs list only required fields, so Workout History's optional columns must be renamed first, and Sleep keeps `record_timezone` and `record_utc_offset_minutes` only when you import without the dialog.

## Why the importers are generic

A parser for one vendor is a poor trade for a one-time migration. Vendor formats change, headers follow the account language, and a parser built for one app breaks and needs upkeep. The generic importers are maintained in one place, and the mapping dialog is the way through: when a column has no match, you assign it by hand.

For any app, the steps are the same: export, then import through the generic importer. Period History is the exception: Flo's export is JSON, not a table, so it has its own reader, and its CSV template covers any other period tracker.

Next step: [Reports](/features/reports) to carry on from here.
