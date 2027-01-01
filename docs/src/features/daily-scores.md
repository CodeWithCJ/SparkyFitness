# Daily Scores

![The Daily scores card in the web diary, including Morning recovery and Vitals](/screenshots/diary/cards/daily-scores.png)

Three rings for the day on the web Diary and the iOS and Android Dashboard. Each runs from 0 to 100 and is judged against your own recent history. Go back a day to see that day's scores and details.

1. Find **Daily scores** in the web **Diary** or on a mobile **Dashboard** page. To add it on mobile, go to **Settings → App Settings → Dashboard → Dashboard pages**, tap a page, then choose **Add card → Daily Scores**. Resize the card to show a trend and tap **Done** to save.
2. Select a score in the overview to open its breakdown and history. On mobile, you can also use **Details** in the overview or tap the compact card.
3. Use the **Vitals** strip for the readings behind morning recovery. Select it to see their ranges and sources.

## If it does not work

On mobile, empty rings hold the card’s place while scores load. A ring can also be empty when measurements are missing or while SparkyFitness learns your usual range. Check that a device sends sleep, HRV and resting heart rate. The reference requirements for morning recovery and the weekly trend are below.

| Ring | Answers | Needs |
| --- | --- | --- |
| Morning recovery | How recovered do you look after the last night? | Sleep, overnight HRV and resting heart rate |
| Strain | How much did the day ask? | Workouts, or heart rate during the day |
| Sleep | How well did you sleep? | A sleep record from any source |

Missing measurements are marked as unavailable. An actual zero is shown as a score.

**History** shows past scores for the selected day. A missing score is a gap in the line. Select a day to read its value.

## Morning recovery

Around 50 is normal for you. Higher scores indicate better recovery than usual, and lower scores indicate less recovery than usual. Morning Recovery and the seven-night trend use different scales, so their scores cannot be compared directly.

The morning ring uses the last night's sleep and compares its HRV and resting heart rate with your own readings from the same source. The reference takes up to 60 nights and leaves out the most recent seven. The score needs at least 28 reference nights and four of the previous seven with both heart measurements. Sleep shortfall, available night vitals and a morning check-in can also affect the score.

The overview groups the three rings above the available vital readings. Wider web widgets also show a short breakdown below the rings. Open a score for its full breakdown and history. In the breakdown, select a contribution to read how it was worked out.

Below the Morning Recovery score, you can see HRV, resting heart rate, wrist temperature, breathing rate and blood oxygen. The personal range describes your recent readings. It is specific to the source and measurement type, and appears when enough comparable history is available. Garmin reports how far skin temperature was from usual, so a Garmin night shows that difference, for example +0.5 °C. It does not affect the score.

In the Recovery history, each measurement shows its latest available value in the selected period. Select a measurement to see its trend and personal range. The chart follows the latest reading’s source and measurement type. Other dates appear as gaps. For saved mornings, the chart uses the recorded morning measurements. The wrist temperature chart uses absolute readings. Garmin’s difference stays with the daily readings. The web shows 7, 30 and 90 days, and the mobile app shows 7 and 30 days.

Choose **Compare with Strain** to view morning Recovery and daily Strain for the same dates over 7 or 30 days. Both use a 0–100 scale and describe different things: Recovery is relative to your usual morning measurements, and Strain reflects the load recorded for that day. A gap means no score was available. Open the daily values to read both scores for each date.

Breathing rate and blood oxygen use night measurements when available. For Apple Health, a missing night measurement can use the average from the previous completed calendar day. The diary labels these as daily averages. They are compared with earlier daily averages and have one quarter of the night measurement's weight. The morning score keeps the inputs it was fixed with. A daily average that arrives later can be shown separately.

The score is provisional while sleep data syncs. The server can save it from 7:00 a.m. in your local time. At least 90 minutes must have passed since sleep ended and at least 30 minutes since the last change to the sleep record. Retrying an identical Apple Health or Health Connect sleep import leaves that timer alone. The saved morning score stays the same as the day goes on. Deleting a contributing sleep entry also removes its saved morning reading. If a sync has replaced that entry, deleting a different entry leaves the saved reading in place. Deleting synced data for a source removes that source’s saved morning readings. The server saves the morning score only on the local wake date. If sync or an outage prevents saving that day, the history shows a recalculation from the available sleep data. That recalculation can change as new data arrives. The web details show the selected source and the available measurements.

## Recovery over the last 7 nights

This trend appears in the recovery details and exercise reports. The overview labels the seven-night score when it stands in for Morning Recovery on older servers, during baseline learning, when the synced night lacks HRV or resting heart rate, on past days without a morning score, or when the morning score cannot load. The seven-night score uses its own Low, Moderate and High ratings. While sleep data is still syncing, the morning card can show that it is awaiting data.

| Part | Weight | Judged against |
| --- | --- | --- |
| HRV | 45% | The last 7 nights against your usual range |
| Resting heart rate | 30% | The last 7 nights against your usual range |
| Recent sleep | 25% | The last 7 days against your sleep need |
| Training form | none | Shown as context, not scored |

