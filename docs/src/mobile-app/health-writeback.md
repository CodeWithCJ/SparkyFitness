# Writing to Apple Health and Health Connect

Besides reading from Apple Health (iPhone) and Health Connect (Android), the mobile app can write what you log in SparkyFitness back to them, so other health apps see it too. Each kind of data has its own switch, and all of them are off until you turn them on.

## Turning it on

**Upgrading from device-wide settings?** Turn exports on again for each account. Changing the address of the same server keeps the profile’s export history. Avoid switching back to an older app, which can reuse previous switches and remove records across accounts.

Open **Settings → Health Sync** and find **Write to Apple Health** (iPhone) or **Write to Health Connect** (Android). Turn on what you want to send. The phone asks for permission to write that kind of data; if you decline, the switch turns itself off again. You can change the permissions later in the Health app (iPhone) or the Health Connect app (Android).

## What each switch writes

| Switch                               | What is written                                                                                                                                                                                                          | iPhone | Android |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ------- |
| **Nutrition**                        | Each food you logged, with its calories and the nutrients you allowed, at the time you logged it. On iPhone each food is grouped as one food item with its meal.                                                         | yes    | yes     |
| **Hydration**                        | Each drink you logged, at its time. If you count water from food toward your intake, that amount is added once per day at noon.                                                                                          | yes    | yes     |
| **Exercise**                         | One workout per session, with active calories and distance. See [Sending Workouts to Health Apps](/features/exercises/workouts-to-health).                                                                               | yes    | yes     |
| **Estimated VO2 max**                | The run-based VO2 max estimate, one value per day you ran, at noon. See below.                                                                                                                                           | yes    | yes     |
| **Toothbrushing**                    | Each brush you logged or timed, with its duration. Health Connect has no record for it.                                                                                                                                  | yes    | no      |
| **Weight**, **Body Fat**, **Height** | The day's value from your check-in (Measurements), at noon.                                                                                                                                                              | yes    | yes     |
| **Waist Circumference**              | The day's waist from your check-in, at noon. Health Connect has no record for it.                                                                                                                                        | yes    | no      |
| **Bone Mass**, **Body Water Mass**   | The day’s check-in at noon. See the body water note below.                                                                                                                                                               | no     | yes     |

**Body water on Android.** SparkyFitness saves the mass your scale reports. If it sends a percentage, SparkyFitness calculates the mass from the matching weight or, if there is no match, estimates it from that day’s weight.

If you enter 50% body water before adding a weight for that day, SparkyFitness waits to export it. Adding 80 kg later gives a one-time estimate of 40 kg of water. Changing the weight to 82 kg leaves the saved mass at 40 kg.

Update both the app and server. If your check-in still shows a body water percentage but the mass is unknown, SparkyFitness leaves Health Connect unchanged. If you clear body water, the next sync that covers that day removes only the record SparkyFitness exported. With an older server, the app recalculates the mass from the current daily weight on each export.

Body measurements can also come from a connected scale. Each day, SparkyFitness keeps one value per measurement. Steps, sleep and heart rate are excluded from write-back.

For body measurements, a source name alone cannot identify the original record. To avoid a second copy, SparkyFitness skips the day if another app already recorded the same value. This check needs read access to that measurement, which the app requests when you turn on the switch. If another app already supplies a measurement, leave its switch off. Neck, hips, muscle mass and BMR are excluded because there is no matching record type or another app would count the value toward calories burned.

The **Estimated VO2 max** switch is different from the others: the number is a model's estimate from your pace, heart rate and climb, not a measurement. It is written only for days you ran, only while the estimate exists (it needs at least two qualifying runs in the last six weeks), and a day is skipped when another app, such as your watch's, already recorded a VO2 max on it. This check needs read access to VO2 max, which turning the switch on asks for as an optional extra; if you decline it, the estimate is still written on days another app has a reading. If you leave a run out of the estimate, or the estimate goes away, the value written for that day is removed on the next sync. SparkyFitness never reads these values back, so your estimate does not return as a device reading. Other apps will show it as a VO2 max entered by SparkyFitness, so leave the switch off if you would rather they only show measured values.

## When it is written

Writing happens during each sync, in the background or when you open the app. Body measurements have no time of day in SparkyFitness, so they are written at 12:00 on their day, and today's value goes out on the first sync after noon. When you turn a switch on, yesterday and today are written. After that, each sync writes the days since the previous one, starting the day before it: if you sync every day, that is yesterday and today; after a few days without syncing it catches up on up to seven days.

Within that window, the next sync replaces or removes a copy you edited or deleted in SparkyFitness. It skips unchanged days.

**Late measurements.** Each regular sync also checks the previous seven days for a first reading. For example, if an earlier sync found no weight on Monday and your scale sends Monday’s weight on Thursday, SparkyFitness can still export it. This extra check skips days that already had a weight.

**Interrupted exports.** SparkyFitness retries unfinished body measurements even after the day leaves this window. The retry uses the value it reads from SparkyFitness at the start of that day's retry. Once it succeeds, SparkyFitness no longer checks that older day. An edit made during or after the retry may need to be corrected in your health app.

On Android, if you let SparkyFitness read a measurement to check for duplicates, an older retry may need **Allow access to all past data** in Health Connect. The measurement stays pending while other days continue to sync.

## Using two phones

If you use SparkyFitness on an iPhone and an Android phone with the same account and turn writing on for both, each phone writes what you logged in SparkyFitness to its own store. Data the iPhone reads from Apple Health does not reach Health Connect, and the other way round. Body measurements are the exception: a weight that a scale app sent to Apple Health is read into your check-in, and the Android phone, whose check-in is the same, writes it to Health Connect if its Weight switch is on. If you do not want it there, turn the Weight switch off on the Android phone; turning it off on the iPhone does not stop the iPhone from reading the scale's weight.

## Duplicates

For activity data, such as active energy and distance, Apple Health and Health Connect merge overlapping values from different apps when they work out daily totals, using the app order in their settings, so a workout written by SparkyFitness does not double a daily total there. Food and drink are not merged that way: if the same meal or drink reaches the store from two apps (for example you log it in SparkyFitness and in another food app), both count. Log each food or drink in one place, or turn off writing in one of the apps.

SparkyFitness itself skips what it wrote when it reads from Apple Health or Health Connect again, so nothing comes back as a second entry.

## In the Health app

Written data is listed under the app that wrote it, **SparkyFitness**. A development build shows as **DevSparkyFitness**, so its data can be removed without touching the regular app's.

## Removing what was written

**Remove from Apple Health** / **Remove from Health Connect** deletes only records tracked for the current SparkyFitness account on this device. You can choose a date range or all time. Removing all time also turns off exports for this account. Records from older versions without account information stay in the health app. Your diary and other apps’ records are unchanged.
