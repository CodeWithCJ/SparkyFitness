# Notes on Synced Workouts

![The exercise card on the Diary](/screenshots/diary/cards/exercise.png)

You can write a note on any workout, including one that arrived from Apple Health, Health Connect, Garmin or another connected app. The note stays when that workout syncs again.

1. In the app, open the workout and find the Notes card. A run shows it under the shoe and VO2 max cards; other synced workouts show it on the activity screen.
2. Tap **Add note**, or **Edit note** if one is there.
3. Type the note and save.
4. On the web, open the workout's **Edit** dialog in the diary and change **Notes**.

You see your text on the Notes card, and it stays after the next sync.

Saving needs a connection. A note is not kept on the phone to send later.

## What a sync does

A synced workout starts with an automatic note, for example `Source: HealthKit, Activity Type: running`. Until you change it, each sync keeps it up to date.

Once you edit the note it is yours:

- Later syncs leave your note alone, even when the source sends other text.
- Everything you did not edit, such as duration, calories, heart rate and distance, keeps updating.
- If you clear the note it stays empty, and the automatic one does not come back.

The same holds for the other fields you can correct, such as calories or distance: what you changed is kept, the rest follows the source.

## Good to know

A workout you delete in the source app is removed here on the next sync that covers its day, together with your note. For Oura, Polar and Withings the cleanup only runs when a sync brings at least one workout for that day, so a day emptied in the source can keep its workout until you remove it.

A note typed in the source app is not imported: until you write your own, the page shows the automatic note only.

## If it does not work

Your note is gone after a sync, or the save does nothing. Check your connection: a note is not queued on the phone, so a save without a connection is lost. The effort, the shoes and the weather have their own places: see [Workout Effort](/features/exercises/workout-effort) and [Shoe Inventory](/features/exercises/shoe-inventory).

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
