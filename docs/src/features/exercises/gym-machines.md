# Gym Machines

![The Add machine dialog](/screenshots/exercises/equipment/machine-dialog.png)

Keep a list of the machines at your gym, with the number printed on each machine and your own settings (seat height, pads, grip), and link them to the exercises in your workout presets. During a workout, the machine and your settings show under the exercise, so you do not have to remember them.

**Add machine** lives in **Equipment**: on the web at the bottom of the Exercises page, in the app under **Library → Equipment → Machines**.

## Adding a machine

1. Open the **Equipment** section: on the web it is at the bottom of the **Exercises** page; in the mobile app it is **Library > Equipment > Machines**.
2. Choose **Add machine** and fill in the details:
   - **Name** is the only required field, for example _Chest press_.
   - **Number** is the code printed on the machine, for example _R04_. Machines are listed by number, then by name.
   - **Brand** is optional.
   - **Settings & notes** is free text for your settings, for example _Seat 4, back pad 2, low grip_.
   - **Photo** is optional: one picture of the machine, taken with the camera or picked from your photos in the app, or uploaded on the web. To replace it, remove the old one first. Photos show in the machine list and in the workout. Machine photos are stored like food photos: anyone who has the exact link can open the picture without logging in, so photograph the machine and keep other people out of the shot.
3. Press **Save**. The machine is listed by number, then name.

You see the machine in the list, ready to pick on an exercise.

If it does not work, the preset does not offer the machine. Then check that you expanded the exercise first: **Machine** sits inside the exercise.

**Add machine** takes these fields:

| Field | What it does |
| --- | --- |
| Name | Required, for example *Chest press* |
| Number | The code on the machine, for example *R04*. Machines are listed by number, then name |
| Brand | Optional |
| Settings and notes | Free text, for example *Seat 4, back pad 2, low grip* |
| Photo | Optional. One picture of the machine, taken with the camera or picked from your photos in the app, or uploaded on the web. To replace it, remove the old one first |

## Weight stack

Most machines can only be set to the weights on their stack, for example 4 kg steps from 4 to 24 kg and then 5 kg steps up to 109 kg. Enter that stack on the machine, and suggestions for exercises linked to it use only weights the machine has.

- **Unit:** kg or lb, as printed on the machine. It can differ from the unit you log in.
- **Ranges:** one row per part of the stack, each with **From**, **Step** and **To** (for example _4, 4, 24_ and _29, 5, 109_). A range has to end on one of its steps (start plus whole steps); otherwise the form names the two ends that would fit, so a typing error shows at once. For weights beyond the last step, such as an odd top plate, add another range. Ranges may not overlap: each one has to start above the end of the one below it. They can be entered in any order and are saved lightest first. A range of one weight needs no step. A stack can have up to 6 ranges and 200 positions.
- **Add-on weights:** small weights you can put on top of any position, such as a 2.5 kg plate on a magnet. Up to 3; every combination counts.

Under the fields the form lists the first weights, the heaviest one and how many weights there are, so a typing error shows at once. The machine list shows each stack's lightest and heaviest weight ("Stack 4–109 kg"), so machines still missing one stand out. Leave the stack empty to keep the plate steps as before.

What changes for an exercise linked to a machine with a stack:

|                                                                | Without a stack               | With a stack                                                                                |
| -------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------- |
| A weight kept as it is (planned in the preset, or last time's) | Shown as it is                | The nearest weight the machine has, the lighter one on a tie (32 on 29/34 becomes 34)       |
| Progression (last weight plus the increment)                   | 40 + 2.5 = 42.5               | Raised to the next weight the machine has: 45                                               |
| Deload and lighter days                                        | Rounded down to 2.5 kg / 5 lb | Lowered to a weight the machine has, at least one position lighter                          |
| Warm-up calculator and saved warm-ups                          | Rounded to your warm-up step  | Lowered to a weight the machine has, always under the working weight                        |
| **−** / **+** in the mobile focus view                         | One warm-up step              | One position along the stack                                                                |
| Per-set ramp (each set heavier or lighter)                     | 44, 46.5, 49                  | Each set on a weight the machine has, at least one position past the set before: 44, 49, 54 |

Rounding up for progression is deliberate: with coarse steps, rounding to the nearest weight could keep a lift from ever going up. At the top of the stack the top weight is suggested; a weight above the stack (extra plates) is left as it is. Weights you type yourself during the workout are never changed, and neither is the preset.

## Plate-loaded machines

For a machine you load with plates (a leg press, a hack squat, a T-bar row), switch on **Plate loaded** and fill in:

- **Starting weight**: what the sled or arms weigh with no plates on, in your weight unit, for example _150 lb_ for a leg press sled. Leave it blank to log the plates only.
- **Weight horns you load**: the horns (pegs) you put plates on, from 1 to 8. Count only the ones you load; many machines also have storage horns.

The [plate calculator](./plate-calculator.md) then uses the machine for exercises linked to it, or that list its name in their equipment: you log the total (starting weight plus every plate), and it splits the plates evenly over the horns. Renaming a plate-loaded machine also renames it in your exercises' equipment; switching **Plate loaded** on and renaming in the same save leaves the exercises alone, since their tags did not point at the machine yet. A plate-loaded machine cannot be called Smith machine or another built-in equipment name, or have the same name as one of your bars or another plate-loaded machine; add its number or brand instead, for example _Smith machine R12_.

## Linking a machine to an exercise

Open a workout preset for editing and pick the machine for an exercise:

- **Web:** expand the exercise and choose it under **Machine**.
- **Mobile:** choose it under **Machine** on the exercise card.

An exercise takes one machine, and one machine can serve many presets.

## During a workout

When you start a workout from the preset, the exercise shows the machine ("R04 · Chest press") and your settings under its name, including in the mobile focus view. A linked machine takes the place of the older free-text **Equipment / Machine Brand** field; that text is still shown for exercises without a machine.

The machine and its settings are copied into the workout when it starts, so they also show when you train offline. If the machine has a photo, it shows next to the name; tap it to see it larger.

### Changing the settings during a workout

You moved the seat? In the mobile app, tap **Edit settings** under the machine in the workout, change the text and save. The settings are saved on the machine itself, so every preset that uses it shows the new text, and every exercise on that machine in the running workout updates at once. This needs a connection; if saving fails, nothing is changed.

## Editing and deleting

Changing a machine's settings updates every preset that uses it. On the web the table shows how many presets use each machine.

**Delete** removes the machine and its photo. The presets that use it stay as they are; their exercises no longer link to a machine. Your workout history is not affected.

Duplicating one of your presets keeps its machines. Duplicating someone else's preset leaves the machines out, because they belong to the other person.

## Family access

Machines are part of the exercise diary, like [shoes](/features/exercises/shoe-inventory). A family member with **Manage Diary** access can add and edit your machines; **View Reports** access can see them. Workout presets themselves stay yours to edit.

Someone who can see one of your presets (for example a public preset) does not see your machines.

Only you can rename a plate-loaded machine, because the rename also changes the name in your exercises, which a family member cannot edit.

Your plates and bars stay private, so a machine a family member adds is not checked against your bar names. If it has the same name as one of your bars, **Plates & bars** asks you to rename one the next time you save it. Renaming the machine then leaves your exercises' equipment as it is, since that name may mean the bar.

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
