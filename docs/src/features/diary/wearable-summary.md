# Wearable Health Summary

The **Wearable summary** card shows readings from your watch or ring for the selected day. The name beside the title identifies the source of all readings on the card.

![Wearable summary with daily Body Battery range, stress, heart rate and training readings](/screenshots/diary/cards/wearable-summary.png)

## The tiles

| Tile | What it shows |
| --- | --- |
| Body Battery | The low and peak for the day, with points charged and drained when available. The bar spans the daily range. |
| Avg Stress | The average out of 100, with the day's maximum when available. If only the maximum is available, the tile is called **Max Stress**. |
| Resting HR | Resting heart rate in beats per minute, with one-minute heart rate recovery when available. If only recovery is available, the tile is called **1-min HR recovery**. |
| VO₂ Max | ml/kg/min, with fitness age when available. If only fitness age is available, it has its own tile. |
| Readiness | The score out of 100, with recovery time when available. If only recovery time is available, it has its own tile. |
| Training Load | The first available reading in order of acute load, weekly load, chronic load and acute-to-chronic ratio. Other available readings appear below it. |
| Running fitness | Endurance, hill score or lactate threshold. Open **Running details** for additional readings. |

**Available readings.** Only reported readings appear. If your device provides estimated race times, look under **Race predictions** or **Running details**. On a day with only predictions, the times appear directly on the card.

## Body Battery & Stress

**Reading the chart.** The **Body Battery & Stress** card draws both measures on one chart: the line is your Body Battery and the bars are your stress. Your sleep and workouts sit under it, so you can see what charged or drained you. It is on the web **Diary** and on the app's **Dashboard**.

| Part | What it shows |
| --- | --- |
| Body Battery | The last reading of the day with its time, and the charge and drain. Its color shows the level: red for low (up to 25), orange for moderate (26 to 50), blue for good (51 to 75) and green for excellent (76 and up). When the device sends only daily totals, the day's peak |
| Stress | The day's average and maximum |
| Chart | The day from midnight to midnight. Bars are blue at rest (0 to 25), then orange that deepens from low (26 to 50) to medium (51 to 75) and high stress (76 to 100). A gap means the watch took no stress reading. On the web, point at the chart to read a moment; in the app, hold the chart and slide your finger |
| Timeline | When you slept, napped and worked out, under the chart |
| Legend | The time spent in each stress band |
| Sleep and workouts | One row for each, with its length and the points it added or used. A workout's number is the Body Battery at its end minus the one at its start. A nap has no number when the device sends none |

**Dashboard settings.** The card appears only on days your watch sent one of the two. In the app, go to **Settings → App Settings → Dashboard → Dashboard pages** and tap the page you want to edit. Select **Body Battery & Stress**. To move it, choose a destination under **Move to another page**. To hide it, choose **Remove from page** and confirm. Tap **Done** to save. Keep at least one card on each page.

## Where it comes from

**Data sources.** A connected service sends the day's numbers: Garmin, Oura, Fitbit, COROS, Polar, Apple Health or Health Connect. See [External Providers](/features/settings/external-providers).

**Earlier readings.** For VO₂ max, fitness age, endurance, hill score, lactate threshold and race predictions, a record for the selected day can use the latest earlier reading from the same provider when that day's value is missing.

## When there is nothing to show

**Missing card.** The web Diary shows the card only when it has a reading to display for the selected day.

**Related scores.** See [Daily Scores](/features/daily-scores) for the three scores built from this data.

## Try it first

1. Connect a watch or ring in **Settings → Developer & Integrations → Food & Exercise Data Providers**.
2. Run a sync from the same card.
3. Open the **Diary** and find **Wearable summary**.

**Expected result.** You see one tile for each measure your device reported, such as Body Battery and Avg Stress.

**Sync troubleshooting.** If the card is missing on a day you expected readings, check the provider card for a failed sync.


**Next step.** Open [Reports](/features/reports).
