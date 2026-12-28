# Hevy

![The Add New Data Provider form with Hevy chosen](/screenshots/settings/providers/hevy.png)

Imports your Hevy workouts, sets and muscle groups.

## Connect

Copy the key from Hevy **Settings → API Key**. Then go to **Settings → Developer & Integrations → Food & Exercise Data Providers**, press **Add New Data Provider**, pick **Hevy** and paste the key. Give it a **Provider Name** and turn on **Activate this provider**, or it saves and never syncs. **Sync entire history on connect** imports every past workout at once. Press **Add Provider**; the first import starts at once.

After **Save** the card shows Hevy and a sync starts, and the workouts appear in the Diary.

If a workout is missing, check the Hevy login and press **Sync**.

## Sync frequency

**Sync Frequency** sits on the add form and on the provider card.

| Choice | When it runs |
| --- | --- |
| Manual | Only when you press **Sync**. This is the default |
| Hourly | Once an hour |
| Daily at 21:00 | Once an evening, in your SparkyFitness timezone. Hevy only |

The daily run needs the server up in the evening, and only a run at or after 21:00 that covers today counts. A missed evening is not repaid the next day. **Sync** works at any time whatever the setting.

## What syncs

Each workout becomes one session with its exercises and sets: reps, weight in kg or lb, warm-up sets, RPE and notes.

**Muscles.** Target and synergist muscles come from the Hevy template, and they feed the muscle reports, the body map and the recovery view. Missing muscles are filled in later; muscles you set yourself are never overwritten. To fill an old import, run **Sync** over your history once.

**Corrections stay.** A later sync updates the same session and keeps your calorie link, notes, edited sets, heart rate and the session name.

**Removals.** After a complete sync, a workout deleted in Hevy is removed here. A workout outside the synced range is kept.

## Link the health recording

A Hevy workout has sets but no measured calories. Open **Link a synced workout** on the entry: the Diary exercise entry on the web, or **Activity Detail** in the app. Pick the Health Connect or Apple Health recording, then choose which calories count: this workout, the synced one, the higher, the lower, the average, or a number you type. Unlink at any time; both entries stay.

## When a workout cannot be matched

Two identical exercise blocks can leave the match unclear. The sync then fails for that workout and names it, so corrections never land on the wrong exercise. To fix it:

1. Note the corrections you want to keep.
2. Delete that imported Hevy workout from the diary.
3. Run the Hevy sync again for a range that covers it.
4. Reapply the corrections, then link the health recording again.

## Automatic sync

When adding or editing a Hevy provider, choose **Manual**, **Hourly**, or **Daily at 21:00** under **Sync Frequency**. New connections default to **Manual**, and existing manual connections stay manual until you change the setting. Keep the provider active to enable automatic sync.

**Daily at 21:00** uses the timezone saved in your SparkyFitness preferences. The server checks hourly and runs the sync at or after 21:00, once per local evening. If an evening attempt fails, a later hourly check can retry before midnight. Only a successful live sync at or after 21:00 whose date range includes the current local day, including a manual sync, counts for that evening. A sync earlier in the day or limited to other dates does not replace the evening run, so today's workouts can still be imported. The server must be running during the evening; missed days are not automatically caught up after midnight.

**Hourly** keeps the existing hourly schedule. You can still use **Sync** manually with any frequency.

Hevy exercise templates also supply the primary and secondary muscle groups used in exercise reports. The importer matches templates by their Hevy ID and fills missing muscle information on your Hevy exercises while preserving populated fields. To add muscle information to workouts imported by an older version, run a full-history sync once so their existing diary snapshots receive the exercise metadata.

Muscle metadata is best effort: if Hevy's template catalogue or a muscle update is unavailable, the workouts still import. Later syncs can fill missing muscles. The catalogue is skipped when all referenced Hevy exercises already have primary muscles, and unchanged library rows are not rewritten. An existing exercise of your own with the same name can be reused without changing its source or muscle fields; global public exercises and other users' exercises are not reused by this importer.

