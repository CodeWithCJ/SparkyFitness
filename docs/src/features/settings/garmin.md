# Garmin

Connects SparkyFitness to Garmin Connect with a Personal API key, which you make on Garmin's site. You don't give SparkyFitness your Garmin password, and Garmin's sign-in checks never block a sync. **Garmin Connect (unofficial)** is still there and signs in with your Garmin email and password. Use one or the other, not both. Adding a Personal API key replaces an existing **Garmin Connect (unofficial)** connection and clears its sign-in tokens, so to send workouts to Garmin afterward you need to sign in again.

## Connect

1. Sign in to Garmin Connect and open [Personal API Token](https://connect.garmin.com/app/settings/personalApiToken). Make a key and copy it.
2. In SparkyFitness go to **Settings → Food & Exercise Data Providers → Add New Data Provider** and pick **Garmin**.
3. Enter a **Provider Name**, paste the key in **Personal API key** and press **Add Provider**. Connecting activates the provider.
4. To sync on a schedule, edit the card and choose a **Sync Frequency**.

![Add New Data Provider with Garmin and a Personal API key](/screenshots/settings/garmin-add-provider.jpg)

Only Garmin's global site works. Garmin China accounts can't use a key.

| Control                                         | What it does                                                                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Personal API key**                            | The key from Garmin. It's checked once and then stored encrypted                                                                   |
| **Manual Sync** (the sync icon on the card)     | Opens a dialog to import workouts, sleep and daily health for a date range                                                         |
| **Connected to Garmin with a Personal API key** | Shown when you edit the card. The key is never shown again; to change it, disconnect and add Garmin again                          |
| Red notice on the card                          | Garmin no longer accepts the key (it was deleted or it expired). Disconnect, make a new key in Garmin Connect and add Garmin again |

## What comes in

Workouts, plus sleep, steps, weight and the daily health summary. Laps, the route, heart rate zones and sets are imported when a usable original activity file contains them. If the file can't be downloaded or read, the activity summary is kept without those details.

If Garmin sends several weigh-ins for the same day, SparkyFitness saves one weight for that day in [Measurements](/features/measurements#when-two-sources-record-the-same-value).

The key only reads data, so **Send to Garmin** for workouts isn't offered while this connection is in use. Use **Garmin Connect (unofficial)** if you need it.

## If a sync says Garmin's rate limit was hit

Garmin limits how often a key may read data, and every press of Sync counts. When Activities (or another part) reports the rate limit, stop pressing Sync and wait: the message says how long Garmin asked you to wait when it tells us. The rest of the data that already synced is kept, and the next scheduled sync tries again.

## Privacy

The connection belongs only to you. Family access never receives the key or any credentials, and the key is encrypted at rest.

Next step: [External Providers](/features/settings/external-providers).
