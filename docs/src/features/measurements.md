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

**Use last** fills an empty field with your last value. **Calculate** estimates body fat from your measurements; switch on **Use Recent** to fill missing inputs with your latest values first.

A number you add from a custom category can carry a short note too, such as which scale gave the reading. **Notes (optional)** takes a line about the check-in itself.

## Your own categories

**Settings → Wellness → Custom Categories** adds a category with a name, a unit and a type (number or text). Each one appears here with its own input, and a number category gets a chart in Reports. A text category, or a category whose unit is JSON, gets no chart.

**Raw Stress Data** is written by the health sync to hold a day's stress readings. It is not a field for you: the form leaves it out, and a stray manual copy shows in **Recent Measurements** as *Data series* so you can delete it.

## Recent measurements

The list under the form holds your latest weight, body measurements and custom values, each with the date. Delete a wrong entry with the bin.

## Turned-off features

While cycle tracking is off in **Settings → Features**, the cycle measurements a health app syncs are left out of the form and the charts. The data stays. The GLP-1 answers from the daily check-in leave in the same way while Medications is off.

The CSV of your measurements is under **Reports**, in the table view: pick **Body Measurements** or a custom category, then **Download (CSV)**.

> [!TIP]
> Weigh yourself on the same day and at the same time of day for the cleanest trend. Day-to-day noise is normal, and the charts smooth it over weeks.

Next step: [Reports](/features/reports) to see these numbers as charts.
