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