### Heart rate

Hevy records no heart rate. Heart rate from a watch or tracker you wore during the workout is added automatically: average and max heart rate, time in each zone and the heart rate graph, the same as for other workouts. It comes from the readings SparkyFitness already stores from your other sources (for example all-day heart rate from the mobile app, Health Connect, Apple Health or Garmin). One source is used per workout, the one with the most readings, so a watch that reaches SparkyFitness through two sources is not counted twice. A workout gets heart rate once readings have arrived through its end; each sync of its day and each heart rate upload checks again, so readings that arrive later are picked up. Readings that already belong to a workout recorded on the watch are left with that workout. Calories stay as imported.

### Link a Hevy workout to its health recording

Hevy supplies exercises and sets, while a matching Health Connect or Apple Health recording can supply measured calories. In the web diary or the mobile workout details, open **Link a synced workout**, select the recording, and choose which calories count. A Hevy workout with no calorie estimate initially selects the synced recording's calories. You can choose another total or unlink at any time.

Both entries and their original estimates remain available. The link controls their contribution to the daily calorie total; it does not copy heart-rate samples or zones between entries. Matching suggestions help you choose, and linking always requires your confirmation.

Repeated Hevy syncs update the existing session and exercise entries instead of deleting a date range. Their IDs, calorie links, and your calorie, heart-rate, distance, duration, note and set corrections survive, as do edited session names and descriptions. Older Hevy sessions are adopted on their next sync. Sets follow the latest Hevy workout until you change them in SparkyFitness; saving unchanged sets does not stop later provider updates. Editing set distances also preserves the entry's derived total distance; an explicitly supplied total still takes precedence. A failed workout write rolls back that workout's diary changes. After a complete live sync, Hevy workouts missing from the fetched date range are removed locally, while workouts outside that range are retained. A saved diagnostic replay does not remove absent workouts. Exercises removed from an included workout are removed from that session; when none remain, the empty session is removed too. Removing a linked workout clears its calorie link and the separate health recording counts its own calories again.

Exercises are matched by their Hevy template rather than their position, so moving a different exercise earlier in the workout does not transfer its corrections. Distinguishable repeated exercises keep their identity through their previous Hevy details. Otherwise occurrences are matched in order. If changed or removed occurrences, or an older replay without template IDs, cannot be identified safely, that workout's import fails and its stored data stays intact.

Deleting a library exercise while keeping its diary history also preserves Hevy entries, their historical exercise metadata and their corrections on the next sync, including older replay data without template IDs. These diary snapshots stay independent of replacement library entries. Empty legacy sessions left after adopting their entries are removed only when they hold no other diary data or custom annotations. A corrected workout duration stays allocated to its exercise when the order changes, including when a timed exercise moves first.

Re-sent Health Connect and Apple Health recordings update in place and keep their calorie links. A recording absent from the next same-day health import is removed, its link is cleared, and the remaining workout counts its own calories again.

#### Recover from an ambiguous Hevy match

Removing one of two identical exercise blocks in Hevy can make it impossible to identify which local occurrence remains. SparkyFitness keeps the stored workout and reports a failed sync with the affected workout title and date so corrections are not transferred to the wrong exercise. Retrying the same data will keep failing. To replace the affected local workout with Hevy's current version:

1. Record any SparkyFitness-only corrections you want to keep, including notes and edited sets.
2. Delete the affected imported Hevy workout from the SparkyFitness diary.
3. Run Hevy sync again for a date range that includes that workout, or use a full-history sync.
4. Reapply your local corrections and use **Link a synced workout** to restore the Health Connect or Apple Health calorie link.

Deleting the local workout removes its corrections and calorie link. It does not delete the workout in Hevy or the separate health recording; that recording counts its own calories until you link the imported workout again. Other stored workouts are unaffected.

Next step: [External Providers](/features/settings/external-providers) to carry on from here.