**Your usual range** is the median of the 60 nights before the last 7, give or take half a standard deviation. The band needs 14 nights, and the last-7 average needs at least 3 nights in it. A new device starts its own range: Apple Health reports SDNN, while Garmin and Oura report RMSSD.

High is 70 and above, moderate 45 to 69, low below 45. HRV above your usual, or resting heart rate below it, is never punished.

## Strain

Your day against your own hardest day. The anchor is the 95th-percentile day of the last 90 days, never below 100. With fewer than 14 days of load a default of 250 is used and the ring says it is still learning.

**Load** is minutes in a zone times the zone number. **Lifting** counts from the sets when that gives more: session effort × minutes × 0.5. **All-day heart rate** counts only in zone 2 and above, and adds at most 15% of the anchor. **Brisk walking** also counts outside workouts, from steps per minute: 100 or more a minute counts as zone 2 (CADENCE-Adults, Tudor-Locke et al., 2019), and slower walking counts like zone 1: below 40 steps a minute adds nothing, and from 40 to 99 steps a minute adds one point per 100 steps rather than a full point a minute. Each minute counts once, at the higher of its heart rate and walking credit. Walking is not capped; it joins the 90-day history behind the anchor. A watch workout and a lifting session for the same time count once.

The bands describe the day; they never set a target. Under 10 is rest, 10 to 39 light, 40 to 69 moderate, 70 to 89 hard, 90 and above very hard.

**Walking counts too.** Each day's walking outside workouts is added to that day's load, the same walking load Strain works out from your steps (brisk and slower walking as above, from the source with the most steps that day). It feeds the Training Load card (this week, the 4-week average and the ratio; the response's `acuteWalking` says how much of this week was walking) and the fitness / fatigue / form curve behind Recovery and the training calendar. So two days of 20,000 and 12,000 steps with no workout now show up as a bigger week and as fatigue, not as nothing. Walking is never counted twice with a workout: steps recorded during a workout, or inside a logged workout's time, are left out. It is the same daily figure Strain adds to your anchor history, so the three views never disagree about a day's walking. A day with at least 60 points of walking (about 30 minutes brisk, or 6,000 slower steps) is not a rest day in "days since your last session"; an ordinary day of moving about the house still is.

A big walking week shows through form beside the recovery trend and can contribute to the **overreaching** note (HRV up, resting heart rate down and tired form). Walking load has no direct weight in either recovery score.

## Sleep

Every night gets a SparkyFitness score, from any source. A device's own score is kept beside it, and the screen shows the device's number when there is one, labelled with the source. Sparky's score stands in for a night the source did not score.

| Part | Weight | Full marks |
| --- | --- | --- |
| Time asleep | 45 | At your sleep need, and a need under 7 hours is read as 7 |
| Regular schedule | 25 | Mid-sleep spread of 30 minutes or less over the last 7 nights |
| Interruptions | 20 | Little awake time and few awakenings, or efficiency when only that is known |
| Deep and REM | 10 | Deep 10 to 25% and REM 15 to 30% of sleep |

A part with no data drops out and the rest are rescaled, so a source without sleep stages is not marked down. The score is worked out when the night is saved.

## The formula

```
raw load = workout load + all-day load (heart rate or walking)
strain   = 100 × ln(1 + 4 × raw load / anchor) / ln(1 + 4), at most 100
```

Workout load is the Edwards method: minutes in each heart-rate zone times the zone number. A workout with no heart rate counts as moderate. Lifting keeps heart rate low, so it is counted from the sets when that gives more: session effort × minutes × 0.5, where a set's effort is `10 − RIR`, else its RPE, and a working set with neither counts as RPE 8. A watch workout and a logged lifting session for the same time count once.

## Seven-night recovery caps

The score is held at 69 or below when the HRV part or the resting rate part falls below 40. Respiration more than 2 standard deviations above your usual, or skin temperature above it two nights running, caps the score too. They are warnings, never diagnoses. A measure shows **Learning** until it has 14 baseline nights.

## Training load

Recovery, strain and sleep sit beside a training-load card that compares this week with your usual week. The acute:chronic ratio is descriptive: it says how the week compares, not whether you are at risk. Walking outside workouts counts too, the same walking Strain counts, so a 20,000-step day with no logged workout shows in the load. A walk you logged as a workout is counted once, by the workout. Steps already synced count from the next time the reports load; no resync is needed.

## API and upgrading

Morning recovery and its history use `GET /api/reports/recovery-v4`. Strain, Sleep and the weekly recovery trend use `GET /api/reports/daily-scores`. The Strain and Sleep charts, and the Strain line in the morning recovery comparison, use the daily-scores range endpoint (at most 31 days). The sleep-quality score is worked out when the night is saved.

## What it is not

The scores describe your own recent data. They are for tracking sleep and training trends, and have no diagnostic or injury-prediction use.

Next step: [Reports](/features/reports) to carry on from here.
