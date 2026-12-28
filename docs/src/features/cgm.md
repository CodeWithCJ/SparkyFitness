# Glucose readings from Apple Health and Health Connect

![The Check-In page](/screenshots/check-in/measurements.png)

Keep the timestamped glucose readings a CGM app shares with Apple Health or Health Connect, and draw the day as a curve.

After a sync the **Reports → Measurements** chart shows the day as a line of readings, with the minimum, maximum and average at the top and a gap wherever readings are missing.

Daily minimum, maximum and average glucose sync as before. This page is about the readings behind the curve.

If you use a Dexcom CGM you can also connect your Dexcom account directly. See [Dexcom](/features/settings/dexcom).

## Set it up

1. In the CGM app, turn on sharing with Apple Health (or Health Connect), and check that readings appear in Apple's Health app.
2. In SparkyFitness on the phone, turn on **Blood Glucose** in Health Data Sync and allow read access.
3. Sync from the app. The readings go to your server.
4. Open **Reports → Measurements**, pick a date range and a day, and set the unit to **mmol/L** or **mg/dL** in **Settings → Preferences** (app: **App Settings → Glucose unit**).

The first sync brings in up to 30 days of the range you chose. Later syncs go back two days to catch late readings, so a range that covers yesterday brings in what arrived after midnight. A gap longer than 15 minutes breaks the line rather than drawing a straight join.

## Android

An Android CGM app that writes Blood Glucose to Health Connect gives the same timeline: grant Blood Glucose read access in Health Connect, then turn on **Blood Glucose** in Health Data Sync. Readings are kept in mmol/L with their source app, through the same retrying upload as iOS. An empty read never erases what is already stored, and no new permission is needed beyond the existing glucose toggle.

## Storage and sharing

Readings are stored as blood glucose samples in mmol/L, with their own times and the source app. A second sync replaces that source's readings in the same window without doubling them or touching another provider. Glucose follows check-in sharing: **Manage Check-in** reads and writes it, and **View Reports** reads it. No CGM account or direct API connection is needed.

## Server and app order

Update the server before the app. Server startup applies `20261106000000_add_blood_glucose_samples.sql`, which widens the glucose metric without creating a table or changing a policy. An older app keeps syncing daily summaries, and a newer app on an older server has its glucose upload refused and retried on a later sync.

## Custom CGM categories

The app's **Measurement timeline** also offers every numeric custom category. Choose a CGM category with frequency **All** to see readings posted through an API or an integration, with the writer kept apart. The chart is read-only and its readings never enter the manual diary editor.

## Events in view

A compact strip lists the timed events in the visible window, with category icons, food carbs and workout start and end times. The strip follows zoom and pan, so a context band stays beside the part of the curve it belongs to. Daily totals and entries without a time stay in the event list. Web and app read nearby samples in your account's time zone, so a time zone change does not hide readings near midnight.

## What it is

A historical view. The CGM app decides when it shares a reading, and your phone decides when it syncs, so the chart can trail the live number. Use the CGM app for live readings and alarms.

Daily summaries on their own cannot rebuild a curve; the timestamped readings must still be in Apple Health. An empty iOS read is not proof that the history came in, because Apple Health can answer with an empty result when read access is denied. A later sync tries that window again once you allow access.

## The toggles

Food, exercise, sleep, medications, stress, caffeine, alcohol and hydration each have a display switch. Food rows show the name and the carbs eaten; a workout spans its real start and end, across midnight if needed; a fast-acting dose sits at the time it was logged, and a skipped dose is not drawn. Where Medications is off in **Settings → Features**, its switch and doses leave.

Nothing is drawn at a made-up time: a daily total stays in the list of events. These layers help you compare what happened with the curve. They do not show a cause.

## Moving around

On the phone, pinch to zoom and drag to pan; **Reset zoom** returns to the whole day, and **Inspect readings** changes a long press into a value check. The phone gestures need a check on a real device before you rely on them in a release. On the web there are **Zoom in**, **Zoom out**, **Earlier**, **Later** and **Reset zoom**, down to a 30-minute window. Changing the day, category, source or unit resets the view.

Readings sit in the shared health-metric table with their own source, so a second sync replaces that source's window without touching another provider's data or doubling a reading.

## If it does not work

The chart stays empty. Check that **Blood Glucose** is on in **Health Data Sync**, and that the CGM app shares readings with Apple Health or Health Connect. That is the one thing to check.

Next step: [Reports](/features/reports) to carry on from here.
