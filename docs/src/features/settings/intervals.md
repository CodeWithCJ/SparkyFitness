# Intervals.icu

![The Add New Data Provider form with Intervals.icu chosen](/screenshots/settings/providers/intervals.png)

Imports activities and daily wellness from [Intervals.icu](https://intervals.icu). If your watch already uploads there, it can be your one source for both.

## Connect

1. In Intervals.icu open **Settings → Developer Settings** and copy your **Athlete ID** (it starts with `i`) and an **API Key**.
2. In SparkyFitness go to **Settings → Food & Exercise Data Providers → Add New Data Provider**, pick **Intervals.icu** and paste both values.
3. Turn on **Activate this provider** and press **Add Provider**. Yesterday and today import at once.
4. For automatic sync, edit the card and set **Sync Frequency** to **Hourly**.

After **Save** the card shows Intervals.icu and a sync starts, and activities land in the Diary.

If wellness days are missing, check the **Athlete ID** starts with `i` and the key is right.

## Activities

| Intervals.icu | SparkyFitness |
| --- | --- |
| Name, sport, date, start time | Exercise name, category, date and start time |
| Moving and elapsed time, distance | Duration, moving and elapsed time, distance |
| Calories, heart rate, speed | The same |
| Cadence | Steps per minute for runs and walks, doubled |
| Power, intensity, training load | Power, intensity factor, training load |
| Elevation, temperature, perceived exertion | Elevation, temperature, workout effort |
| Heart rate zones | Time in each zone, for 5-zone setups |

A re-sync updates the same entries and keeps what you edited. Strava activities are skipped, because Intervals.icu may not share them. Garmin activities are skipped while a Garmin provider is active here, so one run is not logged twice; later syncs remove a duplicate copy and keep Garmin's.

## Wellness

| Intervals.icu | SparkyFitness |
| --- | --- |
| Weight, body fat, steps | Check-in measurements |
| Resting heart rate, VO2 max, floors, fitness and fatigue | Daily health summary |
| HRV, SpO2, breathing rate | Health samples |

Sleep, blood pressure, glucose, hydration and the subjective scores are not imported.

## Send your food totals

**Push daily nutrition to Intervals.icu** on the card sends calories, protein, carbohydrate and fat each night, for the last three days. **Remove pushed data** turns it off and clears the values SparkyFitness wrote.

## Privacy

The connection is private to your account, so family access never sees it. The key is encrypted at rest.

### 1. Find your Athlete ID and API Key

1. Sign in to [intervals.icu](https://intervals.icu).
2. Open **Settings** and scroll to **Developer Settings**.
3. Note your **Athlete ID** (it starts with `i`, for example `i12345`).
4. Generate an **API Key** and copy it.

### 2. Connect in SparkyFitness

1. Go to **Settings → Developer & Integrations → Food & Exercise Data Providers**.
2. Click **Add New Data Provider** and select **Intervals.icu**.
3. Enter your **Athlete ID** and **API Key**.
4. Turn on **Activate this provider** and click **Add Provider**. SparkyFitness imports yesterday and today right away.
5. To sync automatically, edit the provider and set **Sync Frequency** to **Hourly**.

### Nutrition push (optional)

Turn on **Push daily nutrition to Intervals.icu** on the provider card to send your daily food totals to Intervals.icu wellness every night: calories (`kcalConsumed`), protein, carbohydrates and fat, in grams. Each night covers the last three days, so late edits are picked up, and nothing is sent when the values have not changed. If you delete everything you logged for a day, the values SparkyFitness pushed for that day are cleared.

The card shows the date pushing started. **Remove pushed data** turns pushing off and clears every value SparkyFitness wrote, except values another app has changed since, which are left alone. If some days cannot be cleared, the card shows how many remain so you can try again. Disconnecting Intervals.icu does not remove pushed data.

## Sync Schedule & Manual Controls

- **Hourly Sync**: Every hour, SparkyFitness imports yesterday and today for every active Intervals.icu provider whose sync frequency is not **Manual**.
- **Sync Now / Sync Range**: Import any date range of up to 365 days from the provider card.

## Privacy & Security

::: warning
**Strictly Private**:
* The Intervals.icu connection is strictly private (`is_strictly_private = TRUE`): its credentials are **never** shared with family or friends, and only the account owner can sync, view the status of, or disconnect it.
* The activities and health data it imports follow the same sharing rules as data from any other device.
* The Athlete ID and API Key are encrypted at rest using AES-256-GCM.
:::

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
