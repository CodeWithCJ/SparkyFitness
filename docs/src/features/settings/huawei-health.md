# Huawei Health

Brings steps, distance, active calories and workouts from Huawei Health into SparkyFitness. Huawei watches and bands that sync to the Huawei Health app are covered. Your own server reads the data straight from Huawei; nothing goes through a SparkyFitness service.

::: warning Not yet tested with a real account
This integration was built from Huawei's documentation. If something does not arrive or looks wrong, [report it](https://github.com/CodeWithCJ/SparkyFitness/issues). Never post health data or a saved sync file on a public issue.
:::

## Get your own Huawei app

Huawei only lets an app you register read your data. The account is free; Huawei checks your identity and reviews the request by hand, which takes about 10 working days.

1. Create a [HUAWEI Developers](https://developer.huawei.com/consumer/en/) account and verify your identity.
2. In the console, create a **HUAWEI ID** OAuth client of type **Server app**. Keep its **App ID** (the Client ID) and **App secret**.
3. Set the **Callback URL** to your SparkyFitness address followed by `/huawei/callback`, for example `https://fitness.example.com/huawei/callback`. Only one address is allowed, it must match exactly, and it cannot end in `/`.
4. Apply for **Health Service Kit** and request read access to exactly these: **step count**, **distance**, **calories**, **exercise record**, **exercise record details**, **location** and **historical data (year)**. Do not request health data such as heart rate or sleep: Huawei gives it to companies only and rejects an individual's whole application.
5. Give your app a name without the word "Huawei" in it, and describe why you need each permission.
6. Wait for approval, then one more day before connecting.

## Connect

In the Huawei Health app, turn on sharing: Android **Me → Privacy management → HUAWEI Health Kit**, iPhone **Me → Third party services → HUAWEI Health Kit**.

Then go to **Settings → Food & Exercise Data Providers → Add New Data Provider**, pick **Huawei Health**, enter the **Client ID** and **Client Secret**, turn on **Activate this provider** and press **Add Provider**. Huawei asks you to sign in and allow access.

## What syncs

| Huawei Health                                                | SparkyFitness                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| Daily steps                                                  | Check-in steps (the highest total of the day wins)            |
| Daily distance and active calories                           | Daily health summary, **Active Calories**                     |
| Workouts, with route, laps and heart rate during the workout | Exercise entries, with the map, charts and time in your zones |

Sleep, resting heart rate, HRV, SpO2, stress, weight, temperature and blood pressure do not sync. Routes recorded in mainland China are left off the map. An imported route gets weather like any other: if a weather provider is available to you, it receives the rounded start point and date.

## Sync

**Sync** on the card takes the last 7 days, or a range of up to 365 days. Set **Sync Frequency** to **Hourly** or **Daily** to sync on its own; each run re-reads 7 days, because watch data can reach Huawei late.

If Health Sync also sends Huawei data to Health Connect, use only one of the two, or a workout can arrive twice.

## Problems

| You see                                    | Do this                                                             |
| ------------------------------------------ | ------------------------------------------------------------------- |
| Sign-in fails at Huawei                    | Check the callback URL, and that every permission above is approved |
| **Huawei Health is not sharing your data** | Turn sharing on in the Huawei Health app, then sync again           |
| **Huawei ended this connection**           | **Disconnect**, then connect again                                  |

**Disconnect** keeps what was imported. To remove it, use the synced-data delete tool in **Settings** for the source **Huawei Health**.
