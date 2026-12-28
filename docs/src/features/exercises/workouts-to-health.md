# Sending Workouts to Apple Health and Health Connect

![The exercise card on the Diary](/screenshots/diary/cards/exercise.png)

The mobile app can write the workouts you log in SparkyFitness to Apple Health on iPhone and to Health Connect on Android, so other apps (and the Fitness app on iPhone) see them. For writing nutrition, water and the rest, see [Writing to Apple Health and Health Connect](/mobile-app/health-writeback).

## Turning it on

**Upgrading from device-wide settings?** Turn exports on again for each account. Changing the address of the same server keeps the profile’s export history. Avoid switching back to an older app, which can reuse previous switches and remove records across accounts.

1. Open **Settings → Health Sync**.
2. Under **Write to Apple Health** (iPhone) or **Write to Health Connect** (Android), turn on **Exercise**.
3. Allow the permission request for workouts, active energy and distance, and for reading workouts.

You see your workouts appear in Apple Health or Health Connect after the next sync. The read access is used only to check that a workout is not already there before writing it; on Android nothing is written without it.

Writing happens during each sync. When you turn it on, yesterday and today are written. After that, each sync writes the days since the previous one, starting the day before it: if you sync every day, that is yesterday and today; after a few days without syncing it catches up on up to seven days. Editing or deleting a workout updates or removes its copy on the next sync only if the workout's day is in that window, so changes to older workouts are not sent. The same goes for changing an exercise's **Health activity type**: it reaches the workouts written from then on.

## What is written

- **One workout per session.** A single activity (a walk, a run) becomes one workout. A strength session with several exercises becomes one workout for the whole session, the way the Apple Watch records strength training.
- **Sets as segments (Health Connect).** On Android each set you logged with a start and finish time becomes a segment of the session, with its exercise (bench press, squat, curl and so on) and reps. Exercises Health Connect has no name for are listed as "other". Apple Health has no place for sets.
- **Activity type.** Chosen from the exercise's name and category, for example Walking, Running (indoor for a treadmill), Strength Training or Yoga. Health Connect has fewer types than Apple Health, so a few activities (archery, bowling, pickleball and others) are written there as "Other workout". To pick it yourself, edit the exercise and set **Health activity type**. This works for your own exercises too: a custom "Walking into Mordor" set to Walking is written as a walk.
- **Time.** The workout's start time and duration. An entry logged without a time is placed at noon on its day.
- **Active energy.** The calories you logged, minus what your body burns at rest over that time, because Apple Health counts only the extra calories from activity. Calories measured by a watch are written as they were measured.
- **Distance**, when the entry has one. On iPhone this covers walking, running, cycling, swimming, wheelchair and snow sports (rowing, paddling, skating and cross-country skiing need iOS 18); Health Connect takes distance for any activity.
- **A sets summary**, such as "Bench Press 3×10 @ 60 kg", in the workout's details (the session's notes on Health Connect). Neither store has a field for weight, so that stays in SparkyFitness. Your own notes are never written.

Steps are not written: your phone and watch already count them.

## What is not written

- Workouts that came from Apple Health, Garmin, Strava or any other connected service. They are already recorded by that service, and writing them again would duplicate them.
- Workouts recorded with the SparkyFitness Apple Watch app. The watch already saves them to Apple Health. (The Wear OS app does not write to Health Connect.)
- A workout you [linked](/features/diary/exercise#one-workout-from-two-sources) to a synced copy, or added to one with **Add exercises**, because it is the same workout.
- A strength session that is still in progress.
- Any workout when another app or watch already saved a workout covering most of the same time. The skip is noted in the app logs.

## Duplicates and double counting

Apple Health and Health Connect merge overlapping energy and distance from different apps when they work out daily totals, using the app order in their settings, so writing a workout does not double your daily totals there. SparkyFitness also leaves out the energy and distance it wrote when it reads your daily totals back.

If another app copies workouts out of Apple Health or Health Connect (for example Strava's Apple Health import) and SparkyFitness also syncs from that app, the same workout can come back as a second entry. Turn off that app's import from Apple Health, or [link the two copies](/features/diary/exercise#one-workout-from-two-sources) so they show and count as one.

Heart rate does not need a link: a Strava activity recorded without a heart rate sensor gets its average, maximum, zones and graph from the readings your tracker stored during it, shortly after the next Strava or Google Health sync covering that day. If it is still missing later, sync a range that includes that day again. Only readings that do not already belong to another workout are used, so if two workouts overlap, the same readings are never given to both. Readings uploaded by a family member who can manage your check-ins but not your diary are never used.

## Removing what was written

**Remove from Apple Health** / **Remove from Health Connect** deletes only records tracked for the current SparkyFitness account on this device. You can choose a date range or all time. Removing all time also turns off exports for this account. Records from older versions without account information stay in the health app. Your diary and other apps’ records are unchanged.

## If it does not work

Your workouts do not appear in the health app. Check that **Exercise** is on under **Write to Apple Health** or **Write to Health Connect**, that the permission was allowed, and that a sync has run since you turned it on.

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
