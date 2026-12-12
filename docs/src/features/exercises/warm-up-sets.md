# Warm-Up Sets

Add a ramp of warm-up sets to a lift in one tap, instead of typing each one in between sets.

## Add warm-ups

On the mobile app, open the **…** menu on an exercise and choose **Add warm-ups**. It works in an active workout, and also while you are editing a workout preset, a new workout or a logged workout. The sets are built from the weight of the exercise's first working set, whether you typed it or it is the suggested weight shown in grey.

By default the ramp is:

| Set | Weight | Reps |
| --- | --- | --- |
| 1 | 40% of the working weight | 5 |
| 2 | 60% | 5 |
| 3 | 80% | 3 |

Weights are rounded to a loadable step in your unit. A step that would not climb above the one before it, or that reaches the working weight, is left out, so a lighter lift gets a shorter ramp.

For a barbell, EZ bar or trap bar exercise, no warm-up is lighter than the empty bar. The bar's weight comes from your plates and bars under **Equipment** (20 kg or 45 lb until you save your own), and steps that would be lighter become the bar, once. For example, a 35 kg bench gives 20 kg × 5, then 27.5 kg × 3, rather than starting at 15 kg.

## Warm-ups saved in a preset

Warm-up sets saved in a workout preset (for example after **Update preset?** at the end of a workout) move with your working weight. Each warm-up is kept as its share of the exercise's first working set: a 40 kg warm-up saved before a 60 kg working set is two thirds of it. When a workout starts from the preset, on the web or in the app, every warm-up is worked out again from that day's first working set, after progression has set it, and rounded to a loadable step. The app rounds to your own **Plate rounding** or **Dumbbell rounding** (see Settings below); the web has no rounding setting and always uses the default step (2.5 kg or 5 lb on a bar, 1 kg or 2 lb for dumbbells), so with a different setting the same preset can show slightly different warm-ups on each. In the app, the warm-ups also follow a weight you type into the first working set.

| Saved in the preset | First working set today | Warm-ups today |
| --- | --- | --- |
| 20 kg bar, 40 kg, then 60 kg | 60 kg | 20 kg, 40 kg |
| 20 kg bar, 40 kg, then 60 kg | 102.5 kg | 20 kg, 67.5 kg |

- On a barbell, EZ bar or trap bar exercise, a warm-up saved at or under the empty bar is the bar, whatever the working weight, even when it is the one saved or the preset's first working set has no weight.
- Otherwise, when the working weight is the one saved, or the preset's first working set has no weight, the saved warm-ups are used as they are.
- A warm-up always stays lighter than that day's first working set. One saved at or above the preset's working weight (after a deload, say) becomes the heaviest loadable step under it, and never less than the empty bar. When no loadable step fits under the working weight and there is no bar, the warm-up is left without a weight, as the calculator above leaves out such a step.
- In the app, the rounding step and the bar are fixed when the workout starts, so changing **Plate rounding**, **Dumbbell rounding**, your weight unit or your bars during a workout applies from the next one. A workout that was already running before this change uses the default plate step and no bar floor for its saved warm-ups.
- Presets saved before this change work the same way, since their warm-up and working weights already give the share. There is nothing to set up or convert.

## Settings

Under **Settings → Workout Settings → Warm-up calculator**:

| Setting | What it does |
| --- | --- |
| **Warm-up Calculator** | Turns the **Add warm-ups** menu item on or off. |
| **Warmup Method** | The ramp itself: each warm-up set is a percent of the working weight for a number of reps. **Add set** and **Remove set** change its length (up to eight sets), and **Reset to default** brings back the ramp above. Sets are kept in order from lightest to heaviest. |
| **Plate rounding** | The step warm-up weights round to on a bar (2.5 kg or 5 lb by default). |
| **Dumbbell rounding** | The step used for exercises that use dumbbells (1 kg or 2 lb by default). |

## How the sets behave

- They use the **Warm-up** set type, so they stay out of volume, personal records and progression, the same as warm-ups you add by hand. They stay editable, and you log them like any other set.
- Each has a 60-second rest.
- Tapping **Add warm-ups** again replaces warm-ups you have not logged yet instead of adding more. Once you have logged a warm-up, the option is hidden for that exercise.
- The option is not shown for cardio or timed exercises, or when the first working set has no weight yet.
- In an active workout, a warm-up row's **Prev** value comes from your last warm-up of that exercise, and a working set's comes from your last working set.
