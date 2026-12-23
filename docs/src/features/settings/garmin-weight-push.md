# Send weight to Garmin Connect

Garmin Connect is a source of data for SparkyFitness, and it can also receive your weight from it. Turn this on if you weigh in on a scale that Garmin does not know about and want the weigh-in to show on your watch and in Garmin's own charts.

---

## Turn it on

1. Open **Settings** > **Developer & Integrations** > **Food & Exercise Data Providers** and find your Garmin Connect account.
2. Switch on **Send my weight and body fat to Garmin Connect**.
3. Optionally press **Send now** to send the last three days straight away. Send now is something only you can do, and it is shown only while the setting is on.

![The Garmin weight setting](/screenshots/settings/garmin-weight-push.jpg)

| Control                                                  | What it does                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| **Send my weight and body fat to Garmin Connect** switch | Turns the nightly send on or off. Off by default                           |
| **Send now**                                             | Sends the last three days straight away. Shown only while the switch is on |
| Result line                                              | Shows how many days were sent and how many Garmin already had              |

## What is sent

- Every night, the weight (and body fat, when you have one) from your check-ins for the last three days.
- A day goes once. If you change the weight afterwards, the new value is sent again.
- Blood pressure and activity names are not sent. Water has its own switch: see [Send water to Garmin Connect](/features/settings/garmin-water-push).

## No duplicates

Garmin is also a source for your weight. Before sending a day, SparkyFitness reads the weigh-ins Garmin already holds for it, and skips the day when one is within 0.15 kg of yours. When the day has a body fat, Garmin's weigh-in must also hold that same body fat, otherwise the day is sent again. A weight that came from Garmin is normally not sent back, but a Garmin reading without body fat can be sent again once you add one.

A weigh-in sent with a body fat percentage appears in Garmin as a body composition entry. Weigh-ins are stamped 07:00 on their day.

## Turning it off

Switch the setting off. Nothing is removed from Garmin; delete a weigh-in there if you want it gone.

Only you can change this setting; family members acting on your behalf do not see it.
