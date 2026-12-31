# Google Health

![The Add New Data Provider form with Google Health chosen](/screenshots/settings/providers/google-health.png)

Syncs sleep, workouts, steps, heart rate and body data from Google Health. There are two ways in.

## On the phone

The [mobile app](/mobile-app/mobile-app) reads **Health Connect** directly. No Google Cloud project is needed. Health Connect does not include restlessness; for that, connect Google Health as below.

## With a Google Cloud project

This is the way for the web app, and for a Fitbit account moved to a Google Account.

1. In the [Google Cloud Console](https://console.cloud.google.com), make a project and enable the **Google Health API**. The free tier is enough.
2. In **APIs & Services → OAuth consent screen**, pick **External**, add the six scopes below, add your own account under **Test users**, then press **Publish App**. An app left in testing loses its refresh token after 7 days.
3. In **Credentials → Create Credentials → OAuth 2.0 Client ID**, pick **Web application**, and paste the **Callback URL** from the provider card as the redirect URI. Copy the Client ID and Client Secret.
4. In SparkyFitness go to **Settings → Food & Exercise Data Providers → Add New Data Provider**, pick **Google Health**, paste both values, then **Add Provider**.
5. Press **Connect** on the card and allow access. Accept the "unverified app" warning; it is normal for a personal project.

After the Google sign-in the card shows the connected account and a sync starts.

If no data arrives, check the project has the scopes below and the app is linked to the same Google account.

## Scopes

The example scrolls sideways on a narrow screen.
```
https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly
https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly
https://www.googleapis.com/auth/googlehealth.sleep.readonly
https://www.googleapis.com/auth/googlehealth.profile.readonly
https://www.googleapis.com/auth/googlehealth.settings.readonly
https://www.googleapis.com/auth/googlehealth.nutrition.readonly
```

## What syncs

This is what a connected Google Health provider syncs. Health Connect on the phone syncs its own set of data.

| Data | Where it lands |
| --- | --- |
| Steps, Active Zone Minutes, activity minutes, distance, floors | Daily health summary and reports |
| Resting heart rate, HRV, SpO2, breathing rate, skin temperature, body fat, VO2 max, calories, weight | Daily summary and check-in measurements |
| Sleep, with light, deep, REM and awake time, and restlessness | Sleep entries, with overnight HRV, resting heart rate, breathing rate and SpO2; nightly skin temperature feeds Sleep Details and Morning Recovery vitals |
| Workouts logged in Google Health | Exercise entries |
| All-day heart rate | Heart rate samples, under the source `Google Health` |
| Heart rate during a workout you logged here | The workout's average, maximum, zones and graph |

You'll see one weight per day in [Measurements](/features/measurements#when-two-sources-record-the-same-value), even when Google Health sends several weigh-ins.

A day's heart rate is replaced on each sync, so a second sync adds no duplicates. A workout you log in SparkyFitness gets its heart rate from the tracker's own readings, with nothing to start on the watch. Calories are not changed.

## Limits

- Sleep and workouts are read 30 days at a time, so a year works but takes longer.
- Some metrics need a device that writes them, such as hydration or core temperature.
- Editing the Client ID or Secret does not re-authorize: press **Disconnect**, then **Connect**.

## Mobile App

The [Mobile App](/mobile-app/mobile-app) allows you to sync your data directly via **Android Health Connect** without creating a Google Cloud project. Health Connect sync does not include restlessness.

The rest of this section is about connecting the **Google Health** provider, which does need a Google Cloud project.

### Prerequisites
- A Google account with a compatible wearable (Fitbit, Wear OS, or third-party device that syncs to Health Connect or Fitbit). For Fitbit devices, ensure your Fitbit account has been migrated or linked to your Google Account.
- A Google Cloud project with the **Google Health API** enabled (free tier is sufficient)

### Setup Instructions

#### 1. Create a Google Cloud project

Go to the [Google Cloud Console](https://console.cloud.google.com), create a new project (or select an existing one).

#### 2. Enable the Google Health API

Navigate to **APIs & Services → Library**, search for **Google Health API**, and click **Enable**.

#### 3. Configure the OAuth consent screen

Go to **APIs & Services → OAuth consent screen**:

- **User Type**: External
- Fill in the app name, support email, and developer contact
- **Add scopes** — click "Add or remove scopes" and add all six scopes listed below
- Under **Test users**, add your own Google account
- **Publish the app** (click "Publish App") — this is required to prevent Google from revoking refresh tokens after 7 days. It is safe to publish without Google verification for personal use; you will see an "unverified app" warning when connecting, which you can dismiss.

#### 4. Create OAuth 2.0 credentials

Go to **APIs & Services → Credentials → Create Credentials → OAuth 2.0 Client ID**:

- **Application type**: Web application
- **Authorized redirect URIs**: paste the Callback URL shown in SparkyFitness (**Settings → External Data Sources → Google Health → edit icon → Callback URL**)

Save and copy the **Client ID** and **Client Secret**.

#### 5. Connect in SparkyFitness

1. Go to **Settings → External Data Sources** and find the **Google Health** entry
2. Click the edit icon and paste in your **Client ID** and **Client Secret**
3. Click **Save**, then click **Connect**
4. Complete the Google OAuth consent flow — accept the "unverified app" warning if prompted

### Required Scopes

Add all six of these scopes to your OAuth consent screen:

```
https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly
https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly
https://www.googleapis.com/auth/googlehealth.sleep.readonly
https://www.googleapis.com/auth/googlehealth.location.readonly
https://www.googleapis.com/auth/googlehealth.profile.readonly
https://www.googleapis.com/auth/googlehealth.settings.readonly
```

### Data Synchronized

SparkyFitness pulls the following data from a connected Google Health provider (not from Health Connect):

- **Activity**: Steps, Active Zone Minutes (fat burn / cardio / peak), Activity Minutes (sedentary / lightly / moderately / very active), Distance, Floors
- **Health metrics**: Resting heart rate, Heart rate variability (HRV), Blood oxygen (SpO2), Respiratory rate, Skin temperature variation, Body fat percentage, VO2 Max, Daily calories, Weight
- **Sleep**: Sleep sessions with stage breakdown (light, deep, REM, awake), and restlessness, which only the Google Health provider supplies. Overnight HRV, resting heart rate, breathing rate and blood oxygen (SpO2) attach to each night's sleep entry, while nightly skin temperature feeds Sleep Details and Morning Recovery vitals.
- **Exercise**: Workouts logged in Google Health, including duration and calories
- **All-day heart rate**: every heart rate reading your tracker records through the day, stored as heart rate samples under the `Google Health` source. Each sync re-reads whole days in your time zone and replaces that day's readings, so syncing again never adds duplicates, and readings already attached to a workout are kept once.
- **Heart rate on workouts logged in SparkyFitness**: a workout you log in SparkyFitness (the live workout tracker, the web workout player, or by hand with a start time) gets its average and max heart rate, time in each heart rate zone and a heart rate graph from the readings your tracker took during it, the same as a paired Apple Watch gives. Nothing needs to be started on the tracker. It is filled in by the first sync after the tracker has uploaded readings past the end of the workout, so usually within the hour, and only for workouts that have no heart rate yet. Calories are not changed; to count a session your tracker also recorded only once, link the two entries. A cardio exercise added inside a live workout on mobile has no start time yet, so it is skipped.

### Important Limitations

::: warning
**Google Health API Restrictions**:

- **Sleep history depth**: The Google Health API limits session-based data (sleep, exercises) to approximately 30 days per query. SparkyFitness automatically splits wide date ranges into 30-day chunks to work around this, so a 365-day import will succeed — it takes longer.
- **Device-specific metrics**: Some metrics (hydration, core temperature) require a device that explicitly writes them to Health Connect. Fitbit Versa 4 does not record these; a Pixel Watch or similar device is needed.
- **Token refresh**: Access tokens expire after 1 hour and are refreshed automatically. If you encounter authentication errors after editing your credentials, use **Disconnect** then **Connect** again — editing credentials alone does not re-authorize the connection.
- **App publication required**: If you skip publishing the OAuth app, Google will revoke your refresh token after 7 days, causing the integration to stop syncing.
:::

### Contributing Mock Data

We are constantly working to improve these integrations. If you notice data missing or incorrect, you can help by providing anonymized mock data.

You can access the mock data by mapping `/app/SparkyFitnessServer/mock_data` on the Sparkyfitness Server container before starting a manual sync.

Join the **CodeWithCJ** community on [Discord](https://discord.gg/vcnMT5cPEA) and reach out if you'd like to share your Google Health mock data to help improve the sync logic!

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
