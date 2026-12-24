# Garmin

Connects SparkyFitness to Garmin Connect with a Personal API key, which you make on Garmin's site. You don't give SparkyFitness your Garmin password, and Garmin's sign-in checks never block a sync. **Garmin (unofficial)** is still there and signs in with your Garmin email and password. Use one or the other, not both.

## Connect

1. Sign in to Garmin Connect and open [Personal API Token](https://connect.garmin.com/app/settings/personalApiToken). Make a key and copy it.
2. In SparkyFitness go to **Settings → Food & Exercise Data Providers → Add New Data Provider** and pick **Garmin**.
3. Paste the key in **Personal API key**, turn on **Activate this provider** and press **Add Provider**.
4. To sync on a schedule, edit the card and choose a **Sync Frequency**.

Only Garmin's global site works. Garmin China accounts can't use a key.

| Control                                         | What it does                                                                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Personal API key**                            | The key from Garmin. It's checked once and then stored encrypted                                                                   |
| **Sync Now** / **Sync Range**                   | Imports workouts, sleep and daily health for a date range                                                                          |
| **Connected to Garmin with a Personal API key** | Shown when you edit the card. The key is never shown again; to change it, disconnect and add Garmin again                          |
| Red notice on the card                          | Garmin no longer accepts the key (it was deleted or it expired). Disconnect, make a new key in Garmin Connect and add Garmin again |

## What comes in

Workouts, with laps, heart rate zones, the route and sets taken from the activity's original file, plus sleep, steps, weight and the daily health summary.

The key only reads data, so **Send to Garmin** for workouts isn't offered while this connection is in use. Use **Garmin (unofficial)** if you need it.

## Privacy

The connection belongs only to you, and family access never sees it. The key is encrypted at rest.

Next step: [External Providers](/features/settings/external-providers).
