# Running Trends

![The Reports page](/screenshots/reports/reports.png)

How your running is going over the last twelve weeks, from the runs you already logged or imported. There is nothing to set up.

1. On the web, open **Reports → Exercise Progress**.
2. Choose **Cardio & GPS** in the view switcher.
3. In the app, open **Exercise Statistics** and choose **Cardio**.

You see the Running Trends cards at the top of the view. They show once you have a run in the last twelve weeks.

| Card                    | What it shows                                                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| This week               | The distance so far, against the average of the four weeks before it. Weeks start on your first day of the week (**Settings → Preferences → Start Day of the Week**), Monday if you have not set one   |
| Weekly bars             | Twelve bars, oldest to newest, with the current week marked                                                                                                                                            |
| Longest run             | Your longest single run in the window                                                                                                                                                                  |
| Efficiency              | How far you run per heartbeat, earlier weeks against recent ones                                                                                                                                       |
| Pace by Heart Rate Zone | Your average pace each month on runs in Zone 2 and Zone 3, for the last four months, and whether you are getting faster at the same effort. Labelled warm-up, recovery and cool-down laps are left out |

**Efficiency** compares your earlier weeks with your recent ones, on runs of 20 minutes or more that have a heart rate. It needs two such weeks in each half of the window. A positive figure means more ground for the same effort, which is a sign of improving fitness. It shows a dash until there is enough data.

**Race estimates** give a 5K, 10K, half marathon and marathon time from your running records. A distance you hold a record for shows the record; the others scale your nearest record with Riegel's formula, time × (distance ÷ record distance) to the power 1.06. A distance more than eight times longer than your longest record is not estimated, so a 5K record gives no marathon time.

The estimates are a guide. They run optimistic for a distance you have not trained for, and hills and heat are not in the formula.

Only runs count. Walks, rides, hikes and gym cardio are left out, and so are runs with no distance. Runs can come from SparkyFitness or from any connected app, and distances follow your kilometre or mile setting. For paces that follow your current fitness rather than these runs, take a [fitness test](/features/exercises/fitness-tests).

**Running pace.** A structured Garmin run labels each lap as warm-up, active, recovery, rest or cool-down. Open the run (on the web, from **Workout Activity History & Maps**) to see its running pace over the active laps only, so a walking warm-up does not slow it. **Avg Pace** still covers the whole run, and a run with no lap labels shows no running pace.

## Time in Zone 2

Under **Heart Rate Zones** on the same runs, one line says how much of the running was in Zone 2, above it and below it. Walking laps are left out, so they cannot make a hard run look easy. **Pace by Heart Rate Zone** shows whether your Zone 2 pace improves from month to month.

The line needs a heart rate for at least half of the running, and zones. If the run was stored with its own zones, as Garmin runs are, the line uses those, so it always agrees with the zones chart above it. Otherwise it needs your own zones (a date of birth, a max heart rate or custom zones).

**Running in Zone 2, last 12 weeks** draws the same share for each week, on the web and in the app. The figure at the top is your latest week with such a run. On the web, point at a bar for that week's split. Every week is measured against the zones you have now, so changing them changes the earlier bars too.

## Everywhere you have been

On the web, the same **Cardio & GPS** view has one map with every GPS activity you have: runs, rides, walks and hikes. Each one is a thin, see-through line, so the streets you use most look strongest. The map opens on the area where you are most active.

| Control | What it does |
| --- | --- |
| **Sport** and **Year** | Narrow the map. The line under them counts what is shown, such as "412 activities, 2,130 mi". |
| **Highlight the last 90 days** | Draws your recent activities in a second colour. |
| **Hide my home** | Leaves out 200 m around where each activity started and ended, for screenshots. |
| **Click a line** | Lists the activities that went there, newest first. Choose one to open it. |

**Only you can see this map.** It shows where you live, so nobody acting for you in [family sharing](/features/family-friends-sharing) sees it, whatever you share with them. Like the other maps, the background comes from OpenStreetMap, which sees the area you look at but not your activities.

**Hide my home** is for screenshots. It leaves out 200 m around where each activity started and ended, also when the route comes back past it. An activity that started somewhere else and passes your home still shows it, so check the picture before you share it.

**In the mobile app** the same map is under **Library → Routes → My map**. It draws each street once, in a stronger colour and a wider line the more often you use it. **Tap a line** to list the activities there. The background comes from the map your phone already uses for routes: Apple Maps on an iPhone, and OpenStreetMap or Google Maps on Android. The app does not keep this map for offline use.

The lines are simplified, and a line stops where the GPS signal was lost instead of cutting straight across. A workout you linked from two sources is drawn once. After an update, older activities are added a few at a time, and the card says how many are left.

## If it does not work

The cards are missing. That means no run falls in the last twelve weeks: walks, rides and runs without a distance are left out. Log or import a run, then open the page again.

An activity is missing from the map. It has no GPS route: indoor workouts do not have one, and an app may not have shared it.

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
