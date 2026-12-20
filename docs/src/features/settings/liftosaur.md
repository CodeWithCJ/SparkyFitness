# Liftosaur

Imports workouts and body measurements from [Liftosaur](https://www.liftosaur.com). Liftosaur needs a **Pro** subscription to make an API key.

![The Add New Data Provider form with Liftosaur chosen](/screenshots/settings/providers/liftosaur.png)

## Get the key

In the Liftosaur app open **Settings → API Keys** and make a key. The key starts with `lftsk_`.

![The API keys screen in Liftosaur](/liftosaur_api_keys.jpg)

## Connect

In SparkyFitness go to **Settings → Developer & Integrations → Food & Exercise Data Providers**, press **Add New Data Provider**, pick **Liftosaur** and paste the key. Give it a **Provider Name**, turn on **Activate this provider**, and turn on **Sync entire history on connect** if you want all of your history at once. Then press **Add Provider**.

After **Save** the card shows Liftosaur and a sync starts.

If nothing arrives, check the API key and that your lifts are logged in Liftosaur.

## Workouts

Each workout becomes one session with its sets: reps, weight, warm-up sets, RPE and notes. Presets group them in the Diary. An assisted set keeps its negative weight.

**Muscles.** Liftosaur names the target and synergist muscles, and they feed the muscle reports, the body map and the recovery view. Its fine groups merge into SparkyFitness ones: front, side and rear delts become shoulders, and abs and obliques become abdominals. Hip flexors are left out. Muscles fill once, and muscles you set here are never replaced.

## Measurements

Weight, body fat, neck, waist and hips go to your check-in measurements. Chest, shoulders, biceps, calves, thighs and forearms go to custom categories of the same name. Only the right-side value of a limb is imported.

## Sync

**Sync Frequency** starts at **Manual**. Set it to **Hourly** or **Daily** on the card for automatic syncs. **Sync** imports right away, and **Sync Range** imports the dates you pick.

## Privacy

The key is encrypted at rest and is never shared through family access.

## Prerequisites

- A [Liftosaur](https://www.liftosaur.com) account.
- An active **Liftosaur Pro** subscription (required by Liftosaur to generate API keys).

### 1. Generate an API Key in Liftosaur

1. Open the Liftosaur app or web interface.
2. Tap the **Me** tab at the bottom right and select **API Keys**.
3. Under **Create New Key**, enter a key name (such as `Sparky`) and tap **Create**.
4. Tap **Copy** next to your newly created key (keys begin with `lftsk_...`).

![Liftosaur Settings Menu](/liftosaur_me_settings.jpg)


### 2. Connect in SparkyFitness

1. In SparkyFitness, navigate to **Settings → Developer & Integrations → Food & Exercise Data Providers** (or **Food & Exercise Data Providers**).
2. Click **Add New Data Provider** and select **Liftosaur**.
3. Paste your **Liftosaur API Key** (`lftsk_...`).
4. (Optional) Toggle **Full sync on connect** if you wish to import your entire historical Liftosaur workout and measurement log immediately.
5. Click **Save**.

![Liftosaur External Provider Settings](/liftosaur_integration_ui.png)

### Workouts & Exercises
- **Workouts**: Workouts completed in Liftosaur are automatically parsed and imported into SparkyFitness.
- **Sets, Reps, and Weights**: Completed sets, warmup sets, repetitions, weights (kg/lb), RPE, and notes are preserved. Reusable workout presets and session entries are created so workouts group cleanly in your Diary.
  - Assisted sets, which Liftosaur logs with a negative weight (an assisted pull-up at -20 kg, say), are kept with that weight. An exercise the import created becomes a bodyweight exercise the first time it has one; on an exercise from your own library that is not a bodyweight exercise, those sets are imported without their weight.

- **Muscles**: Each exercise gets the target and synergist muscles Liftosaur assigns it, including any muscle changes you made to that exercise in Liftosaur, so Liftosaur workouts count toward the muscle-group reports, body map and recovery view. Liftosaur's finer muscle groups are combined into SparkyFitness's (front, side and rear delts become *shoulders*, abs and obliques become *abdominals*); hip flexors have no SparkyFitness equivalent and are left out.
  - Muscles are filled in once, when an exercise first syncs or while it has none. Muscles you set on the exercise in SparkyFitness are never overwritten, and later muscle changes in Liftosaur are not copied over an exercise that already has muscles.
  - Liftosaur custom exercises Liftosaur cannot describe stay without muscles; you can set them by editing the exercise in SparkyFitness.
  - Diary entries keep the muscles the exercise had when they were synced. Workouts synced before muscles were supported get them when they are synced again: use **Sync Range** over your history (or a full sync) once.

![Liftosaur Exercise Diary Entry](/liftosaur_exercise_log.png)

- **Heart rate**: Liftosaur records no heart rate. Heart rate from a watch or tracker you wore during the workout is added automatically: average and max heart rate, time in each zone and the heart rate graph, the same as for other workouts. It comes from the readings SparkyFitness already stores from your other sources (for example all-day heart rate from the mobile app, Health Connect, Apple Health or Garmin). One source is used per workout, the one with the most readings, so a watch that reaches SparkyFitness through two sources is not counted twice. A workout gets heart rate once readings have arrived through its end; each sync of its day and each heart rate upload checks again, so readings that arrive later are picked up. Readings that already belong to a workout recorded on the watch are left with that workout. Calories stay as imported.

### Body Measurements
- **Measurements**: Body weight and measurement entries logged in Liftosaur are automatically imported into SparkyFitness.
- **Which ones**: weight, body fat, neck, waist and hips map to your check-in measurements; chest, shoulders, biceps, calves, thighs and forearms map to custom measurement categories of the same name.
- **Left and right**: SparkyFitness keeps one value per limb measurement, so the right-side value from Liftosaur is the one imported (for example, Liftosaur's `bicepRight` becomes `Biceps`). Left-side values are not imported.

## Sync Schedule & Manual Controls

- **Automatic Hourly Sync**: SparkyFitness schedules a background synchronization task every hour for all active Liftosaur providers.
- **Sync Now**: Click **Sync Now** on the Liftosaur provider card at any time to trigger an immediate sync.
- **Sync Range**: Click **Sync Range** to selectively import data within a custom date range.

## Privacy & Security

::: warning
**Strictly Private**:
* Liftosaur credentials and personal workout data are strictly private (`is_strictly_private = TRUE`) and are **never** shared with delegates, family, or friends through account sharing permissions.
* Credentials are encrypted at rest using AES-256-GCM.
* All network communication with Liftosaur is strictly verified over HTTPS.
:::

## Contributing Mock Data

We are constantly working to improve external integrations. If you notice workout data formatted unexpectedly or encounter issues with unique exercise routines, you can help by providing anonymized Liftohistory or API mock data.

Join the **CodeWithCJ** community on [Discord](https://discord.gg/vcnMT5cPEA) and reach out to help improve the integration!

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
