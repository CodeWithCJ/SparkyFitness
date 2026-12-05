# Notes on Synced Workouts

You can write your own note on any workout, including one that came in from Apple Health, Health Connect, Garmin or another connected app. The note stays when that workout syncs again.

## Adding a note

- **Mobile:** open the workout from the diary. A run, walk or ride shows a **Notes** card under the shoe and VO2 max cards; other synced workouts show it on the activity screen. Tap **Add note** (or **Edit note**), type, and tap **Save**.
- **Web:** open the workout's **Edit** dialog in the diary and change **Notes**.

Saving a note needs a connection to your server. A note is not kept on the phone to send later.

## What a sync does with your note

A synced workout starts with a short automatic note, for example `Source: HealthKit, Activity Type: running`. Until you change it, each sync keeps it up to date.

Once you edit the note, it is yours:

- Later syncs of the same workout leave your note alone, even if the source sends different text.
- Everything you did not edit (duration, calories, heart rate, distance) keeps updating from the source.
- If you clear the note, it stays empty; the automatic note does not come back.

The same applies to the other fields you can correct on a synced workout, such as calories or distance: a value you changed is kept, the rest follows the source.

## Good to know

- A workout you delete in the source app (Apple Health, Garmin Connect and so on) is removed from SparkyFitness on the next sync that covers its day, together with your note. For Oura, Polar, and Withings, cleanup only runs when the sync includes at least one workout for that day, so deleting the only workout on a day leaves it in SparkyFitness until removed manually or another workout syncs on that day.
- Notes you type in the source app itself are not imported; SparkyFitness only shows its automatic note until you write your own.
- How hard the workout felt, the shoes you wore and the weather have their own places: see [Workout Effort](/features/exercises/workout-effort) and [Shoe Inventory](/features/exercises/shoe-inventory).
