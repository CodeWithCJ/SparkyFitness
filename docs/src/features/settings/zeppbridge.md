# ZeppBridge (Amazfit / Zepp)

![The Add New Data Provider form with ZeppBridge chosen](/screenshots/settings/providers/zeppbridge.png)

Brings Amazfit and Zepp sleep, workouts and daily data into SparkyFitness. SparkyFitness never contacts Zepp: it reads from a [ZeppBridge](https://github.com/lingcang728/ZeppBridge) server that you run yourself.

::: warning A third-party tool
ZeppBridge is an independent project, not part of SparkyFitness, and this integration is experimental. It signs in to your Zepp account and keeps a copy of your data on your machine, so read its documentation and decide whether you trust it. Use it at your own risk.
:::

If the Zepp app already writes to Apple Health or Health Connect, the mobile app can sync that with no extra server. Use one or the other for the same data, or a night and a workout can arrive twice.

## What you need

**ZeppBridge, signed in and syncing.** Follow its own guides. The desktop app signs in; a container then runs `zeppbridge-cli sync` on a schedule.

**Its `serve` API.** Run `zeppbridge-cli serve` with `ZEPPBRIDGE_PULL_TOKEN` set to a random value of at least 32 characters. That token only reads data and is not your Zepp password.

**Reachability.** `serve` speaks plain HTTP, so keep it off the internet. Put both containers on one network and use the container name, for example `http://zeppbridge-serve:43921`. On a server with several users, an admin first turns on **Allow Private / LAN Recipe Providers** in **Admin → Global Provider Settings**.

## Connect

Go to **Settings → Food & Exercise Data Providers → Add New Data Provider**, pick **ZeppBridge (Amazfit / Zepp)**, type the **ZeppBridge URL** with `http://` or `https://`, paste the **Pull token**, turn on **Activate this provider** and press **Add Provider**. The last 30 days import at once. **Test connection** on the card checks the address and the token.

After **Save** the card shows ZeppBridge and its last sync.

If the card shows an error, check that both servers can reach each other and that the pull token matches.

## What syncs

| ZeppBridge | SparkyFitness |
| --- | --- |
| Sleep sessions, stages, score, awake count | Sleep entries, dated by the morning you woke |
| Workouts, with route, laps, heart rate, cadence and power | Exercise entries, with the map, charts and time in your zones |
| Weight, body fat, muscle, bone, water, steps | Check-in measurements |
| Resting heart rate, VO2 max, calories, BMR, stress | Daily health summary |
| HRV, SpO2, breathing rate, stress, heart rate | Health samples |

A route and its detail series download once, when the workout first arrives.

## Sync

A new provider starts on **Sync Frequency → Manual**, so it syncs only when you press **Sync**. To sync on its own, edit the provider and set **Sync Frequency** to **Hourly** or **Daily**. Each run re-reads the last 3 days, or up to 30 days after a longer gap. **Sync** on the card takes up to 365 days.

**No new data** usually means `zeppbridge-cli sync` is not running. **A night on the wrong day** means the timezone in your SparkyFitness preferences is wrong; the container's own timezone does not decide it.

## Disconnect

**Disconnect** keeps what was imported. To remove it, use the synced-data delete tool in **Settings** for the source **ZeppBridge**; it clears workouts, sleep, summaries and samples, not your weight and step check-ins.

## How it fits together

```
Zepp cloud ──(ZeppBridge sync)──► ZeppBridge on your machine ──(serve, read-only)──► SparkyFitness
```

You set up two things on your side:

1. **ZeppBridge**, signed in to your Zepp account, syncing on a schedule.
2. **ZeppBridge `serve`**, a small read-only API with a **pull token**. This is what SparkyFitness connects to.

### 1. Run ZeppBridge and its read-only API

Follow ZeppBridge's own guides: [Docker](https://github.com/lingcang728/ZeppBridge/blob/main/docs/guides/docker.md) and [self-hosted pull](https://github.com/lingcang728/ZeppBridge/blob/main/docs/guides/self-hosted-pull.md).

In short:

- Sign in once with the ZeppBridge **desktop app**. The Docker image cannot sign in by itself yet.
- Give the container the desktop app's data folder, and run `zeppbridge-cli sync` on a schedule (cron or a systemd timer).
- Run `zeppbridge-cli serve` and set `ZEPPBRIDGE_PULL_TOKEN` to a random value of at least 32 characters, for example `openssl rand -base64 33`. The pull token can only read data; it is separate from your Zepp login.

### 2. Make the two servers reachable

`serve` speaks plain HTTP, so keep it off the public internet. The simplest setup is one private Docker network shared by SparkyFitness and ZeppBridge. In your SparkyFitness `docker-compose` file, join the `sparkyfitness-server` service to ZeppBridge's internal network:

```yaml
services:
  sparkyfitness-server:
    networks:
      - sparkyfitness-network
      - zeppbridge-internal

networks:
  zeppbridge-internal:
    external: true
    name: <the network name from ZeppBridge's compose file>
```

The address to use is then `http://serve:43921` (the `serve` container's name and port). If ZeppBridge runs on another machine, put an HTTPS reverse proxy in front of it and use that `https://` address.

### 3. Connect in SparkyFitness

1. Go to **Settings → Developer & Integrations → Food & Exercise Data Providers**.
2. Click **Add New Data Provider** and select **ZeppBridge (Amazfit / Zepp)**.
3. Enter the **ZeppBridge URL** (include `http://` or `https://`, for example `http://serve:43921`) and the **Pull token**.
4. Turn on **Activate this provider** and click **Add Provider**. SparkyFitness imports the last 30 days right away.
5. Use **Test connection** on the provider card to check the address and token at any time.
6. To sync automatically, edit the provider and set **Sync Frequency** to **Hourly** or **Daily**. Each scheduled sync re-reads the last 3 days, or everything since the last successful sync (up to 30 days) after a longer gap; use **Sync** on the card to import a longer range (up to 365 days at a time).

::: tip Private and LAN addresses
A ZeppBridge on your own network is a private address. Admin accounts can use one. On a server with several users, an admin first has to turn on **Allow Private / LAN Recipe Providers** in **Admin → Global Provider Settings** (this setting covers every self-hosted provider), or set `ALLOW_PRIVATE_NETWORK_FOOD_PROVIDERS=true` in the server environment. Without a scheme, SparkyFitness assumes `https://`, so type `http://` explicitly for a plain-HTTP address.
:::

## Data Synchronized

Re-syncing updates the same entries instead of adding new ones.

| ZeppBridge                                                                                                                             | SparkyFitness                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sleep sessions: start and end, score, deep, light, REM and awake time, wake count, sleep stages                                        | Sleep entries and sleep stages, dated by the day you woke up                                                                                                                                         |
| Workouts: type, start time, duration, distance, calories, average and max heart rate, cadence, stride length, elevation, training load | Exercise entries named after the activity (Running, Cycling, Strength Training and so on; an exercise with that name in your library is reused), one per workout, keyed by the ZeppBridge workout id |
| GPS route, per-second heart rate, cadence, power and altitude                                                                          | The workout's map and charts, with speed worked out from the route. Time in each heart rate zone is calculated from **your own** heart rate settings, not ZeppBridge's                               |
| Laps the watch marked                                                                                                                  | Workout laps (with a route, distance, pace and elevation are worked out from it)                                                                                                                     |
| Weight, body fat, muscle, bone and body water, steps                                                                                   | Check-in measurements                                                                                                                                                                                |
| Resting heart rate, VO2 max, distance, active calories, resting energy (BMR), lactate threshold, stress                                | Daily health summary                                                                                                                                                                                 |
| HRV, SpO2, respiration, stress and heart rate readings                                                                                 | Health metric samples (HRV, SpO2, respiration, stress, heart rate)                                                                                                                                   |

Not imported: food intake, calendar notes and strength-set detail ZeppBridge may hold.

A workout's route and detailed series are fetched once, the first time the workout is imported (or later, if that step failed), so they are not downloaded again on every sync. Delete the workout in SparkyFitness and sync that day again to fetch them anew.

## Which data you get

ZeppBridge marks every record with where it came from, and SparkyFitness imports all of them:

- **Official authorization** (Zepp Open Platform): a limited set of data types today.
- **Account connector** (ZeppBridge's optional extra login): more types, such as HRV, SpO2, all-day stress and readiness. This path uses Zepp's unofficial interface, so it can stop working when Zepp changes it, and ZeppBridge stores your Zepp account access for it. Decide whether that is acceptable for you; SparkyFitness does not need it.

Check ZeppBridge's documentation for the current list.

## Troubleshooting

- **"Could not connect to ZeppBridge":** check the URL includes `http://`, the `serve` container is running, and both containers share a network. On a multi-user server, see the private address note above.
- **"ZeppBridge rejected the pull token":** the token must match `ZEPPBRIDGE_PULL_TOKEN` exactly. After ten wrong attempts in a minute ZeppBridge blocks the address for ten minutes.
- **"Newer record format":** your ZeppBridge is newer than this SparkyFitness understands. Update SparkyFitness.
- **No new data:** ZeppBridge only serves what it has synced. Check that `zeppbridge-cli sync` is running on its schedule. In ZeppBridge 3.2.1 and earlier, `zeppbridge-cli sync` only runs the account connector, so if you connected only the official authorization, keep the desktop app running to sync that path until upgrading to a release with scheduled official sync.
- **Wrong day for a night's sleep or a late workout:** check your timezone in SparkyFitness. Sleep and workout days use that setting; the ZeppBridge container's `TZ` does not change them (ZeppBridge sends these times in UTC, and a time that carries a real UTC offset of its own is read in that offset). It still decides the day of daily metrics such as steps.

## Disconnecting

**Disconnect** on the provider card turns the integration off and keeps everything already imported. To remove imported data, use the synced-data delete tool in **Settings** for the source **ZeppBridge**. It removes the workouts, sleep, daily summaries and samples; weight, body composition and step check-ins are not removed by that tool.

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
