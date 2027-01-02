# Exercise Diary

The workouts you did on the day, and the calories they burned.

![The Exercise card on the Diary](/screenshots/diary/cards/exercise.png)

<img src="/videos/adding-exercise.webp" alt="Press the dumbbell, search for an exercise, press Select, set the weight and the duration, and save the entry" style="display:block;margin:0 auto;width:793px;max-width:100%">

_Press the dumbbell on the Exercise card, search for an exercise, press **Select**, set the weight and the duration, then press **Save Entry**._

## The two buttons

| Button                                                                | What it does                                                            |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| <img src="/icons/play.svg" width="20" height="20" alt="Play">         | Opens the add dialog on the preset tab, then plays the workout you pick |
| <img src="/icons/dumbbell.svg" width="20" height="20" alt="Dumbbell"> | Opens the add dialog on your exercises, then logs the one you pick      |

**Play** is the way to follow a plan. Pick a preset, and the [guided player](/features/exercises/guided-workouts) shows each set, counts the rest and writes the result.

**Dumbbell** is the way to log a workout you already did. It opens **Add Exercise** on **My Exercises**: search, press **Select** on the exercise, then fill **Log Exercise** with the sets, the reps, the weight, the distance or the time, and press **Save Entry**. See [Exercise Search](/features/exercises/exercise-search) for the other tabs.

## On the card

![One workout entry](/screenshots/diary/cards/exercise-entry.png)

**A planned workout** sits above the entries. The badge reads **Plan Up Next** for a sequence or **Scheduled Today** for a weekly plan. When the plan has several sessions, the session name opens **Switch / Pick Session**, which marks the next one **Suggested**. **Start Workout** plays the session.

**Each entry** shows the name, the time, the sets, the weight and the reps, or the distance and time for cardio. A badge names the source: **Wger**, **Free DB**, **Nutritionix** or **Custom**. Muscles, equipment and notes sit under the numbers, and a workout that arrived twice can be [linked into one](#one-workout-from-two-sources).

**The row buttons** show on hover:

| Button                                                              | What it does                                 |
| ------------------------------------------------------------------- | -------------------------------------------- |
| <img src="/icons/play.svg" width="18" height="18" alt="Play">       | Plays the exercise's instructions            |
| <img src="/icons/link.svg" width="18" height="18" alt="Link">       | Links this workout to its other copy         |
| **Add exercises**                                                   | Adds sets to a workout a watch or app synced |
| <img src="/icons/pencil.svg" width="18" height="18" alt="Pencil">   | Edits the entry                              |
| <img src="/icons/settings-2.svg" width="18" height="18" alt="Gear"> | Edits the exercise in your library           |
| <img src="/icons/trash-2.svg" width="18" height="18" alt="Bin">     | Deletes the entry                            |

The row buttons appear only when they apply: Play needs instructions, Gear needs an exercise of your own, Link needs a copy that could match, and **Add exercises** shows on a synced workout that is not linked. The picture on a row opens a larger view.

Linking a workout you logged yourself, such as a ride or a row, also gives it the heart rate your tracker stored during the synced workout: average, maximum and time in zone. It works for workouts of one exercise that have no heart rate yet. If nothing is filled in yet, a later Google Health sync covering that day does it, once your tracker has sent readings up to the end of the workout and at least two from during it. Unlinking keeps the heart rate.

In the mobile app, opening a logged workout that has stored heart rate readings shows them as a graph, with the lowest, average and highest value, above the time in each zone.

**The total row** adds the sets, the time, the average heart rate and the calories. When a device also reports its own active calories, the total takes the larger figure, because the device already counted the logged workouts.

**No entries** shows **No exercise entries for this day.**

Calories feed the energy goal and the adaptive target; see [Calculation Settings](/features/settings/calculation-settings). Interval and circuit formats have their own guide: [Interval & WOD Workouts](/features/exercises/interval-wod-workouts).

## One workout from two sources

The same session often arrives twice: the sets from you or a lifting app, the heart rate and route from a watch. Linking them shows one workout with both. Nothing is deleted, and both copies are kept as they were.

| Control                                                                      | What it does                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Link a synced workout** / **Link to the same workout from another source** | Lists that day's synced workouts that can be linked. A synced workout can also pick one you logged that day. Nothing is linked automatically, and choosing another copy for a linked workout warns you that it replaces the link |
| **Take from**                                                                | Chooses which copy supplies the sets, the time, distance and route, and the heart rate, when both have them. What only one has is added without asking                                                                           |
| Calories choice                                                              | Which figure counts. A new link starts on the watch's, or on yours when the watch recorded none                                                                                                                                  |
| **2 linked**                                                                 | Opens both copies as stored                                                                                                                                                                                                      |
| **Edit link**                                                                | Changes the choices                                                                                                                                                                                                              |
| **Unlink**                                                                   | Shows two workouts again, each with its own calories                                                                                                                                                                             |
| **Add exercises**                                                            | Saves your sets as a workout of your own, linked to the synced one, so a later sync does not overwrite them. A template can start it                                                                                             |

A link joins two copies on one day: moving either one to another date ends it. Steps, workout sweat, lists and counts include a linked workout once. The Reports exercise table and its CSV export list both copies, with calories counted once.

If a sync removes a linked copy and later brings it back under the same ID, the link is made again. A copy that returns with a new ID, or a Hevy workout that a sync removes, has to be linked by hand. Lifetime stats and lifting volume count a linked workout once. In the app, open a workout to link it, a synced run included.

## Try it first

1. Press the dumbbell on the Exercise card.
2. Search for the exercise and press **Select**.
3. Fill the sets, the reps, the weight or the time in **Log Exercise**.
4. Press **Save Entry**.

You see the entry on the card with its sets and its calories, and the total row adds them.

If it does not work, the exercise may be missing from the list: search again with the **All** tab, or add it in [Exercise Search](/features/exercises/exercise-search). A day with nothing logged says **No exercise entries for this day.**

Next step: [Exercise Search](/features/exercises/exercise-search) when the exercise you want is not in the list.
