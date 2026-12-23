# Send water to Garmin Connect

SparkyFitness can send the water you log in it to your Garmin Connect account, so your drinks show in the watch's hydration widget and in Garmin's own charts.

---

## Turn it on

::: warning Check for drinks logged in both apps first
The first send adds the last three days of water logged in SparkyFitness to Garmin, with no check against what Garmin already holds. A drink you already logged by hand in both apps is added a second time on Garmin, and turning this on later does not remove it. The same happens if you switch sending off, log a drink in both apps, and switch it on again. Remove the duplicate in Garmin Connect before switching on. The no-double-counting rule below only stops water going round in a loop once it is on.
:::

1. Open **Settings** > **Developer & Integrations** > **Food & Exercise Data Providers** and find your Garmin Connect account.
2. Switch on **Send my water to Garmin Connect**.
3. Optionally press **Send water now** to send the last three days straight away. It is shown only while the setting is on.

| Control                                    | What it does                                                               |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| **Send my water to Garmin Connect** switch | Turns the hourly send on or off. Off by default                            |
| **Send water now**                         | Sends the last three days straight away. Shown only while the switch is on |
| Result line                                | Shows how many days were sent                                              |

## What is sent

- Every hour, the water you logged in SparkyFitness (drinks, the + and − buttons, NFC tags) for the last three days. An hour with no new drink sends nothing.
- Garmin keeps one total per day and adds every drink to it, so only the change since the last send goes. A drink you delete here is taken off Garmin too.
- Water that came from Garmin, Apple Health, Health Connect or any other app is never sent, so nothing goes round in a loop.

## No double counting

Garmin is also a source of water for SparkyFitness. When the Garmin sync brings back Garmin's daily total, SparkyFitness takes off what it sent itself, so only the drinks you logged on the watch or in Garmin Connect count as Garmin water. A day where Garmin holds nothing beyond what SparkyFitness sent shows no Garmin water.

## Turning it off

Switch the setting off. Nothing is removed from Garmin, and you should leave the water there: SparkyFitness still remembers what it sent, so the Garmin sync keeps taking it off Garmin's total and counts it once. If you delete that water in Garmin, a day where Garmin then holds less than was sent can show no Garmin water at all. The warning under Turn it on is only about drinks logged in both apps before the first send.

Only you can change this setting; family members acting on your behalf do not see it.
