# Daily Scores

Three rings for the day, on the Diary and on the app's Dashboard. Each runs from 0 to 100 and is judged against your own recent history, not an age table. On the Dashboard and the Diary, go back a day to see that day's scores and its details.

1. Open the **Diary** and find the **Daily scores** card.
2. Press **What moved them** under a ring.
3. Read the parts that built the number.

## If it does not work

A ring with no data, or one that stays on **Learning**, means no device data arrived yet. Check that a device sends HRV, resting heart rate or sleep; 14 nights are needed before the score is judged.

![The Daily scores card: Recovery, Strain and Sleep](/screenshots/diary/cards/daily-scores.png)

| Ring | Answers | Needs |
| --- | --- | --- |
| Recovery | How recovered do you look this morning? | Overnight HRV or resting heart rate |
| Strain | How much did the day ask? | Workouts, or heart rate during the day |
| Sleep | How well did you sleep? | A sleep record from any source |

**What moved them** opens the parts behind a score. A score with no data says no data. It is never 0.

Above the parts, **History** draws the open score over the last 7 or 30 days, ending on the day you are looking at. A day with no score is a gap in the line, never a 0. Tap a day (web: point at it) to read its number.

## Recovery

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

Recovery itself still scores only your body (HRV, resting heart rate and sleep). A big walking week shows there through form, which is shown beside the score and feeds the **overreaching** note (HRV up, resting heart rate down and tired form), not through a weight of its own.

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

## Recovery caps

The score is held at 69 or below when the HRV part or the resting rate part falls below 40. Respiration more than 2 standard deviations above your usual, or skin temperature above it two nights running, caps the score too. They are warnings, never diagnoses. A measure shows **Learning** until it has 14 baseline nights.

## Training load

Recovery, strain and sleep sit beside a training-load card that compares this week with your usual week. The acute:chronic ratio is descriptive: it says how the week compares, not whether you are at risk. Walking outside workouts counts too, the same walking Strain counts, so a 20,000-step day with no logged workout shows in the load. A walk you logged as a workout is counted once, by the workout. Steps already synced count from the next time the reports load; no resync is needed.

## API and upgrading

The figures come from `GET /api/reports/daily-scores`, and the app and the website draw the same numbers. The History charts read `GET /api/reports/daily-scores/range?start=YYYY-MM-DD&end=YYYY-MM-DD` (same permission, at most 31 days), which returns each day's three headline scores (`score`, `status`, and for Sleep `scoreSource`); Strain's 90-day history is read once for the whole range. A night's score is worked out when the night is saved, so older nights keep the score they had.

## What it is not

Not a diagnosis, and no way to predict illness or injury. The scores do not compare one person with another, and the training-load ratio is descriptive: nothing says "danger". The figures come from `GET /api/reports/daily-scores`.

Next step: [Reports](/features/reports) to carry on from here.
