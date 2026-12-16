# Plate Calculator

![The Plates & bars card with the standard set](/screenshots/exercises/equipment/plates-card.png)

Which plates go on each side of the bar for the weight you want, using the plates you own.

## Set up your plates

Find it in **Equipment**: on the web at the bottom of the Exercises page, in the app under **Library → Equipment → Plates & bars**.

1. Open **Exercises → Equipment → Plates & bars**.
2. Press **Use kg plates** or **Use lb plates**.
3. Set the **Pairs** you own. Set a size to 0 pairs to leave it out.
4. Press **Add plate** for an odd size, such as 1 kg.
5. Edit the **Bars** your gym has, and turn on **Collars count** if you use them.
6. Open a set of a barbell exercise and press the plates button. You see the bar weight, the plates for **each side**, heaviest first, and the total.

If it does not work, the suggestion is short. Then check **Pairs**: the calculator can only use plates you say you own.

| Step | What it does |
| --- | --- |
| Use kg plates / Use lb plates | Loads a standard set, so you do not type anything |
| Pairs | How many pairs of each plate you have. Set a size to 0 pairs to leave it out |
| Add plate | Adds an odd size, such as a 1 kg plate or a 0.25 kg change plate. Up to three decimals |
| Bars | Edit the name and weight of each bar. **Add bar** adds one more, up to 10 |
| Collars count | Adds the weight of one collar to the bar |

The standard kg set is 25, 20, 15, 10, 5, 2.5, 1.25 and 0.5 kg with a 20 kg bar. The lb set is 45, 35, 25, 10, 5, 2.5 and 1.25 lb with a 45 lb bar. Both also have a women's bar, an EZ bar and a trap bar.

A name is optional: the standard bars start without one, and any number of bars can stay unnamed. A name you give must be unique among your bars. A bar cannot be called Barbell, EZ bar, Trap bar, Hex bar or another built-in equipment name, since every exercise uses those as general tags, and it cannot share a name with one of your plate-loaded machines. The standard bars keep their own fixed ids whatever you call them.

Plates are measured in the unit you pick for the inventory. If the app uses another unit, the calculator converts the target exactly and shows the result in the inventory's unit.

## Use it on a set

For a barbell, EZ bar or trap bar exercise, open the plates action while you log a set:

- **App:** **Plate calculator** in the set menu, **Calculator** on the keyboard bar while the weight is selected, or the plates button beside the weight in the set editor.
- **Web:** open the workout in the player, then the dumbbell button on a set's row.

You see the bar weight, the plates for **each side** from heaviest down, and the total. Pick another bar if the suggested one is wrong.

If your plates cannot make the weight, nothing is rounded for you. The calculator gives the nearest weight you can load below and above the target, and how far each one is from it.

The calculator finds every weight your plates can make, so it still gets it right when you own only one pair of a size or have odd plates. It uses the fewest plates, and the heaviest plates first when there is a choice.

## Plate-loaded machines

A [gym machine](./gym-machines.md) marked **Plate loaded** is loaded instead of a bar when the exercise is linked to it in a workout preset, or lists its name in its equipment. The machine is suggested in the **Equipment** field and counts as a machine in exercise alternatives and the equipment filter.

The calculator takes the weight you log as the total, subtracts the machine's starting weight and splits the plates evenly over its weight horns: 330 lb on a 150 lb leg press with 2 horns is 90 lb on each horn. With one horn every plate you own can go on it; with more, each horn gets an even share of your plates. Collars are not counted on machines.

The watch does not show plates for a machine exercise yet. Warm-up sets still follow the bar rules below.

## Which bar an exercise uses

The calculator, the plate strip in the one-exercise view, warm-up sets and the watch pick a bar from the exercise's **equipment**, unless the exercise uses a plate-loaded machine:

1. A bar you have **named** that is listed in the equipment, such as "Safety squat bar". If several are listed, the one higher in your Plates & bars list wins.
2. Otherwise your trap bar when the equipment mentions a trap or hex bar, then your EZ bar when it mentions an EZ bar.
3. Otherwise your barbell.

### Use your own bars as equipment

When you create or edit an exercise, the **Equipment** field suggests the bars you have named first. Picking one adds only that name. Exercise alternatives and the equipment filter count your named bars as a barbell (an EZ bar as an E-Z curl bar), so filtering your exercises by Barbell also lists the ones tagged with your bar.

An exercise that names one of your bars gets the plate calculator even without a Barbell tag.

### Renaming a bar

When you rename a bar and save, every one of **your own** exercises that listed the old name is updated to the new one, and the app tells you how many changed. A built-in name such as Barbell is a general tag, not your bar's, so renaming a standard bar that still had one leaves those tags as they are. Past workouts keep the equipment they were logged with. A workout already in progress keeps the old name until you start the next one.

## Sharing

The inventory is private: nobody you share your diary with can read or change it. Someone logging on your behalf sees the standard set for your unit instead of your own plates.

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
