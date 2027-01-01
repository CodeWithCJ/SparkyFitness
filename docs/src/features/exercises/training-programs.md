# Training Programs

![The Training programs page with its plans](/screenshots/exercises/training-programs.png)

Follow a run, walk or ride plan that builds up week by week. Pick a program, start it, and SparkyFitness keeps your place, shows when each workout falls and puts the workout in your Diary on the days you train.

The same program is on web and mobile. It is stored on your account, so a change on one device (or by the Sparky assistant) shows on the other. A program is personal: someone acting on your behalf cannot see or change it.

---

## Finding it

- **Web:** open the **Exercises** page and use **Open training programs** in the **Training programs** section, or go to `/exercises/training-programs`.
- **Mobile:** **Library > Training programs**.

Training programs are personal. They are not available while you are acting on behalf of a family member, and a delegate cannot see or change yours.

## Starting a program

With no program yet, the page lists the built-in programs with a short description, how the weeks are laid out, and what week 1 looks like. They run from walking for fitness and return-to-running plans, through 5K and 10K plans, to half marathon and marathon plans, and two [riding programs](#riding-programs).

Some programs come in two versions. Use **3 runs a week** or **4 runs a week** on the card to choose; the four-run version adds a short easy run so the long run is a smaller share of your week.

1. Choose **Start program** on a program.
2. Pick when the first workout is: **Start today**, or pick a later date and choose **Start on that date**.

If you already have a program, choosing a different one asks first. Switching starts the new program at week 1 and switches it on; your place in the old one is not kept, but your run days, first day and goal date stay.

The programs you made in the mobile app appear under **Your plans** and start the same way. Create and edit your own plans in the mobile app, or ask Sparky in the chat to write one, such as "Write me a 6-week hill plan". Sparky shows the workouts first and saves only after you agree. The race plan builder is in the mobile app only for now.

You can also ask Sparky to change your running goals: your race day, its distance and your weekly distance.

Training for a race further away? A [season plan](/features/exercises/season-plan) lines up several programs that lead to it.

## Riding programs

| Program         | Length                  | Longest ride |
| --------------- | ----------------------- | ------------ |
| Start riding    | 8 weeks, 3 rides a week | 1 hour       |
| Build endurance | 8 weeks, 3 rides a week | 2 hours      |

Each week has mostly easy riding and one harder day. Every step is held to a heart rate zone, and shows watts as well when a [threshold power](/features/exercises/gps-activity-recording#cycling-power) is set or can be estimated, so you do not need a power meter. There are no pace targets.

- A ride program is not sent to Garmin, and is not offered on the watch.
- It cannot be copied into your own plan, and it shows no fitness tests, running goals or race paces.
- An older app, one that only knows runs and walks, shows no program while you follow a ride.

## Following the program

Once a program is running, the top of the page shows the program card:

- **Today's workout** and your place, such as "Workout 4 of 27 done". A change Sparky or you made to the plan in the last two weeks is shown under it.
- **Mark workout as done** moves on to the next workout. Use it when you did the workout somewhere else; the web app does not record runs itself. The server only moves on if that workout was the one due, so pressing it twice does nothing extra.
- **Skip** moves on without doing the workout. **Start over** goes back to the first workout.
- **Choose a different workout** jumps to any workout, to repeat one or start further in. Finished workouts are ticked.
- The switch at the top turns the program on or off. Off keeps your place but stops the Diary offering workouts.

### Strength beside your runs

![The Add strength for runners line](/screenshots/exercises/cards/runner-strength-hint.png)

While you follow a run program, a line under the card suggests **Add strength for runners**: two short lifting sessions a week placed around your runs. **See the program** (on mobile, the line itself) opens the [strength programs for runners](/features/exercises/workout-programs#strength-for-runners). The line goes away once you open or hide it.

### Schedule

- **Run days** are the weekdays you plan to train. The Diary shows the workout on those days, one workout per day. A workout you miss is not skipped: it stays due and the dates after it move along. Leave the days empty to be offered the next workout every day.
- **First workout** sets the first day the Diary offers a workout. Nothing shows before it.
- **Goal date** is optional, for example a race day. Nothing is scheduled after it, and the schedule says whether the program fits before it.

## The schedule and calendar

Below the card, **Schedule** lays the workouts on a month view:

- Days with a finished workout are green, the workout that is due is blue, and workouts still to come are a lighter blue. Select a day to see its workouts.
- With run days chosen, it shows the day the program **finishes** and, with a goal date, whether you are **on track** or finish after it.
- **Coming up** lists the next workouts and their dates.

### Catching up

If the last workout would fall after your goal date, the schedule offers to skip the fewest of the next workouts that makes it fit, for example "Skip 2 workouts". At most 3 are skipped and the last workout (the race, in a race plan) is never skipped. If more than that is needed, it only tells you how many workouts do not fit, so you can add run days or move the goal date. Nothing changes until you press the button.

## In the Diary

On a day the program has a workout for you, the **Exercise** card in the Diary shows it in the style of a scheduled workout plan:

- **Scheduled Today** on a run day, with a **Mark as done** button.
- **Scheduled** on a later day, showing what is coming.
- **Up next** when you have not chosen run days.

Nothing shows before the first day, on your days off, after the goal date, once today's workout is done, or when the program is off or finished. **Open program** goes to the training programs page.

## Time off

Sick, away, or need a break? **Take time off** on the program page holds your place, moves the later dates along and, when you are back and an easier return applies, offers it as a choice next to carrying on as planned; otherwise it simply carries on as planned. See [Time Off From Training](/features/exercises/time-off).

## If it does not work

The Diary shows no workout. Check two things: the switch at the top of the program card is on, and today is one of your **Run days**. Leave **Run days** empty to be offered the next workout every day.

## Sending a workout to a Garmin watch

With Garmin Connect linked (Settings → External Providers), the next workout of your program can be sent to Garmin Connect as a structured workout, scheduled on today's date. Garmin Connect then delivers it to your watch with its next sync, and it appears under Training → Workouts on the watch, with its warm-up, run, recovery and cool-down steps. Steps with your own pace or heart-rate range carry it as the step's target. A Zone 2 run or recovery step carries your Zone 2 range from [Heart rate zones](/features/exercises/heart-rate-zones) when it can be worked out (it needs your heart-rate settings or date of birth), so the watch warns you when you leave it; an outdoor pace target takes priority, and warm-up and cool-down steps carry no automatic range. If you change your zones, send the workout again. A step set in metres (such as 400 m repeats) ends on distance on the watch, and identical work and recovery pairs are sent as one repeat block, so a 6 × 400 m session shows as a single "repeat 6" step. A finished run syncs back through the normal Garmin sync.

When that run syncs back, Sparky marks the program workout done for you and links it to the run in your diary. This happens when the run was recorded from the workout Sparky sent, that workout is the next one in your program, and the run covers at least 80% of it before the cool-down. Each run is checked once, when it first syncs, up to 7 days after the run, so going back to repeat a week never counts an old run again. If you ran a different workout first, stopped early or renamed the run on Garmin, use **Mark as done**.

In the Diary, the program's banner shows a **Send to Garmin** button on the day the next workout is due. **Send week to Garmin** puts every workout your program schedules in the next 7 days on your Garmin calendar, each on its day (with no weekdays chosen the week button is not shown; use **Send to Garmin** to send the next workout for today). Sending again, from either button, replaces the workout on Garmin instead of adding a copy, and does not schedule it twice on the same day. The API is `POST /api/integrations/garmin/push-run-week` (optional `{ "indoor": true }`). You can also call `POST /api/integrations/garmin/push-run-workout` (optional body `{ "date": "YYYY-MM-DD", "indoor": true }`). Garmin Connect has no walking workout type, so a walking program is sent as a running-type workout. A ride program is not sent.

The program calendar (on the web's training program page and in the app's run program screen) has **Send all to Garmin** and **Send all indoor runs to Garmin** buttons that put the remaining workouts on your Garmin calendar at once, each on the day the calendar shows, up to the program's goal date (a workout that would fall after it is not sent). They need run days to be chosen. Garmin takes at most 14 workouts per request, so a long program is sent in batches; sending again replaces the workouts rather than duplicating them. Over the API this is `POST /api/integrations/garmin/push-run-week` with `{ "scope": "program" }` (optionally with `"indoor": true`). The app remembers, on that phone or browser only, the last day it sent, so the Diary stops offering **Send to Garmin**, **Send indoor run to Garmin** and **Send week to Garmin** through that day and the calendar says when the program was sent. Sending all again still works and replaces the workouts.

For a treadmill run, use **Send indoor run to Garmin** instead. A treadmill makes the watch's pace unreliable (it comes from the wrist or a foot pod, not GPS), and Garmin workouts cannot take a treadmill speed per step, so the treadmill version leaves pace targets off and keeps heart-rate targets. Removing a pace target does not change how the step ends: a step set in metres still ends on distance and a timed step on time. Indoors the watch works out speed from its accelerometer, which calibrates itself and gets better after a few outdoor GPS runs, so once it is calibrated the regular **Send to Garmin** pace targets may be accurate enough. Holding the treadmill handrails reduces that accuracy, so lean on heart rate if you do.

### Strength workouts

A saved workout (Exercises → Workout presets) can be sent the same way: on the web open its **⋯** menu and choose **Send to Garmin**; in the app tap **Send to Garmin** on the workout's screen. A workout that contains a weighted carry (an exercise logged by weight and distance) cannot be sent, because Garmin strength steps have no distance. It is scheduled for today as a Garmin strength workout with each exercise's sets, reps, weights and rest. Exercise names are matched to Garmin's own exercise list (for example "Lat Pulldown" becomes Garmin's Lat Pull-down). Anything Garmin has no match for is sent as a generic step with your exercise's name as a note, and Sparky tells you which ones. Sparky remembers which exercise it sent, so when the workout syncs back the sets are logged under that same exercise, even where Garmin spells it differently. If one send holds two exercises that Garmin has a single name for, Sparky can't tell them apart and logs both under Garmin's name. Across separate sends the last one wins: if two workouts sent later hold different exercises with the same Garmin name, both sync back under the exercise sent last. The API is `POST /api/integrations/garmin/push-strength-workout` with `{ "preset_id": "…", "date": "YYYY-MM-DD" }`.

### Weekly workout plans

A weekly workout plan (Exercises → Workout plans) can be sent in one go: choose **Send next 4 weeks to Garmin** in the plan's **⋯** menu on the web, or on the plan's screen in the app. Each saved workout in the plan is scheduled on its weekdays for the next four weeks, never past the plan's end day, so a plan that puts Lower A on Monday and Thursday puts it on both days every week. A workout is uploaded once however many days it is on, and sending again replaces it by name and does not schedule a day twice. Single exercises added straight to a plan (not saved workouts) and sequential plans, which have no weekdays, are not sent, and a saved workout with a weighted carry (weight and distance) is skipped as a whole. The API lists the skipped workouts under `skipped`, but the web and the app do not show their names, and if every workout is skipped nothing is sent. The API is `POST /api/integrations/garmin/push-strength-plan` with an optional `{ "plan_id": "…", "weeks": 4 }` (`weeks` is a whole number from 1 to 12); with no `plan_id` it sends every weekly plan active today.

Garmin keeps one workout per name, so two saved workouts with the same name replace each other on Garmin, and so does a workout you made yourself in Garmin Connect with the same name. Give them different names.

## Related

- [GPS Activity Recording](/features/exercises/gps-activity-recording): record the workout on your phone.
- [Interval & WOD Workouts](/features/exercises/interval-wod-workouts)
- [Running Trends](/features/exercises/running-trends)

Next step: [GPS Activity Recording](/features/exercises/gps-activity-recording) to carry on from here.
