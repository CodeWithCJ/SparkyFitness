# Measurements

The Measurements tab of [Check-In](/features/check-in). Everything here becomes a chart in [Reports](/features/reports).

![The Daily Check-In form](/screenshots/check-in/check-in-form.png)

| Field | What goes in it |
| --- | --- |
| Weight, Height | Your weight and height, in your units |
| Steps | The day's step count, when nothing else supplies it |
| Neck, Waist, Hips | Tape measurements |
| Body Fat % | Typed, or worked out by **Calculate** |
| Muscle Mass, Bone Mass, Body Water % | Values from a body-composition scale |
| BMR (kcal) | A measured resting rate, if you have one |

1. Open **Check-In** and stay on **Measurements**.
2. Type what you measured. You do not need every field.
3. Press **Save Check-In**. The values join **Recent Measurements** with today's date.

If it does not work, a value you typed is missing from **Recent Measurements**, so the save did not run: press **Save Check-In** again and watch for the message under the form.

**Use last** fills an empty field with your last value. **Calculate** estimates body fat with the formula you picked in [Calculation Settings](/features/settings/calculation-settings#_2-body-fat-algorithms) and puts it in the field; nothing is kept until you save. A value you typed always counts. **Use Recent** fills only the empty fields, with your last value up to that day.

## Derived indices

On the web, the box under the fields works these out as you type. An empty field uses your last recorded value up to that day. Nothing here is saved.

| Row | What it shows |
| --- | --- |
| BMI | Weight against height, with the adult category. The category is left out under 18, and until pregnancy is ruled out |
| Waist-to-height ratio | Next to the 0.50 reference |
| Waist-to-hip ratio | Next to the reference for your sex |
| Relative Fat Mass | A body fat estimate from height and waist alone |
| Body Fat % (Navy or BMI estimate) | The same number **Calculate** gives with **Use Recent** on. A day that already has a typed or synced body fat shows a note instead, because calculations use the recorded value |

The tick boxes choose which rows you see. The body fat estimates are left out under 18. [Reports](/features/reports#measurements) can chart all five.

A number you add from a custom category can carry a short note too, such as which scale gave the reading. **Notes (optional)** takes a line about the check-in itself.

## Your own categories

**Settings → Wellness → Custom Categories** adds a category with a name, a unit and a type (number or text). Each one appears here with its own input, and a number category gets a chart in Reports. A text category, or a category whose unit is JSON, gets no chart.

**Raw Stress Data** is written by the health sync to hold a day's stress readings. It is not a field for you: the form leaves it out, and a stray manual copy shows in **Recent Measurements** as *Data series* so you can delete it.

## Recent measurements

The list under the form holds your latest weight, body measurements and custom values, each with the date. Delete a wrong entry with the bin.

## When two sources record the same value

A day holds one value per field. When more than one app or device sends it, the last one to sync is kept. To choose instead, use the **Measurement Sources** card in **Settings → Developer & Integrations → Food & Exercise Data Providers**:

| Control | What it does |
| --- | --- |
| **Rank sources** | Turns the ranking on or off. Off keeps the last value to sync |
| Arrows | Move a source up or down. A lower source no longer replaces a higher one's value for the day |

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
