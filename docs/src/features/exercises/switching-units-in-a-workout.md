# Switching Units in a Workout

![A bench press card with the weight unit shown as LB](/screenshots/exercises/cards/unit-switch.png)

Log a workout in lb while your setting says kg, or a run in miles on a kilometre account. One tap switches every exercise of the workout. The app is the only place with the switch. Values are still saved in kg and km.

## Switch the workout

1. In the app, open an active workout, the Add Workout or Edit Workout form, a preset form, or Add Activity.
2. Tap the unit in the column header of any exercise, such as **KG**. It turns to **LB** in the accent colour with a small swap arrow, on every exercise.
3. Type your numbers in that unit.

| Control                       | What it does                                                                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **KG / LB** chip              | Switches every exercise in the workout between kilograms and pounds. The rows, **Prev** column, grey suggestions, warm-ups, plates, progression and 1RM follow |
| **KM / MI** chip              | Switches the distance of every exercise between kilometres and miles                                                                                           |
| **Carries**                   | The weight and the distance switch together: kg and metres, or lb and yards. Either chip does both                                                             |
| Exercises with their own unit | Have no **KM / MI** chip and stay in that unit. See below                                                                                                      |
| Exercises you add later       | Start in the unit the workout is in now. Replacing an exercise keeps it                                                                                        |
| Switched marker               | The accent colour and the arrow show that the workout differs from your setting                                                                                |
| Back to the setting           | Tap the chip again, on any exercise. In a form, a value you did not touch returns to exactly what it was                                                       |

Converting a typed value keeps it the same weight: 60 kg becomes 132.3 lb, and back to 60 kg. A value you change after switching is read in the new unit.

## Give one exercise its own distance unit

A rowing machine that counts metres and a treadmill that counts miles can each keep their unit, whatever your setting says. This works on the website and in the app, for exercises that log a duration and a distance.

1. Open the exercise in your library and edit it. For an exercise you do not own, duplicate it first.
2. Set **Distance unit** to **Kilometers (km)**, **Miles (mi)** or **Meters (m)**, and save.

**Same as my settings** goes back to your account's unit. Distances are still saved in km, so workouts you already logged only look different.

## Type a time as minutes and seconds

Cardio durations read as minutes and seconds, such as **7:30**, or **1:02:30** past an hour.

- **Website**: type `7:30`. A plain number is still minutes, so `7` is 7:00 and `7.5` is 7:30.
- **App**: type only the digits, which fill in from the right. `730` is 7:30 and `3000` is 30:00.

## Set targets for a run or ride

A cardio exercise in a workout preset can say how far, how long, how fast and how hard, such as 1.5 mi in 12:00 at RPE 8. Every field is optional.

| Control                               | What it does                                                                                                   |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Duration** and **Distance**         | The planned time and distance. A workout started from the preset offers them, ready to keep or correct         |
| **Target pace**                       | Minutes and seconds per km or mile, in the exercise's own unit. An exercise in metres uses your account's unit |
| **Target RPE**                        | How hard it should feel, from 1 to 10                                                                          |
| **Target** line (during the workout)  | Shows the plan under the set. A set with a target RPE also has a field for how hard it felt                    |
| **Planned → actual** (logged workout) | The plan next to what you did, with the difference. Pace is worked out from your time and distance             |
| **not logged**                        | You recorded nothing for that target                                                                           |

On the website, a plan's cardio exercises have the same fields. In the app, a plan keeps the targets set on the website or in its preset. Changing a preset later does not change the targets of workouts you already logged, and a set you add during a workout has no target.

## What the switch does not change

- It never changes **Settings**. The setting still says kg.
- It lasts until you finish or discard the workout, or save or discard the form. A new workout starts in your setting again.
- An open workout keeps it if the app restarts. A draft form keeps it too.
- A saved workout or preset opens in your setting, with the same weights.
- **Plate calculator**: your saved plates stay as they are. When a switched workout's plates are in the other unit, the calculator uses the standard plate set of the unit you switched to. See [Plate Calculator](/features/exercises/plate-calculator).
- **Apple Watch and Wear OS** show weights in your setting, not the switched unit.
- Editing a logged activity in its detail screen has no chips, and the website has no switch.
