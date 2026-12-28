# Progression & Per-Set Ramp

![The Exercises library](/screenshots/exercises/exercises.png)

Workout presets have two separate ways to move the weight for you. They sit side by side in the preset editor but answer different questions:

|                                | Progression                                                                       | Add per set (ramp)             |
| :----------------------------- | :-------------------------------------------------------------------------------- | :----------------------------- |
| **When it changes the weight** | Next workout                                                                      | Next set, in the same workout  |
| **Condition**                  | After you hit your rep goal (or, if you allow it, a deload after repeated misses) | Always                         |
| **Example**                    | 3 × 5 at 60 kg, all reps hit → next week starts at 62.5 kg                        | Today: 60 → 62.5 → 65 kg       |
| **Editor field**               | Progression mode, rep goal, increment                                             | **Add per set (this workout)** |

You can use both. Progression sets the weight your first working set starts at, and the ramp steps up (or down) from there.

All weight increments are stored in kilograms and shown in the weight unit you picked in Settings, so a preset edited on the web and used on the phone behaves the same way.

---

## Per-set ramp

The ramp pre-fills each working set a little heavier than the one before, within a single workout. It saves typing a new weight for every set when you work up in steps.

### Setting it up

1. Open **Exercises → Workout Presets**.
2. Edit a preset and expand one exercise.
3. Find **Add per set (this workout)**.
4. Enter the step, such as 2.5, or a negative number to ramp down.
5. Save the preset, then start the workout. Each working set is filled a step heavier than the one before.

You see the weight filled in on every set when the workout starts.

If it does not work, the weight does not move. Then check that the workout was started after you saved the preset: the ramp is applied at the start, not while you edit.

| Where          | How                                                                                                                                                    |
| :------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Web**        | Exercises → Workout Presets → edit a preset → expand an exercise → **Add per set (this workout)**. Enter a negative number to ramp down.               |
| **Mobile app** | Workout Presets → edit a preset → tap **Progression** on an exercise → **Add per set (this workout)**. Choose **Up** or **Down** and enter the amount. |

Leave the field empty (or 0) to turn the ramp off.

The editor keeps the weights you typed for each set. The ramp is applied when you **start** the workout.

### What you'll see

With the first working set at 185 lb and **+10 lb** per set:

| Set | Pre-filled |
| :-- | :--------- |
| 1   | 185        |
| 2   | 195        |
| 3   | 205        |

With **−10 lb** (back-off sets): 185 → 175 → 165.

- **Warm-up and drop sets are skipped.** They are neither ramped nor used as the starting point. Failure sets ramp like working sets.
- **Loadable weights.** Values are rounded to 0.25 kg or 2.5 lb, and a downward ramp stops at that smallest step instead of reaching zero.
- **Today's lift doesn't move it.** If you lift 225 on set 1 instead of 185, sets 2 and 3 still show 195 and 205. The ramp follows the preset, not what you lifted on set 1.
- **Added sets continue the ramp.** Adding a set mid-workout pre-fills the next step (215 in the example).
- **Standard workouts only.** Interval, Tabata, EMOM, AMRAP and For Time formats are clock-driven and ignore the ramp.
- **On mobile** the ramped values are the grey placeholders; completing a set without typing logs what the row shows. **On the web** they are filled into the weight fields when the workout opens, and reopening a saved workout keeps whatever you've typed since.
- **With history.** On mobile, set 1 still starts from last session's set 1 (the PREVIOUS column is unchanged); the later sets ramp from it rather than showing their own history.

---

## Progression

Progression moves the weight (or the reps) **between workouts**, once you've earned it.

| Mode                   | Goal                                            | What goes up            |
| :--------------------- | :---------------------------------------------- | :---------------------- |
| **Total Rep Goal**     | A total number of reps across your working sets | Weight, or reps         |
| **Fixed Target**       | A number of reps on every working set           | Weight, or reps per set |
| **Step-Load**          | A total number of reps                          | Reps, at the same load  |
| **Double Progression** | The top of a rep range on every working set     | Reps first, then weight |
| **Manual**             | —                                               | Nothing (off)           |

When last session met the goal, the next workout is pre-filled with the increase:

- **Weight increase**: each working set starts from its own previous weight plus the increment, so pyramid sets keep their shape.
- **Rep increase**: Fixed Target raises the target on every working set (8 → 9 reps). Total Rep Goal and Step-Load split the new total across the working sets, with earlier sets taking any remainder (26 reps over 3 sets → 9 / 9 / 8).

