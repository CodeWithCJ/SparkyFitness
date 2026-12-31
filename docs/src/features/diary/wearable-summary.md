# Wearable Health Summary

No picture: the card is empty on our demo until the server runs **Reset sample data**.

The card that shows what your watch or ring measured today. Its title is **Daily Wearable Health Summary**, with the provider's name beside it.

## The tiles

| Tile | What it shows |
| --- | --- |
| Body Battery | The peak and the low, with the charge and drain of the day, and a bar |
| Avg Stress | The average out of 100, and the day's maximum |
| Resting HR | Beats per minute, and the one-minute recovery when the device reports it |
| VO2 Max | ml/kg/min, and the fitness age when the device reports it |
| Readiness | The score out of 100, and the recovery time left |
| Training Load | The acute load, or the weekly load when that is all the device sends, with the acute:chronic ratio or the chronic load |

Only the tiles your device reported appear. A watch without a body battery shows no body battery tile.

## Body Battery & Stress

A second card, **Body Battery & Stress**, draws both measures on one chart: the line is your Body Battery and the bars are your stress. Your sleep and workouts sit under it, so you can see what charged or drained you. It is on the web **Diary** and on the app's **Dashboard**.

| Part | What it shows |
| --- | --- |
| Body Battery | The last reading of the day with its time, and the charge and drain. Its color shows the level: red for low (up to 25), orange for moderate (26 to 50), blue for good (51 to 75) and green for excellent (76 and up). When the device sends only daily totals, the day's peak |
| Stress | The day's average and maximum |
| Chart | The day from midnight to midnight. Bars are blue at rest (0 to 25), then orange that deepens from low (26 to 50) to medium (51 to 75) and high stress (76 to 100). A gap means the watch took no stress reading. On the web, point at the chart to read a moment; in the app, hold the chart and slide your finger |
| Timeline | When you slept, napped and worked out, under the chart |
| Legend | The time spent in each stress band |
| Sleep and workouts | One row for each, with its length and the points it added or used. A workout's number is the Body Battery at its end minus the one at its start. A nap has no number when the device sends none |

The card appears only on days your watch sent one of the two. In the app, go to **Settings → App Settings → Dashboard → Dashboard pages** and tap the page you want to edit. Select **Body Battery & Stress**. To move it, choose a destination under **Move to another page**. To hide it, choose **Remove from page** and confirm. Tap **Done** to save. Keep at least one card on each page.

## Where it comes from

A connected service sends the day's numbers: Garmin, Oura, Fitbit, COROS, Polar, Apple Health or Health Connect. See [External Providers](/features/settings/external-providers).

## When there is nothing to show

A day with no sync says **No wearable data synced for this day** and keeps its place in the layout. The card does not disappear, so the page does not jump between days.

The three scores built from this data have their own page: [Daily Scores](/features/daily-scores).

## Try it first

1. Connect a watch or ring in **Settings → Developer & Integrations → Food & Exercise Data Providers**.
2. Run a sync from the same card.
3. Open the **Diary** and find **Daily Wearable Health Summary**.

You see one tile for each measure your device reported, such as Body Battery and Avg Stress.

If it does not work, a day with no sync says **No wearable data synced for this day** and keeps its place. Check the provider card for a failed sync before you log the numbers by hand.


Next step: [Reports](/features/reports) to carry on from here.
