# Warm-Up Sets

![The Exercises library](/screenshots/exercises/exercises.png)

Add a ramp of warm-up sets to a lift in one tap, instead of typing each set.

## Add warm-ups

1. In the app, open the **…** menu on an exercise.
2. Press **Add warm-ups**.

It works in an active workout and while you edit a preset, a new workout or a logged one. You see the warm-up rows above your working sets. The ramp is built from the weight of the first working set, whether you typed it or it is the grey suggested weight.

| Set | Weight | Reps |
| --- | --- | --- |
| 1 | 40% of the working weight | 5 |
| 2 | 60% | 5 |
| 3 | 80% | 3 |

Weights round to a loadable step in your unit, or in the unit you [switched an exercise to](/features/exercises/switching-units-in-a-workout). A step that does not climb above the one before it, or that reaches the working weight, is left out, so a light lift gets a shorter ramp.

On a barbell, EZ bar or trap bar exercise, no warm-up is lighter than the empty bar, from your bars under **Equipment** (20 kg or 45 lb until you save your own). Steps that would be lighter become the bar, once. A 35 kg bench gives 20 kg × 5, then 27.5 kg × 3, not 15 kg.

## Warm-ups saved in a preset

A preset keeps each warm-up as its share of the first working set: 40 kg before a 60 kg set is two thirds. When a workout starts from the preset, on the web or in the app, the warm-ups are worked out again from that day's first working set, after progression sets it.

| Saved in the preset | First working set today | Warm-ups today |
| --- | --- | --- |
| 20 kg bar, 40 kg, 60 kg | 60 kg | 20 kg, 40 kg |
| 20 kg bar, 40 kg, 60 kg | 102.5 kg | 20 kg, 67.5 kg |

A warm-up always stays lighter than that day's working weight. One saved at or above it becomes the heaviest loadable step under it, and never less than the empty bar. When no loadable step fits under the working weight and there is no bar, the warm-up is left without a weight.

The app rounds to your own **Plate rounding** or **Dumbbell rounding**; the web always uses the default step (2.5 kg or 5 lb on a bar, 1 kg or 2 lb for dumbbells), so the same preset can show slightly different warm-ups on each. In the app, changing the rounding, the unit or your bars applies from the next workout.

Presets saved before warm-ups moved with the working weight work the same way, because their warm-up and working weights already give the share. There is nothing to convert.

## Settings

**Settings → Workout Settings → Warm-up calculator** holds **Warm-up Calculator** (the menu item on or off), **Warmup Method** (the ramp: a percent of the working weight for a number of reps, with **Add set** and **Remove set** up to eight sets and **Reset to default**), **Plate rounding** (2.5 kg or 5 lb) and **Dumbbell rounding** (1 kg or 2 lb). Sets stay in order from lightest to heaviest.

## How they behave

Warm-ups use the **Warm-up** set type, so they stay out of volume, personal records and progression. Each has a 60-second rest, and you log them like any other set.

Pressing **Add warm-ups** again replaces the warm-ups you have not logged. Once one is logged, the item is hidden for that exercise. It is not shown for cardio or timed exercises, or when the first working set has no weight.

In an active workout, a warm-up row's **Prev** comes from your last warm-up of that exercise; a working set's comes from your last working set.

## If it does not work

**Add warm-ups** is missing from the **…** menu. It does not show for cardio or timed exercises, once one warm-up is already logged for that exercise, or when the first working set has no weight.

See also [Progression and Per-Set Ramp](/features/exercises/progression-and-per-set-ramp) and [Plate Calculator](/features/exercises/plate-calculator).

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