Warm-up sets are never counted. Warm-ups saved in the preset follow the first working set once progression has set it (see [Warm-Up Sets](./warm-up-sets.md#warm-ups-saved-in-a-preset)). Drop sets don't count toward the goal either, in every preset: only working sets (including AMRAP / Failure sets) do. A session that reaches the goal only with its drop set holds the weight, so a Total Rep Goal of 30 done as 3 × 8 plus an 8-rep drop set counts 24 reps and does not go up. Drop sets keep their own reps when the reps go up.

### Double progression

Double progression works through a rep range, for example 8 to 12 reps, before it adds weight:

1. Each working set aims for last time's reps plus the **Rep step** (1 if left empty), never above the top of the range. A range left empty is 8 to 12, as the grey hints in the editor show.
2. Once every working set reaches the top, the next workout adds the increment to the weight and every set starts again at the bottom of the range.

| Workout | You lift (40 kg) | Next workout       |
| :------ | :--------------- | :----------------- |
| 1       | 8 / 8 / 8        | 9 / 9 / 9          |
| 2       | 10 / 9 / 9       | 11 / 10 / 10       |
| 5       | 12 / 12 / 12     | 42.5 kg, 8 / 8 / 8 |

| Field (web editor)     | What it does                                                                                               |
| :--------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Rep Range / Set**    | Bottom and top of the range. The top is the preset's rep goal; the bottom stays at least one rep under it. |
| **Rep step / session** | Reps each set goes up by. Reps go up at most to the top of the range.                                      |
| **Increment**          | The weight added once every set reaches the top.                                                           |

In the mobile app, edit a preset, tap **Progression** on an exercise and choose **Double**; the same fields appear there.

A session counts as a **miss** when a set falls below the bottom of the range, or when it has no more reps in total than the last session at the same weight. Misses use the deload settings below, with 5% when **Deload %** is left empty (about one weight step back); after a deload the reps keep climbing from where they were, since with less weight you manage at least as many. When adaptive coaching adds weight on its own after your feedback, the sets start at the bottom too. RPE and RIR you log are saved for your reports, but they don't change double progression suggestions: the reps you reach already show how hard the sets were. On an exercise without added weight (bodyweight or assisted), the sets stay at the top once they reach it; add weight to keep progressing.

### Missed sessions and deloads

By default, a session that misses the goal holds the weight, however many times in a row it happens. Linear programs such as StrongLifts 5×5 or GreySkull LP instead reset a stalled lift and build back up. Two optional settings, next to the increment, do this for weight progression (Total Rep Goal or Fixed Target with a weight increment, and Double Progression):

| Setting                  | What it does                                                                                                                                                                                         |
| :----------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Misses before deload** | How many sessions in a row may miss the goal. A miss holds the weight; once more sessions in a row miss than this, the next workout is deloaded. 0 deloads after the first miss. Empty turns it off. |
| **Deload %**             | How much the deload takes off each working set's previous weight, rounded **down** to a loadable weight (2.5 kg or 5 lb steps). Empty means 10% (5% for Double Progression).                         |

The count is worked out from your recent sessions of the exercise (up to the last six), so editing or deleting a session corrects it. A session that meets the goal, or one at a different weight (an increase, or the deload itself), starts the count again. With **Misses before deload** set to 3, for example, three misses at 100 kg hold the weight and a fourth starts the next workout at 90 kg.

### AMRAP bonus

AMRAP-based programs reward a strong last set with a bigger jump. When the last working set is an AMRAP set (on the phone, a **Failure** set) and reaches **AMRAP bonus at reps**, the next increase is the increment times **Increment multiple** (2× if left empty). For example, GreySkull LP at 3 × 5 with the last set AMRAP, a 2.5 kg increment and a bonus at 10 reps: 5, 5, 11 at 60 kg moves to 65 kg instead of 62.5 kg. The bonus applies only when the session met its goal.

Both settings are off until you fill them in, and they are ignored in Step-Load, Manual and rep-increment progression. Adaptive coaching does not lighten a workout further on top of a deload.

### Updating the preset after a workout (mobile)

When you finish a workout on mobile, the app offers to update the preset if what you did differs from it. Values that progression or the ramp filled in, logged as shown, don't count as a difference, so they neither trigger the prompt nor overwrite the weights stored in the preset. Only values you changed yourself do.

---

## AI assistant & MCP

The AI assistant can create and edit presets with these settings, including `failures_allowed`, `deload_percent`, `amrap_bonus_reps`, `amrap_bonus_multiplier` and, for double progression, `rep_range_min` and `rep_step`. `ramp_increment` and a weight `increment_value` are in kilograms; for example "+10 lb per set" is `ramp_increment: 4.54`. When the assistant updates a preset's exercise list, any setting it leaves out keeps its current value. See the [exercise tool reference](/developer/mcp/exercise).

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
