# Measurements

The Measurements tab of [Check-In](/features/check-in). Everything here becomes a chart in [Reports](/features/reports).

![The Daily Check-In form](/screenshots/check-in/check-in-form.png)

| Field                                | What goes in it                                     |
| ------------------------------------ | --------------------------------------------------- |
| Weight, Height                       | Your weight and height, in your units               |
| Steps                                | The day's step count, when nothing else supplies it |
| Neck, Waist, Hips                    | Tape measurements                                   |
| Body Fat %                           | Typed, or worked out by **Calculate**               |
| Muscle Mass, Bone Mass, Body Water % | Values from a body-composition scale                |
| BMR (kcal)                           | A measured resting rate, if you have one            |

1. Open **Check-In** and stay on **Measurements**.
2. Type what you measured. You do not need every field.
3. Press **Save Check-In**. The values join **Recent Measurements** with today's date.

If it does not work, a value you typed is missing from **Recent Measurements**, so the save did not run: press **Save Check-In** again and watch for the message under the form.

**Use last** fills an empty field with your last value. **Calculate** estimates body fat with the formula you picked in [Calculation Settings](/features/settings/calculation-settings#_2-body-fat-algorithms) and puts it in the field; nothing is kept until you save. A value you typed always counts. **Use Recent** fills only the empty fields, with your last value up to that day.

## Scan a result sheet

If you get an InBody, Tanita or similar printout, your AI provider can read it for you. It needs an [AI service](/features/ai-assistant) that reads images. On the web press **Scan result sheet** on Daily Check-In; in the mobile app press **Scan a result sheet** above the measurement fields. Choose a PDF, photo or screenshot, check the values against the sheet, then save.

![Choosing a result sheet in the mobile app](/screenshots/check-in/cards/body-scan-pick.png)

| Control                          | What it does                                                                                                                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date of test                     | The day the values are saved on. It comes from the sheet. If the date can be read two ways, such as 05.02, you pick one                                                                                                     |
| Sheet unit                       | kg or lb. Change it if it was read wrong                                                                                                                                                                                    |
| Value boxes                      | Correct any number. Nothing is saved until you press Save                                                                                                                                                                   |
| Include switch or box            | Leave a value out. A day that already has a value keeps it unless you turn the row on to replace it                                                                                                                         |
| Select all / Select none / Reset | Tick every value, untick them all, or go back to how they started. **Select all** never replaces a value the day already has                                                                                                |
| New: … / Saves to …              | Under a value that is not a built-in field. Search your own measurements and pick one, or type a name to create a new one. A measurement with the usual name is found by itself; a differently named one you pick each time |

Weight, body fat % and BMR fill the usual fields. Everything else is saved in your own categories, created the first time. Lean body mass, dry lean mass, intracellular and extracellular water, ECW/TBW and SMI are read too but start switched off; one you already keep a measurement for starts on. A warning under a number means it does not agree with the rest of the sheet; check it. Segmental (arm, leg, trunk) results are not imported.

> [!NOTE]
> The sheet is sent to your AI provider, including any name, age or ID printed on it. SparkyFitness does not keep the file.

## Derived indices

On the web, the box under the fields works these out as you type. An empty field uses your last recorded value up to that day. Nothing here is saved.

| Row                               | What it shows                                                                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BMI                               | Weight against height, with the adult category. The category is left out under 18, and until pregnancy is ruled out                                                             |
| Waist-to-height ratio             | Next to the 0.50 reference                                                                                                                                                      |
| Waist-to-hip ratio                | Next to the reference for your sex                                                                                                                                              |
| Relative Fat Mass                 | A body fat estimate from height and waist alone                                                                                                                                 |
| Body Fat % (Navy or BMI estimate) | The same number **Calculate** gives with **Use Recent** on. A day that already has a typed or synced body fat shows a note instead, because calculations use the recorded value |

The tick boxes choose which rows you see. The body fat estimates are left out under 18. [Reports](/features/reports#measurements) can chart all five.

A number you add from a custom category can carry a short note too, such as which scale gave the reading. **Notes (optional)** takes a line about the check-in itself.

## Your own categories

**Settings → Wellness → Custom Categories** adds a category with a name, a unit and a type (number or text). Each one appears here with its own input, and a number category gets a chart in Reports. A text category, or a category whose unit is JSON, gets no chart.

**Raw Stress Data** is written by the health sync to hold a day's stress readings. It is not a field for you: the form leaves it out, and a stray manual copy shows in **Recent Measurements** as _Data series_ so you can delete it.

## Recent measurements

The list under the form holds your latest weight, body measurements and custom values, each with the date. Delete a wrong entry with the bin.

## When two sources record the same value

**Several weigh-ins in one day.** SparkyFitness keeps one value per day for each standard body measurement. Suppose your scale records these two weigh-ins on the same day.

| Time  | Weight | Body fat |
| ----- | -----: | -------: |
| 07:00 |  80 kg |      20% |
| 18:00 |  82 kg |        — |

Your daily check-in can show the evening weight of 82 kg alongside the morning body fat reading of 20%. To see both weigh-ins, open your scale’s app.

**Different sources.** When more than one app or device sends the same measurement, SparkyFitness keeps the last value to sync by default. To choose which source takes priority, use the **Measurement Sources** card in **Settings → Developer & Integrations → Food & Exercise Data Providers**. Ranking cannot keep multiple readings from the same source or bring back a value that was overwritten.

| Control          | What it does                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------- |
| **Rank sources** | Turns the ranking on or off. Off keeps the last value to sync                                |
| Arrows           | Move a source up or down. A lower source no longer replaces a higher one's value for the day |

The card appears once two sources have sent body measurements or daily Active Calories, even if one has since replaced the other's values. With ranking on, a value you enter or change yourself always comes first; with it off, a later sync can replace it. Saving a value without changing it does not make it yours: it keeps the source it had, so a sync from that source or a higher one can still replace it. A synced Active Calories total you edit keeps its source in the same way. Steps keep the day's highest total either way. The ranking applies from then on; values already stored do not change.

In **Reports → Measurements**, hover over a chart to see where a value came from. Values saved before sources were recorded show none.

## Turned-off features

While cycle tracking is off in **Settings → Features**, the cycle measurements a health app syncs are left out of the form and the charts. The data stays. The GLP-1 answers from the daily check-in leave in the same way while Medications is off.

The CSV of your measurements is under **Reports**, in the table view: pick **Body Measurements** or a custom category, then **Download (CSV)**.

> [!TIP]
> Weigh yourself on the same day and at the same time of day for the cleanest trend. Day-to-day noise is normal, and the charts smooth it over weeks.

## When your weight trend levels off

If your **Goal Mode** is set to lose or gain weight and your smoothed weight trend stops moving for a while, a short note appears at the top of **Reports → Measurements** on the web, and under the Health Trends card on the mobile Dashboard and the weight chart in the mobile Measurements report. It says how long the trend has been flat and lists a few things worth checking:

- whether most meals, snacks and drinks are logged
- whether the Adaptive TDEE estimate is still adjusting to your recent data
- water and scale noise, which can hide a change for a week or two
- whether a planned stretch at maintenance calories suits you

Tap the close button to dismiss it. It stays hidden for that flat stretch and appears again only if a new one starts later. Nothing appears at maintenance or recomposition, where a steady weight is expected.

How it is decided (the same check the web, the mobile app and the AI assistant use):

- It looks at your weigh-ins from the last 90 days, smoothed the same way as the trend line on the chart.
- The trend has to have stayed flat for at least **14 days**: changing by less than **0.1% of your weight per week** (about 0.08 kg or 0.18 lb at 80 kg) and staying inside a band **0.5% of your weight** wide (about 0.4 kg at 80 kg).
- That stretch needs at least **6 weigh-ins**, with no gap longer than **7 days** between them, and your latest weigh-in must be from the last 7 days.

Next step: [Reports](/features/reports) to see these numbers as charts.

The mobile app can log these with no connection to your server. See [Offline Use](/features/exercises/offline-workouts#medications-mood-journal-measurements-and-symptoms).
