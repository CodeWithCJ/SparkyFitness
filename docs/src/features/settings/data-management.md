# Data Management

![The Data Management section](/screenshots/settings/data-management.png)

Move your data in and out, and delete what one source synced.

Open **Settings → Profile & Account → Data Management**. It holds **Data Import**, **Data Export**, then **Delete synced data**.

## Import a file

1. Open **Settings → Profile & Account → Data Management** and find the row for your file type.
2. Press **Import** on that row. A large window opens.
3. Choose the file.
4. Check the rows it lists and confirm.

The entries then show in your diary or your library, with the date they had in the file.

## Data Import

Each row is one file type with an **Import** button. The import opens in a large window and nothing is saved until you confirm.

| Tool | File |
| --- | --- |
| Food Database (CSV) | Reusable foods with servings and nutrition |
| Food Diary (CSV) | Past meals by date and meal type, matching or creating foods |
| Check-in & Health Data (CSV) | Measurements, sleep, vitals, activity, hydration and mood |
| Exercise Database (CSV) | Reusable exercises |
| Workout History (CSV) | Past workouts, sets, reps and weights |
| Workout Activities (FIT, GPX, TCX) | Recorded workouts from a watch or another app |
| C-CDA Health Records | Vitals and lab panels from MyChart XML or a Lucy .zip |

If a file holds a food or exercise you already have, the import stops and names the duplicates. Remove them from the file and try again. A window with unsaved rows asks before it closes.

## Data Export

Pick the CSV delimiter, **Semicolon (;)** or **Comma (,)**, then press **Export my diary (CSV)**. The file is `sparkyfitness_diary_export.csv` and holds every entry with its food, portion and macros.

## Delete synced data

The **Data source** list shows each provider with its number of entries. Choose one, press **Delete synced data**, then **Delete permanently**.

It removes synced diary entries: food, workouts, sleep, water and custom check-in measurements. It also removes the provider's own daily summaries, vitals and health samples, which include step totals, VO2 max, resting heart rate and SpO2.

It keeps your food and exercise library, the standard check-in values in **Check-In** (weight, steps, body fat, height), and the entries you made here, which carry no provider. An import is not one of them either, and where an imported row lands depends on the import. A **Food Diary CSV** lands under **CSV Import**, whatever the file says, so deleting **CSV Import** removes it. One row is different: a row whose meal name matches no saved meal. That row makes a meal with no source, and deleting **CSV Import** leaves it. A **health CSV** keeps the `source` its row names, so a hydration row with `source=Garmin` goes when you delete Garmin. A health row with no source becomes **CSV Import**, so deleting **CSV Import** removes it. A health row with a source the app made itself, such as `manual`, is not listed here, and this tool never deletes it. A note or a change you made on a synced entry does not stay either: the entry still belongs to the provider, so it goes with the rest. The action cannot be undone, so take a backup first.

If it does not work, the import stops with a list of duplicate names: remove those foods or exercises from the file and import again.

Next step: [Importing your data](/features/data-import) for the file layouts.
